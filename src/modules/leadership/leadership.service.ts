import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { nairobiMidnightUtc } from '../../common/nairobi-date';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AppointDto } from './dto/appoint.dto';
import type { EndAppointmentDto } from './dto/end-appointment.dto';
import {
  toAppointmentResponse,
  toLeadershipRows,
  type AppointmentResponse,
  type LeadershipRowResponse,
} from './leadership.mapper';
import {
  DEFAULT_BASIS,
  appointProblem,
  appointedText,
  leavesNoAdministrator,
  leftOfficeText,
  occupiedMessage,
  runningTerm,
  toDbBasis,
  type AppointProblem,
} from './leadership.rules';

/** Who is calling. Built from AuthUser in the controller, never from the body. */
export interface LeadershipActor {
  accountId: string;
  memberId: string;
  clubId: string;
  name: string;
}

const POSITION_SELECT = {
  id: true,
  name: true,
  unitId: true,
  requiredOffice: true,
  inVerifiedRoster: true,
} as const;

const HOLDER_SELECT = {
  positionId: true,
  member: {
    select: {
      id: true,
      fullName: true,
      memberNumber: true,
      status: true,
      account: { select: { id: true } },
    },
  },
} as const;

const forbidden = () =>
  new DomainException(
    ErrorCode.FORBIDDEN,
    'You do not belong to a club.',
    HttpStatus.FORBIDDEN,
  );

const notFound = (message: string) =>
  new DomainException(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);

function appointmentError(
  problem: AppointProblem,
  context: {
    positionId: string;
    positionName: string;
    termName: string;
    memberName: string;
    holderName: string | null;
  },
) {
  switch (problem) {
    case 'POSITION_RETIRED':
      return new DomainException(
        ErrorCode.CONFLICT,
        'This position is retired and accepts no new appointment.',
        HttpStatus.CONFLICT,
        { positionId: context.positionId },
      );
    case 'MEMBER_NOT_ACTIVE':
      return new DomainException(
        ErrorCode.MEMBER_NOT_ACTIVE,
        `${context.memberName} is not an active member. Choose an active member to fill this office.`,
        HttpStatus.CONFLICT,
      );
    case 'POSITION_OCCUPIED':
      return new DomainException(
        ErrorCode.POSITION_OCCUPIED,
        occupiedMessage(
          context.holderName,
          context.positionName,
          context.termName,
        ),
        HttpStatus.CONFLICT,
        { positionId: context.positionId },
      );
  }
}

@Injectable()
export class LeadershipService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every live position with its holder in the term running today. A holder
   * who is not ACTIVE is flagged 'attention'. Vacancies are derived here on
   * every read (FR-025), never stored.
   */
  async list(
    clubId: string | null,
    now = new Date(),
  ): Promise<LeadershipRowResponse[]> {
    if (!clubId) throw forbidden();
    const today = nairobiMidnightUtc(now);

    const [positions, holders] = await Promise.all([
      this.prisma.position.findMany({
        where: { clubId, retired: false },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: POSITION_SELECT,
      }),
      this.prisma.appointment.findMany({
        where: {
          clubId,
          endedAt: null,
          term: { startDate: { lte: today }, endDate: { gte: today } },
        },
        select: HOLDER_SELECT,
      }),
    ]);
    return toLeadershipRows(positions, holders);
  }

  /**
   * Puts an ACTIVE member into an office for the term running today. The
   * nominee's row is locked first, so an import cannot mark them departed
   * between our check and our write.
   */
  async appoint(
    actor: LeadershipActor,
    dto: AppointDto,
    now = new Date(),
  ): Promise<AppointmentResponse> {
    const { clubId } = actor;
    const today = nairobiMidnightUtc(now);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // A running term means the appointment can never predate its start (BR-021.4).
        const term = runningTerm(
          await tx.term.findMany({
            where: {
              clubId,
              startDate: { lte: today },
              endDate: { gte: today },
            },
            select: { id: true, name: true, startDate: true, endDate: true },
          }),
          today,
        );
        if (!term) {
          throw new DomainException(
            ErrorCode.TERM_ENDED,
            'The club has no running term. Set up the next term first.',
            HttpStatus.CONFLICT,
          );
        }

        const position = await tx.position.findFirst({
          where: { id: dto.positionId, clubId },
          select: { id: true, name: true, retired: true },
        });
        if (!position) throw notFound('Position not found.');

        await tx.$queryRaw`SELECT id FROM members WHERE id = ${dto.memberId} AND club_id = ${clubId} FOR UPDATE`;
        const member = await tx.member.findFirst({
          where: { id: dto.memberId, clubId },
          select: { id: true, fullName: true, status: true },
        });
        if (!member) throw notFound('Member not found.');

        const holder = await tx.appointment.findFirst({
          where: {
            clubId,
            positionId: position.id,
            termId: term.id,
            endedAt: null,
          },
          select: { member: { select: { fullName: true } } },
        });

        const problem = appointProblem({
          positionRetired: position.retired,
          memberStatus: member.status,
          occupied: holder !== null,
        });
        if (problem) {
          throw appointmentError(problem, {
            positionId: position.id,
            positionName: position.name,
            termName: term.name,
            memberName: member.fullName,
            holderName: holder?.member.fullName ?? null,
          });
        }

        const created = await tx.appointment.create({
          data: {
            clubId,
            positionId: position.id,
            memberId: member.id,
            termId: term.id,
            appointedBy: actor.memberId,
            appointedAt: now,
            basis: toDbBasis(dto.basis ?? DEFAULT_BASIS),
          },
          select: { id: true },
        });
        await tx.memberEvent.create({
          data: {
            clubId,
            memberId: member.id,
            actor: actor.name,
            text: appointedText(position.name, term.name),
          },
        });
        await tx.auditEntry.create({
          data: {
            clubId,
            actorUserId: actor.accountId,
            action: 'leadership.appointed',
            entityType: 'appointment',
            entityId: created.id,
          },
        });

        return toAppointmentResponse({
          id: created.id,
          positionId: position.id,
          memberId: member.id,
          termName: term.name,
          appointedAt: now,
          appointedBy: actor.name,
          endedAt: null,
        });
      });
    } catch (error) {
      // The partial unique index caught a race for the same slot.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new DomainException(
          ErrorCode.POSITION_OCCUPIED,
          'This position already has a holder for the term.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /**
   * Ends the open appointment for a position in the running term. The row is
   * kept (AC-021.4). Access ends on the holder's next request, because access
   * is read fresh each time. Refused if it would leave the club with no
   * active administrator.
   */
  async end(
    actor: LeadershipActor,
    dto: EndAppointmentDto,
    now = new Date(),
  ): Promise<AppointmentResponse> {
    const { clubId } = actor;
    const today = nairobiMidnightUtc(now);

    return this.prisma.$transaction(async (tx) => {
      // Ends on one club queue up here, so the administrator check below is race-free.
      await tx.$queryRaw`SELECT id FROM clubs WHERE id = ${clubId} FOR UPDATE`;

      const current = await tx.appointment.findMany({
        where: {
          clubId,
          endedAt: null,
          term: { startDate: { lte: today }, endDate: { gte: today } },
        },
        select: {
          id: true,
          positionId: true,
          memberId: true,
          appointedAt: true,
          member: {
            select: { status: true, account: { select: { id: true } } },
          },
          position: { select: { name: true, accessLevel: true } },
          term: { select: { name: true } },
          appointer: { select: { fullName: true } },
        },
      });

      const target = current.find((a) => a.positionId === dto.positionId);
      if (!target) throw notFound('That position has no holder.');

      const guard = leavesNoAdministrator(
        current.map((a) => ({
          id: a.id,
          memberStatus: a.member.status,
          hasAccount: a.member.account !== null,
          accessLevel: a.position.accessLevel,
        })),
        target.id,
      );
      if (guard) {
        throw new DomainException(
          ErrorCode.LAST_ADMINISTRATOR,
          'No other administrator who can sign in would remain. Appoint another administrator, and invite them, first.',
          HttpStatus.CONFLICT,
          { positionId: dto.positionId },
        );
      }

      const claimed = await tx.appointment.updateMany({
        where: { id: target.id, clubId, endedAt: null },
        data: { endedAt: now, endReason: dto.reason ?? null },
      });
      if (claimed.count !== 1) throw notFound('That position has no holder.');

      await tx.memberEvent.create({
        data: {
          clubId,
          memberId: target.memberId,
          actor: actor.name,
          text: leftOfficeText(target.position.name),
        },
      });
      await tx.auditEntry.create({
        data: {
          clubId,
          actorUserId: actor.accountId,
          action: 'leadership.appointment_ended',
          entityType: 'appointment',
          entityId: target.id,
        },
      });

      return toAppointmentResponse({
        id: target.id,
        positionId: target.positionId,
        memberId: target.memberId,
        termName: target.term.name,
        appointedAt: target.appointedAt,
        appointedBy: target.appointer.fullName,
        endedAt: now,
      });
    });
  }
}
