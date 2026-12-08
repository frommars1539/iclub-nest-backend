import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { nairobiMidnightUtc } from '../../common/nairobi-date';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import { canActOnMember, type UnitScope } from '../access/unit-scope.rules';
import { toActivityResponse, type ActivityResponse } from './activities.mapper';
import {
  SCHEDULED_TEXT,
  cancelledText,
  describeSlot,
  pickResponsiblePosition,
  planSchedule,
  rescheduledText,
  toNairobiParts,
  type ScheduleProblem,
} from './activities.rules';
import type { CancelActivityDto } from './dto/cancel-activity.dto';
import type { CreateActivityDto } from './dto/create-activity.dto';
import type { RescheduleActivityDto } from './dto/reschedule-activity.dto';

/** Who is calling. Built from AuthUser in the controller, never from the body. */
export interface ActivitiesActor {
  accountId: string;
  memberId: string;
  clubId: string;
  name: string;
}

const ACTIVITY_FIELDS = {
  id: true,
  name: true,
  startsAt: true,
  endsAt: true,
  location: true,
  unitId: true,
  status: true,
  cancelReason: true,
} satisfies Prisma.ActivitySelect;

const EVENT_SELECT = {
  id: true,
  at: true,
  actor: true,
  text: true,
} satisfies Prisma.ActivityEventSelect;

const ACTIVITY_WITH_EVENTS = {
  ...ACTIVITY_FIELDS,
  events: {
    select: EVENT_SELECT,
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.ActivitySelect;

const forbidden = (message: string) =>
  new DomainException(ErrorCode.FORBIDDEN, message, HttpStatus.FORBIDDEN);

const notFound = (message: string) =>
  new DomainException(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);

function scheduleError(problem: ScheduleProblem) {
  return problem === 'INVALID_DATE'
    ? new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Enter a valid date and times.',
        HttpStatus.BAD_REQUEST,
      )
    : new DomainException(
        ErrorCode.ACTIVITY_TIME_INVALID,
        'The activity must end after it starts.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
}

@Injectable()
export class ActivitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /**
   * Every activity of the caller's club, soonest first. Everyone who can read
   * the roster sees all of them; `canEdit` says whether THIS caller may
   * change each one, so the frontend never repeats the unit rule.
   */
  async list(
    actor: ActivitiesActor,
    now = new Date(),
  ): Promise<ActivityResponse[]> {
    const scope = await this.scopeFor(actor, now);
    const rows = await this.prisma.activity.findMany({
      where: { clubId: actor.clubId },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: ACTIVITY_WITH_EVENTS,
    });
    return rows.map((row) =>
      toActivityResponse(row, canActOnMember(scope, row.unitId)),
    );
  }

  /**
   * Schedules an activity. A unit officer may create only for their own unit;
   * a club-wide activity (no unit) needs a club-wide office. The responsible
   * office is chosen here from the caller's held offices.
   */
  async create(
    actor: ActivitiesActor,
    dto: CreateActivityDto,
    now = new Date(),
  ): Promise<ActivityResponse> {
    const { clubId } = actor;
    const unitId = dto.unitId ?? null;

    // Scope first: cheap, and needs no lookup.
    const scope = await this.scopeFor(actor, now);
    if (!canActOnMember(scope, unitId)) {
      throw forbidden('Your office does not cover that unit.');
    }

    const plan = planSchedule(dto.date, dto.startTime, dto.endTime);
    if (!plan.ok) throw scheduleError(plan.problem);

    const today = nairobiMidnightUtc(now);

    return this.prisma.$transaction(async (tx) => {
      if (unitId !== null) {
        const unit = await tx.unit.findFirst({
          where: { id: unitId, clubId, active: true },
          select: { id: true },
        });
        if (!unit) throw notFound('Unit not found.');
      }

      const held = await tx.appointment.findMany({
        where: {
          clubId,
          memberId: actor.memberId,
          endedAt: null,
          member: { status: 'ACTIVE' },
          term: { startDate: { lte: today }, endDate: { gte: today } },
        },
        select: {
          position: { select: { id: true, accessLevel: true, unitId: true } },
        },
      });
      const responsiblePositionId = pickResponsiblePosition(
        held.map((a) => ({
          positionId: a.position.id,
          accessLevel: a.position.accessLevel,
          unitId: a.position.unitId,
        })),
        unitId,
      );
      if (!responsiblePositionId) {
        throw forbidden('Your office cannot manage activities.');
      }

      const activity = await tx.activity.create({
        data: {
          clubId,
          unitId,
          name: dto.name,
          location: dto.location,
          startsAt: plan.startsAt,
          endsAt: plan.endsAt,
          responsiblePositionId,
        },
        select: ACTIVITY_FIELDS,
      });
      const event = await tx.activityEvent.create({
        data: {
          clubId,
          activityId: activity.id,
          actor: actor.name,
          text: SCHEDULED_TEXT,
        },
        select: EVENT_SELECT,
      });
      await tx.auditEntry.create({
        data: {
          clubId,
          actorUserId: actor.accountId,
          action: 'activity.created',
          entityType: 'activity',
          entityId: activity.id,
        },
      });

      return toActivityResponse({ ...activity, events: [event] }, true);
    });
  }

  /** Moves an activity. The old slot is kept in its history (AC-035.2). */
  async reschedule(
    actor: ActivitiesActor,
    dto: RescheduleActivityDto,
    now = new Date(),
  ): Promise<ActivityResponse> {
    const { clubId } = actor;
    const scope = await this.scopeFor(actor, now);

    return this.prisma.$transaction(async (tx) => {
      const activity = await this.loadEditable(
        tx,
        actor,
        dto.id,
        scope,
        'A cancelled activity cannot be rescheduled.',
      );

      const plan = planSchedule(dto.date, dto.startTime, dto.endTime);
      if (!plan.ok) throw scheduleError(plan.problem);

      const before = toNairobiParts(activity.startsAt);
      const was = describeSlot(
        before.date,
        before.time,
        toNairobiParts(activity.endsAt).time,
      );

      await tx.activityEvent.create({
        data: {
          clubId,
          activityId: activity.id,
          actor: actor.name,
          text: rescheduledText(was, dto.reason),
        },
      });
      await tx.auditEntry.create({
        data: {
          clubId,
          actorUserId: actor.accountId,
          action: 'activity.rescheduled',
          entityType: 'activity',
          entityId: activity.id,
        },
      });
      // Updated last, so the returned history already includes the new event.
      const updated = await tx.activity.update({
        where: { id: activity.id },
        data: { startsAt: plan.startsAt, endsAt: plan.endsAt },
        select: ACTIVITY_WITH_EVENTS,
      });
      return toActivityResponse(updated, true);
    });
  }

  /** Cancels an activity with a reason. It stays on record (AC-035.1). */
  async cancel(
    actor: ActivitiesActor,
    dto: CancelActivityDto,
    now = new Date(),
  ): Promise<ActivityResponse> {
    const { clubId } = actor;
    const scope = await this.scopeFor(actor, now);

    return this.prisma.$transaction(async (tx) => {
      const activity = await this.loadEditable(
        tx,
        actor,
        dto.id,
        scope,
        'This activity is already cancelled.',
      );

      await tx.activityEvent.create({
        data: {
          clubId,
          activityId: activity.id,
          actor: actor.name,
          text: cancelledText(dto.reason),
        },
      });
      await tx.auditEntry.create({
        data: {
          clubId,
          actorUserId: actor.accountId,
          action: 'activity.cancelled',
          entityType: 'activity',
          entityId: activity.id,
        },
      });
      const updated = await tx.activity.update({
        where: { id: activity.id },
        data: { status: 'CANCELLED', cancelReason: dto.reason },
        select: ACTIVITY_WITH_EVENTS,
      });
      return toActivityResponse(updated, true);
    });
  }

  private scopeFor(actor: ActivitiesActor, now: Date): Promise<UnitScope> {
    return this.access.unitScopeFor(actor.memberId, 'activities.manage', now);
  }

  /**
   * Locks one activity of the caller's club and checks the caller may change
   * it and that it is not cancelled. A row from another club looks missing.
   */
  private async loadEditable(
    tx: Prisma.TransactionClient,
    actor: ActivitiesActor,
    id: string,
    scope: UnitScope,
    cancelledMessage: string,
  ) {
    await tx.$queryRaw`SELECT id FROM activities WHERE id = ${id} AND club_id = ${actor.clubId} FOR UPDATE`;
    const activity = await tx.activity.findFirst({
      where: { id, clubId: actor.clubId },
      select: {
        id: true,
        unitId: true,
        startsAt: true,
        endsAt: true,
        status: true,
      },
    });
    if (!activity) throw notFound('That activity does not exist.');
    if (!canActOnMember(scope, activity.unitId)) {
      throw forbidden('Your office does not cover this activity.');
    }
    if (activity.status === 'CANCELLED') {
      throw new DomainException(
        ErrorCode.ACTIVITY_CANCELLED,
        cancelledMessage,
        HttpStatus.CONFLICT,
      );
    }
    return activity;
  }
}
