import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  checkSetupTerm,
  planPositions,
  planUnits,
  setupGaps,
  toDbMembershipSource,
  type ExistingPosition,
  type PositionPlan,
  type PositionProblem,
  type UnitPlan,
  type UnitProblem,
} from './club-setup.rules';
import {
  CLUB_SETUP_STATUS_COMPLETE,
  CLUB_SETUP_STATUS_INITIAL,
} from './club.constants';
import { CLUB_SELECT, toClubResponse, type ClubResponse } from './club.mapper';
import type { UpdateClubDto } from './dto/update-club.dto';

/** Who is saving setup. Always taken from the signed-in user, never from the body. */
export interface SetupActor {
  accountId: string;
  clubId: string;
  memberId: string;
}

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);

const UNIT_MESSAGES: Record<Exclude<UnitProblem, 'UNIT_IN_USE'>, string> = {
  UNIT_NAME_BLANK: 'A unit needs a name.',
  UNIT_NAME_DUPLICATE: 'Two units have the same name.',
  UNIT_ID_DUPLICATE: 'The same unit was sent twice.',
};

function unitError(problem: UnitProblem, name: string) {
  if (problem === 'UNIT_IN_USE') {
    return new DomainException(
      ErrorCode.UNIT_IN_USE,
      `"${name}" is still used by a position. Change that position's unit first.`,
      HttpStatus.CONFLICT,
      { field: 'units' },
    );
  }
  return new DomainException(
    ErrorCode.VALIDATION_FAILED,
    UNIT_MESSAGES[problem],
    HttpStatus.BAD_REQUEST,
    { field: 'units', name },
  );
}

const POSITION_MESSAGES: Record<
  Exclude<PositionProblem, 'POSITION_IN_USE' | 'POSITION_UNIT_UNKNOWN'>,
  string
> = {
  POSITION_NAME_BLANK: 'A position needs a name.',
  POSITION_NAME_DUPLICATE: 'Two positions have the same name in the same unit.',
  POSITION_ID_DUPLICATE: 'The same position was sent twice.',
};

function positionError(problem: PositionProblem, name: string) {
  if (problem === 'POSITION_IN_USE') {
    return new DomainException(
      ErrorCode.POSITION_IN_USE,
      `"${name}" has a holder, so setup cannot remove it or change its access level or unit.`,
      HttpStatus.CONFLICT,
      { field: 'positions' },
    );
  }
  if (problem === 'POSITION_UNIT_UNKNOWN') {
    // Same answer for "unknown" and "another club's": ids cannot be probed.
    return new DomainException(
      ErrorCode.NOT_FOUND,
      'Unit not found.',
      HttpStatus.NOT_FOUND,
    );
  }
  return new DomainException(
    ErrorCode.VALIDATION_FAILED,
    POSITION_MESSAGES[problem],
    HttpStatus.BAD_REQUEST,
    { field: 'positions', name },
  );
}

@Injectable()
export class ClubSetupService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Saves one or more wizard steps. Everything happens in one transaction
   * with the club row locked, so two saves on the same club run one after the
   * other and a failure leaves nothing half-applied.
   */
  async updateClub(
    actor: SetupActor,
    dto: UpdateClubDto,
    now = new Date(),
  ): Promise<ClubResponse> {
    // Checked before touching the database: it needs nothing from it.
    if (dto.term) this.assertTerm(dto.term, now);

    const { clubId } = actor;
    return this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, clubId);
      const club = await this.readClub(tx, clubId);
      if (club.setupStatus === CLUB_SETUP_STATUS_COMPLETE) {
        throw new DomainException(
          ErrorCode.SETUP_COMPLETE,
          'Club setup is finished and can no longer be edited here.',
        );
      }

      // Units first. They are checked against the positions as they were
      // before this request, so a unit and the positions using it cannot be
      // changed in the same call.
      const deactivated = new Set<string>();
      if (dto.units) {
        const usedUnitIds = club.positions.flatMap((p) =>
          p.unitId ? [p.unitId] : [],
        );
        const result = planUnits(dto.units, club.units, usedUnitIds);
        if (!result.ok) throw unitError(result.problem, result.name);
        for (const id of result.plan.deactivate) deactivated.add(id);
        await this.applyUnits(tx, clubId, result.plan);
      }

      if (dto.positions) {
        const appointments = await tx.appointment.findMany({
          where: { clubId, endedAt: null },
          select: { positionId: true, memberId: true },
        });
        const existing: ExistingPosition[] = club.positions.map((p) => ({
          ...p,
          held: appointments.some((a) => a.positionId === p.id),
          heldByCaller: appointments.some(
            (a) => a.positionId === p.id && a.memberId === actor.memberId,
          ),
        }));
        const activeUnitIds = club.units
          .filter((u) => !deactivated.has(u.id))
          .map((u) => u.id);

        const result = planPositions(dto.positions, existing, activeUnitIds);
        if (!result.ok) throw positionError(result.problem, result.name);
        await this.applyPositions(tx, clubId, result.plan);
      }

      const data: Prisma.ClubUpdateInput = {};
      if (dto.institution !== undefined) {
        data.institution = dto.institution === '' ? null : dto.institution;
      }
      if (dto.membershipSource !== undefined) {
        data.membershipSource = toDbMembershipSource(dto.membershipSource);
      }
      if (Object.keys(data).length > 0) {
        await tx.club.update({ where: { id: clubId }, data });
      }

      if (dto.term) {
        // A club has exactly one term while it is being set up. Updating by
        // club and insisting on one row means a surprise (two terms) rolls
        // everything back instead of editing both.
        const updated = await tx.term.updateMany({
          where: { clubId },
          data: {
            name: dto.term.name,
            startDate: toDate(dto.term.startDate),
            endDate: toDate(dto.term.endDate),
          },
        });
        if (updated.count !== 1) {
          throw new DomainException(
            ErrorCode.CONFLICT,
            'This club has more than one term, so setup cannot edit it.',
          );
        }
      }

      if (Object.values(dto).some((value) => value !== undefined)) {
        await this.audit(tx, actor, 'club.setup.updated');
      }

      return toClubResponse(await this.readClub(tx, clubId), now);
    });
  }

  /** Marks setup complete. Safe to repeat: an already complete club is returned unchanged. */
  async completeClub(
    actor: SetupActor,
    now = new Date(),
  ): Promise<ClubResponse> {
    const { clubId } = actor;
    return this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, clubId);
      const club = await this.readClub(tx, clubId);
      if (club.setupStatus === CLUB_SETUP_STATUS_COMPLETE) {
        return toClubResponse(club, now);
      }

      const missing = setupGaps({ membershipSource: club.membershipSource });
      if (missing.length > 0) {
        throw new DomainException(
          ErrorCode.SETUP_INCOMPLETE,
          'Choose how your club adds members before finishing setup.',
          HttpStatus.UNPROCESSABLE_ENTITY,
          { missing },
        );
      }

      await tx.club.updateMany({
        where: { id: clubId, setupStatus: CLUB_SETUP_STATUS_INITIAL },
        data: { setupStatus: CLUB_SETUP_STATUS_COMPLETE },
      });
      await this.audit(tx, actor, 'club.setup.completed');

      return toClubResponse(await this.readClub(tx, clubId), now);
    });
  }

  private assertTerm(
    term: { name: string; startDate: string; endDate: string },
    now: Date,
  ) {
    const problem = checkSetupTerm(term, now);
    if (problem === 'END_NOT_AFTER_START') {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'The term must end after it starts.',
        HttpStatus.BAD_REQUEST,
        { field: 'endDate' },
      );
    }
    if (problem === 'EXCLUDES_TODAY') {
      throw new DomainException(
        ErrorCode.TERM_EXCLUDES_TODAY,
        'While setting up, the term must include today. You can add later terms once setup is finished.',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { field: 'startDate' },
      );
    }
  }

  /** Row lock: a second request on this club waits here until we commit. */
  private async lockClub(tx: Prisma.TransactionClient, clubId: string) {
    await tx.$queryRaw`SELECT id FROM clubs WHERE id = ${clubId} FOR UPDATE`;
  }

  private async readClub(tx: Prisma.TransactionClient, clubId: string) {
    const club = await tx.club.findUnique({
      where: { id: clubId },
      select: CLUB_SELECT,
    });
    if (!club) {
      throw new DomainException(
        ErrorCode.NOT_FOUND,
        'Club not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    return club;
  }

  private async applyUnits(
    tx: Prisma.TransactionClient,
    clubId: string,
    plan: UnitPlan,
  ) {
    if (plan.create.length > 0) {
      await tx.unit.createMany({
        data: plan.create.map((unit) => ({ clubId, name: unit.name })),
      });
    }
    for (const unit of plan.rename) {
      await tx.unit.updateMany({
        where: { id: unit.id, clubId },
        data: { name: unit.name },
      });
    }
    if (plan.deactivate.length > 0) {
      await tx.unit.updateMany({
        where: { id: { in: plan.deactivate }, clubId },
        data: { active: false },
      });
    }
  }

  private async applyPositions(
    tx: Prisma.TransactionClient,
    clubId: string,
    plan: PositionPlan,
  ) {
    if (plan.create.length > 0) {
      await tx.position.createMany({
        data: plan.create.map((p) => ({
          clubId,
          name: p.name,
          unitId: p.unitId,
          requiredOffice: p.requiredOffice,
          inVerifiedRoster: p.inVerifiedRoster,
          accessLevel: p.accessLevel,
        })),
      });
    }
    for (const p of plan.update) {
      await tx.position.updateMany({
        where: { id: p.id, clubId },
        data: {
          name: p.name,
          unitId: p.unitId,
          requiredOffice: p.requiredOffice,
          inVerifiedRoster: p.inVerifiedRoster,
          accessLevel: p.accessLevel,
        },
      });
    }
    if (plan.retire.length > 0) {
      await tx.position.updateMany({
        where: { id: { in: plan.retire }, clubId },
        data: { retired: true },
      });
    }
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actor: SetupActor,
    action: string,
  ) {
    await tx.auditEntry.create({
      data: {
        clubId: actor.clubId,
        actorUserId: actor.accountId,
        action,
        entityType: 'club',
        entityId: actor.clubId,
      },
    });
  }
}
