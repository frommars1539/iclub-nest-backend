import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { nairobiMidnightUtc } from '../../common/nairobi-date';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { canActAsAdministrator } from '../leadership/leadership.rules';
import { toDbMembershipSource } from '../clubs/club-setup.rules';
import type { CommitImportDto } from './dto/commit-import.dto';
import type { DryRunImportDto } from './dto/dry-run-import.dto';
import {
  closedPayload,
  parseStoredPayload,
  reportsMatch,
} from './import-report.rules';
import {
  MAX_IMPORT_ROWS,
  REPORT_LIFETIME_MS,
  applyResolutions,
  buildImportReport,
  checkImportRows,
  parseResolutions,
  type ImportCategories,
  type ImportRowInput,
  type ResolutionProblem,
  type RowsProblem,
} from './roster-import.rules';

/** Who is calling. Built from AuthUser in the controller, never from the body. */
export interface ImportActor {
  accountId: string;
  clubId: string;
  name: string;
}

/** Mirrors the frontend's ImportReport type. */
export type ImportReportResponse = {
  id: string;
  createdAt: string;
  expiresAt: string;
  totalRows: number;
} & ImportCategories;

/** Mirrors the frontend's CommitImportResult type. */
export type CommitImportResult = {
  added: number;
  departed: number;
  excluded: number;
};

/** Only clubs whose membership follows an imported roster may import. */
const IMPORT_SOURCE = toDbMembershipSource('import_roster');

/** PERF-012.1 and PERF-012.2. Prisma's default for interactive transactions is 5 seconds. */
const DRY_RUN_TIMEOUT_MS = 15_000;
const COMMIT_TIMEOUT_MS = 30_000;

const REGISTER_SELECT = {
  id: true,
  memberNumber: true,
  fullName: true,
  status: true,
} as const;

const ROWS_MESSAGES: Record<RowsProblem, string> = {
  EMPTY: 'The roster has no rows.',
  TOO_MANY: `A roster can have at most ${MAX_IMPORT_ROWS} rows.`,
  ROW_NUMBER_DUPLICATE: 'Row numbers must be unique.',
};

const stale = (message: string, status: number = HttpStatus.CONFLICT) =>
  new DomainException(ErrorCode.IMPORT_REPORT_STALE, message, status);

function resolutionError(problem: ResolutionProblem, rowNumber: number) {
  switch (problem) {
    case 'UNRESOLVED':
      return new DomainException(
        ErrorCode.CONFLICT,
        `Row ${rowNumber} still needs a decision.`,
        HttpStatus.CONFLICT,
        { rowNumber },
      );
    case 'ONLY_EXCLUDE':
      return new DomainException(
        ErrorCode.VALIDATION_FAILED,
        `Row ${rowNumber} cannot be matched to a unit, so it can only be excluded.`,
        HttpStatus.BAD_REQUEST,
        { rowNumber },
      );
    case 'UNIT_UNKNOWN':
      return new DomainException(
        ErrorCode.NOT_FOUND,
        'Unit not found.',
        HttpStatus.NOT_FOUND,
        { rowNumber },
      );
    case 'NUMBER_TAKEN':
      return new DomainException(
        ErrorCode.MEMBER_NUMBER_TAKEN,
        `Row ${rowNumber}: that member number is already in use.`,
        HttpStatus.CONFLICT,
        { field: 'memberNumber', rowNumber },
      );
  }
}

/** Prisma wants its own JSON type; ours is plain data. */
const toJson = (value: unknown) => value as Prisma.InputJsonValue;

@Injectable()
export class RosterImportService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Compares the roster with the register and stores the report. Changes no
   * member. A newer dry run replaces the club's older pending report (BR-012.2).
   */
  async dryRun(
    actor: ImportActor,
    dto: DryRunImportDto,
    now = new Date(),
  ): Promise<ImportReportResponse> {
    const rows: ImportRowInput[] = dto.rows.map((row) => ({
      rowNumber: row.rowNumber,
      memberNumber: row.memberNumber,
      fullName: row.fullName,
      unit: row.unit,
    }));
    const problem = checkImportRows(rows);
    if (problem) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        ROWS_MESSAGES[problem],
        HttpStatus.BAD_REQUEST,
        { field: 'rows' },
      );
    }

    const digest = createHash('sha256')
      .update(JSON.stringify(rows))
      .digest('hex');
    const expiresAt = new Date(now.getTime() + REPORT_LIFETIME_MS);
    const { clubId } = actor;

    return this.prisma.$transaction(
      async (tx) => {
        await this.lockClub(tx, clubId);
        await this.assertImportSource(tx, clubId);

        const register = await this.readRegister(tx, clubId);
        const units = await this.readUnits(tx, clubId);
        const categories = buildImportReport(rows, register, units);

        // The older report keeps only counts and its digest (BR-012.4).
        const pending = await tx.importReport.findMany({
          where: { clubId, status: 'PENDING' },
          select: { id: true, payload: true },
        });
        for (const old of pending) {
          await tx.importReport.updateMany({
            where: { id: old.id, clubId },
            data: {
              status: 'SUPERSEDED',
              payload: toJson(
                closedPayload(
                  parseStoredPayload(old.payload),
                  'superseded',
                  now,
                ),
              ),
            },
          });
        }

        const created = await tx.importReport.create({
          data: {
            clubId,
            createdAt: now,
            expiresAt,
            status: 'PENDING',
            totalRows: rows.length,
            payload: toJson({ digest, rows, report: categories }),
          },
          select: { id: true },
        });
        await this.audit(tx, actor, 'import.dry_run', created.id);

        return {
          id: created.id,
          createdAt: now.toISOString(),
          expiresAt: expiresAt.toISOString(),
          totalRows: rows.length,
          ...categories,
        };
      },
      { timeout: DRY_RUN_TIMEOUT_MS },
    );
  }

  /**
   * Applies the stored report. The register is compared with it again first:
   * if anything the operator reviewed has changed, nothing is written
   * (AC-012.3). One transaction, so a failure leaves nothing half applied
   * (ERR-012.4).
   */
  async commit(
    actor: ImportActor,
    dto: CommitImportDto,
    now = new Date(),
  ): Promise<CommitImportResult> {
    const resolutions = parseResolutions(dto.resolutions);
    if (!resolutions) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'The decisions are not valid.',
        HttpStatus.BAD_REQUEST,
        { field: 'resolutions' },
      );
    }
    const { clubId } = actor;

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.lockClub(tx, clubId);
          await this.assertImportSource(tx, clubId);

          // Scoped to the caller's club: another club's report looks unknown.
          const row = await tx.importReport.findFirst({
            where: { id: dto.reportId, clubId },
            select: { id: true, status: true, expiresAt: true, payload: true },
          });
          if (!row || row.status !== 'PENDING') {
            throw stale(
              'That report can no longer be used. Run the dry run again.',
            );
          }
          if (row.expiresAt.getTime() < now.getTime()) {
            throw stale(
              'This report has expired. Run the dry run again.',
              HttpStatus.GONE,
            );
          }
          const stored = parseStoredPayload(row.payload);
          if (!stored) {
            throw stale(
              'That report can no longer be used. Run the dry run again.',
            );
          }

          const register = await this.readRegister(tx, clubId);
          const units = await this.readUnits(tx, clubId);
          const fresh = buildImportReport(stored.rows, register, units);
          if (!reportsMatch(stored.report, fresh)) {
            throw stale(
              'The register or the units changed since the dry run. Run it again.',
            );
          }

          const resolved = applyResolutions(
            fresh,
            resolutions,
            units.map((unit) => unit.id),
            register.flatMap((m) => (m.memberNumber ? [m.memberNumber] : [])),
          );
          if (!resolved.ok) {
            throw resolutionError(resolved.problem, resolved.rowNumber);
          }

          const departingIds = fresh.departures.map((d) => d.memberId);
          if (departingIds.length > 0) {
            await this.lockMembers(tx, clubId, departingIds);
            await this.assertAdministratorRemains(
              tx,
              clubId,
              departingIds,
              now,
            );

            const departed = await tx.member.updateMany({
              where: { id: { in: departingIds }, clubId, status: 'ACTIVE' },
              data: { status: 'DEPARTED' },
            });
            if (departed.count !== departingIds.length) {
              throw stale(
                'The register changed during the commit. Run the dry run again.',
              );
            }
            await tx.memberEvent.createMany({
              data: departingIds.map((memberId) => ({
                clubId,
                memberId,
                actor: actor.name,
                text: 'Marked as departing by roster import',
              })),
            });
          }

          if (resolved.additions.length > 0) {
            const today = nairobiMidnightUtc(now);
            const created = resolved.additions.map((addition) => ({
              id: randomUUID(),
              clubId,
              unitId: addition.unitId,
              memberNumber: addition.memberNumber,
              fullName: addition.fullName,
              status: 'ACTIVE' as const,
              joinDate: today,
            }));
            await tx.member.createMany({ data: created });
            await tx.memberEvent.createMany({
              data: created.map((member) => ({
                clubId,
                memberId: member.id,
                actor: actor.name,
                text: 'Added by roster import',
              })),
            });
          }

          const closed = await tx.importReport.updateMany({
            where: { id: row.id, clubId, status: 'PENDING' },
            data: {
              status: 'COMMITTED',
              payload: toJson(closedPayload(stored, 'committed', now)),
            },
          });
          if (closed.count !== 1) {
            throw stale(
              'That report can no longer be used. Run the dry run again.',
            );
          }
          await this.audit(tx, actor, 'import.committed', row.id);

          return {
            added: resolved.additions.length,
            departed: departingIds.length,
            excluded: resolved.excluded,
          };
        },
        { timeout: COMMIT_TIMEOUT_MS },
      );
    } catch (error) {
      // A member was added with one of these numbers while we were committing.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw stale(
          'The register changed during the commit. Run the dry run again.',
        );
      }
      throw error;
    }
  }

  /** Row lock: imports and other writes on this club queue here until we commit. */
  private async lockClub(tx: Prisma.TransactionClient, clubId: string) {
    await tx.$queryRaw`SELECT id FROM clubs WHERE id = ${clubId} FOR UPDATE`;
  }

  /**
   * Locks the members about to depart, so a concurrent appointment cannot
   * give one of them an office between our check and our write.
   */
  private async lockMembers(
    tx: Prisma.TransactionClient,
    clubId: string,
    memberIds: string[],
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM members WHERE club_id = ${clubId} AND id IN (${Prisma.join(memberIds)}) FOR UPDATE`,
    );
  }

  private async assertImportSource(
    tx: Prisma.TransactionClient,
    clubId: string,
  ) {
    const club = await tx.club.findUnique({
      where: { id: clubId },
      select: { membershipSource: true },
    });
    if (club?.membershipSource !== IMPORT_SOURCE) {
      throw new DomainException(
        ErrorCode.MEMBERSHIP_SOURCE_MISMATCH,
        'This club does not use roster import.',
        HttpStatus.CONFLICT,
      );
    }
  }

  private readRegister(tx: Prisma.TransactionClient, clubId: string) {
    return tx.member.findMany({
      where: { clubId },
      orderBy: { id: 'asc' },
      select: REGISTER_SELECT,
    });
  }

  private readUnits(tx: Prisma.TransactionClient, clubId: string) {
    return tx.unit.findMany({
      where: { clubId, active: true },
      select: { id: true, name: true },
    });
  }

  /**
   * Officeholders depart like anyone else (FR-012 TC-012.3), but a commit that
   * would leave the club with no active administrator is refused: only ACTIVE
   * members hold permissions, so nobody could undo it. Uses the same notion
   * of "current office" as AccessService.
   */
  /**
   * Officeholders depart like anyone else (FR-012 TC-012.3), but a commit that
   * would leave the club with no administrator who can sign in is refused:
   * only ACTIVE members hold permissions, so nobody could undo it. Uses the
   * same notion of "current office" as AccessService and the same
   * administrator rule as the leadership guard (canActAsAdministrator).
   */
  private async assertAdministratorRemains(
    tx: Prisma.TransactionClient,
    clubId: string,
    departingIds: readonly string[],
    now: Date,
  ) {
    const today = nairobiMidnightUtc(now);
    const appointments = await tx.appointment.findMany({
      where: {
        clubId,
        endedAt: null,
        term: { startDate: { lte: today }, endDate: { gte: today } },
      },
      select: {
        memberId: true,
        member: {
          select: { status: true, account: { select: { id: true } } },
        },
        position: { select: { accessLevel: true } },
      },
    });

    const leaving = new Set(departingIds);
    const administrators = appointments.filter((a) =>
      canActAsAdministrator({
        memberStatus: a.member.status,
        hasAccount: a.member.account !== null,
        accessLevel: a.position.accessLevel,
      }),
    );
    const remaining = administrators.filter((a) => !leaving.has(a.memberId));

    if (administrators.length > 0 && remaining.length === 0) {
      throw new DomainException(
        ErrorCode.MEMBER_HOLDS_OFFICE,
        'This import would leave the club with no administrator who can sign in. Include the administrators in the roster, or add another administrator and invite them first.',
        HttpStatus.CONFLICT,
        {
          memberIds: [...new Set(administrators.map((a) => a.memberId))],
        },
      );
    }
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actor: ImportActor,
    action: string,
    reportId: string,
  ) {
    await tx.auditEntry.create({
      data: {
        clubId: actor.clubId,
        actorUserId: actor.accountId,
        action,
        entityType: 'import_report',
        entityId: reportId,
      },
    });
  }
}
