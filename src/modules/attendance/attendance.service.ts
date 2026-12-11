import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { nairobiMidnightUtc } from '../../common/nairobi-date';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import { canActOnMember } from '../access/unit-scope.rules';
import { toActivityResponse } from '../activities/activities.mapper';
import {
  toDbStatus,
  toMarkResponse,
  toParticipationRow,
  toRegisterRow,
  type MarkResponse,
  type ParticipationRowResponse,
  type RegisterResponse,
} from './attendance.mapper';
import {
  countsTowardParticipation,
  decideMark,
  isAmendment,
  isMarkingOpen,
  registerClosure,
  summariseParticipation,
  type MarkProblem,
  type MarkStatus,
} from './attendance.rules';
import type { MarkAttendanceDto } from './dto/mark-attendance.dto';

/** Who is calling. Built from AuthUser in the controller, never from the body. */
export interface AttendanceActor {
  accountId: string;
  memberId: string;
  clubId: string;
  name: string;
  /** True when the caller holds club.manage (the administrator). */
  isAdministrator: boolean;
}

const ACTIVITY_SELECT = {
  id: true,
  name: true,
  startsAt: true,
  endsAt: true,
  location: true,
  unitId: true,
  status: true,
  cancelReason: true,
  attendanceClosedAt: true,
  events: {
    select: { id: true, at: true, actor: true, text: true },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.ActivitySelect;

const MARK_SELECT = {
  id: true,
  memberId: true,
  status: true,
  markedAt: true,
  marker: { select: { fullName: true } },
} satisfies Prisma.AttendanceMarkSelect;

const REGISTER_MARK_SELECT = {
  ...MARK_SELECT,
  amendments: {
    select: {
      previousStatus: true,
      newStatus: true,
      at: true,
      reason: true,
      amender: { select: { fullName: true } },
    },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.AttendanceMarkSelect;

const HOUR_MS = 3_600_000;

const notFound = (message: string) =>
  new DomainException(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);

function markProblemError(problem: MarkProblem) {
  switch (problem) {
    case 'CANCELLED':
      return new DomainException(
        ErrorCode.ACTIVITY_CANCELLED,
        'This activity is cancelled.',
        HttpStatus.CONFLICT,
      );
    case 'NOT_OPEN':
      return new DomainException(
        ErrorCode.MARKING_NOT_OPEN,
        'Marking opens 20 minutes before the activity starts.',
        HttpStatus.CONFLICT,
      );
    case 'CLOSED':
      return new DomainException(
        ErrorCode.REGISTER_CLOSED,
        'This register is closed.',
        HttpStatus.CONFLICT,
      );
    case 'REASON_REQUIRED':
      return new DomainException(
        ErrorCode.REASON_REQUIRED,
        'Give a reason to change a mark after the activity has ended.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
  }
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /**
   * The register of one activity. Everyone who can read the roster sees it;
   * `canMark` says per row whether THIS caller may mark that member, so the
   * frontend never repeats the unit rule.
   */
  async register(
    actor: AttendanceActor,
    activityId: string,
    now = new Date(),
  ): Promise<RegisterResponse> {
    const { clubId } = actor;
    const [markScope, editScope] = await Promise.all([
      this.access.unitScopeFor(actor.memberId, 'attendance.record', now),
      this.access.unitScopeFor(actor.memberId, 'activities.manage', now),
    ]);

    const activity = await this.prisma.activity.findFirst({
      where: { id: activityId, clubId },
      select: ACTIVITY_SELECT,
    });
    if (!activity) throw notFound('That activity does not exist.');

    const [members, marks] = await Promise.all([
      this.prisma.member.findMany({
        where: {
          clubId,
          status: 'ACTIVE',
          ...(activity.unitId ? { unitId: activity.unitId } : {}),
        },
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        select: { id: true, memberNumber: true, fullName: true, unitId: true },
      }),
      this.prisma.attendanceMark.findMany({
        where: { clubId, activityId: activity.id },
        select: REGISTER_MARK_SELECT,
      }),
    ]);

    const markByMember = new Map(marks.map((mark) => [mark.memberId, mark]));

    return {
      activity: toActivityResponse(
        activity,
        canActOnMember(editScope, activity.unitId),
      ),
      rows: members.map((member) => {
        const mark = markByMember.get(member.id);
        return toRegisterRow(
          {
            ...member,
            mark: mark
              ? {
                  status: mark.status,
                  markerName: mark.marker.fullName,
                  markedAt: mark.markedAt,
                  amendments: mark.amendments.map((a) => ({
                    previousStatus: a.previousStatus,
                    newStatus: a.newStatus,
                    byName: a.amender.fullName,
                    at: a.at,
                    reason: a.reason,
                  })),
                }
              : null,
          },
          canActOnMember(markScope, member.unitId),
        );
      }),
      markingOpen: isMarkingOpen(activity, now),
      ended: isAmendment(activity, now),
      closed: registerClosure(activity, now) !== null,
    };
  }

  /**
   * Marks (or corrects) one member. The activity row is locked first, so two
   * officers marking the same register queue up instead of racing.
   */
  async mark(
    actor: AttendanceActor,
    dto: MarkAttendanceDto,
    now = new Date(),
  ): Promise<MarkResponse> {
    const { clubId } = actor;
    const scope = await this.access.unitScopeFor(
      actor.memberId,
      'attendance.record',
      now,
    );
    const newStatus: MarkStatus = toDbStatus(dto.status);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${dto.activityId} AND club_id = ${clubId} FOR UPDATE`;
      const activity = await tx.activity.findFirst({
        where: { id: dto.activityId, clubId },
        select: {
          id: true,
          unitId: true,
          startsAt: true,
          endsAt: true,
          status: true,
          attendanceClosedAt: true,
        },
      });
      if (!activity) throw notFound('That activity does not exist.');

      const member = await tx.member.findFirst({
        where: { id: dto.memberId, clubId },
        select: { id: true, status: true, unitId: true },
      });
      if (!member) throw notFound('Member not found.');
      if (member.status !== 'ACTIVE') {
        throw new DomainException(
          ErrorCode.MEMBER_NOT_ACTIVE,
          'Only active members can be marked.',
          HttpStatus.CONFLICT,
        );
      }
      if (activity.unitId !== null && member.unitId !== activity.unitId) {
        throw new DomainException(
          ErrorCode.CONFLICT,
          "This member is not in the activity's unit.",
          HttpStatus.CONFLICT,
        );
      }
      if (!canActOnMember(scope, member.unitId)) {
        throw new DomainException(
          ErrorCode.FORBIDDEN,
          'Your office does not cover this member.',
          HttpStatus.FORBIDDEN,
        );
      }

      const existing = await tx.attendanceMark.findUnique({
        where: {
          activityId_memberId: {
            activityId: activity.id,
            memberId: member.id,
          },
        },
        select: MARK_SELECT,
      });

      const decision = decideMark({
        activity,
        existingStatus: existing?.status ?? null,
        newStatus,
        reason: dto.reason,
        isAdministrator: actor.isAdministrator,
        now,
      });

      switch (decision.kind) {
        case 'REFUSE':
          throw markProblemError(decision.problem);

        case 'UNCHANGED':
          // decideMark only returns UNCHANGED when a mark exists.
          return toMarkResponse({
            status: existing!.status,
            markerName: existing!.marker.fullName,
            markedAt: existing!.markedAt,
          });

        case 'CREATE': {
          const created = await tx.attendanceMark.create({
            data: {
              clubId,
              activityId: activity.id,
              memberId: member.id,
              status: newStatus,
              markedBy: actor.memberId,
              markedAt: now,
            },
            select: MARK_SELECT,
          });
          return toMarkResponse({
            status: created.status,
            markerName: created.marker.fullName,
            markedAt: created.markedAt,
          });
        }

        case 'OVERWRITE': {
          const updated = await tx.attendanceMark.update({
            where: { id: existing!.id },
            data: {
              status: newStatus,
              markedBy: actor.memberId,
              markedAt: now,
            },
            select: MARK_SELECT,
          });
          return toMarkResponse({
            status: updated.status,
            markerName: updated.marker.fullName,
            markedAt: updated.markedAt,
          });
        }

        case 'AMEND': {
          const markId = existing!.id;
          await tx.attendanceAmendment.create({
            data: {
              clubId,
              markId,
              previousStatus: existing!.status,
              newStatus,
              amendedBy: actor.memberId,
              reason: decision.reason,
              at: now,
            },
          });
          await tx.auditEntry.create({
            data: {
              clubId,
              actorUserId: actor.accountId,
              action: 'attendance.amended',
              entityType: 'attendance_mark',
              entityId: markId,
            },
          });
          // Only the status changes: the original marker and time stay on the
          // mark, and the amendment row is the history.
          const updated = await tx.attendanceMark.update({
            where: { id: markId },
            data: { status: newStatus },
            select: MARK_SELECT,
          });
          return toMarkResponse({
            status: updated.status,
            markerName: updated.marker.fullName,
            markedAt: updated.markedAt,
          });
        }
      }
    });
  }

  /**
   * Participation for the term running today. Counts only activities that
   * have started and were not cancelled; unmarked is shown, never counted as
   * absent.
   */
  async participation(
    actor: AttendanceActor,
    now = new Date(),
  ): Promise<ParticipationRowResponse[]> {
    const { clubId } = actor;
    const today = nairobiMidnightUtc(now);

    const term = await this.prisma.term.findFirst({
      where: { clubId, startDate: { lte: today }, endDate: { gte: today } },
      orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
      select: { startDate: true, endDate: true },
    });
    if (!term) return [];

    // Term dates are UTC midnights of Nairobi calendar days. Nairobi is UTC+3,
    // so the term starts 3 hours before startDate and ends 21 hours after
    // endDate (the next Nairobi midnight).
    const from = new Date(term.startDate.getTime() - 3 * HOUR_MS);
    const until = new Date(term.endDate.getTime() + 21 * HOUR_MS);

    const [activityRows, members] = await Promise.all([
      this.prisma.activity.findMany({
        where: { clubId, startsAt: { gte: from, lt: until } },
        select: { id: true, unitId: true, startsAt: true, status: true },
      }),
      this.prisma.member.findMany({
        where: { clubId, status: 'ACTIVE' },
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        select: { id: true, memberNumber: true, fullName: true, unitId: true },
      }),
    ]);

    const activities = activityRows.filter((a) =>
      countsTowardParticipation(a, now),
    );

    const statusByMember = new Map<string, Map<string, MarkStatus>>();
    if (activities.length > 0) {
      const marks = await this.prisma.attendanceMark.findMany({
        where: { clubId, activityId: { in: activities.map((a) => a.id) } },
        select: { activityId: true, memberId: true, status: true },
      });
      for (const mark of marks) {
        const forMember =
          statusByMember.get(mark.memberId) ?? new Map<string, MarkStatus>();
        forMember.set(mark.activityId, mark.status);
        statusByMember.set(mark.memberId, forMember);
      }
    }

    return members.map((member) => {
      const statuses = statusByMember.get(member.id);
      return toParticipationRow(
        member,
        summariseParticipation(member.unitId, activities, (activityId) =>
          statuses?.get(activityId),
        ),
      );
    });
  }
}
