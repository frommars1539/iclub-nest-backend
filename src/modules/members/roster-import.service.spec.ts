import { jest } from '@jest/globals';
import { ErrorCode } from '../../common/errors/error-codes';
import { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CommitImportDto } from './dto/commit-import.dto';
import type { DryRunImportDto } from './dto/dry-run-import.dto';
import { RosterImportService } from './roster-import.service';
import { MAX_IMPORT_ROWS, buildImportReport } from './roster-import.rules';

const NOW = new Date('2026-11-30T10:00:00Z'); // 30 November in Nairobi
const actor = { accountId: 'acc1', clubId: 'club1', name: 'Jeremy Owiti' };

type RegisterRow = {
  id: string;
  memberNumber: string | null;
  fullName: string;
  status: 'ACTIVE' | 'INACTIVE' | 'DEPARTED';
};
type StoredRow = {
  id: string;
  status: string;
  expiresAt: Date;
  payload: unknown;
};
type AppointmentRow = {
  memberId: string;
  member: { status: string; account: { id: string } | null };
  position: { accessLevel: string };
};

const REGISTER: RegisterRow[] = [
  { id: 'm0', memberNumber: null, fullName: 'Jeremy', status: 'ACTIVE' },
  { id: 'm1', memberNumber: 'CS/001', fullName: 'Amina', status: 'ACTIVE' },
  { id: 'm2', memberNumber: 'CS/002', fullName: 'Brian', status: 'ACTIVE' },
];
const UNITS = [{ id: 'u1', name: 'Year 1' }];

/** A current appointment; the holder is ACTIVE with an account unless said otherwise. */
const office = (
  memberId: string,
  accessLevel: string,
  over: { status?: string; hasAccount?: boolean } = {},
): AppointmentRow => ({
  memberId,
  member: {
    status: over.status ?? 'ACTIVE',
    account: over.hasAccount === false ? null : { id: `acc-${memberId}` },
  },
  position: { accessLevel },
});

const row = (
  rowNumber: number,
  memberNumber: string,
  fullName: string,
  unit = '',
) => ({ rowNumber, memberNumber, fullName, unit });

// CS/001 stays, CS/004 is new, CS/002 (Brian) is missing, so he departs.
const ROWS = [row(2, 'CS/001', 'Amina', 'Year 1'), row(3, 'CS/004', 'Dan')];

function setup() {
  const tx = {
    $queryRaw: jest.fn(async (..._args: unknown[]) => []),
    club: {
      findUnique: jest.fn(
        async (
          _args: unknown,
        ): Promise<{ membershipSource: string | null } | null> => ({
          membershipSource: 'DERIVED',
        }),
      ),
    },
    member: {
      findMany: jest.fn(
        async (_args: unknown): Promise<RegisterRow[]> => REGISTER,
      ),
      createMany: jest.fn(async (_args: unknown) => ({ count: 0 })),
      updateMany: jest.fn(
        async (args: { where: { id: { in: string[] } } }) => ({
          count: args.where.id.in.length,
        }),
      ),
    },
    unit: { findMany: jest.fn(async (_args: unknown) => UNITS) },
    memberEvent: {
      createMany: jest.fn(async (_args: unknown) => ({ count: 0 })),
    },
    importReport: {
      findMany: jest.fn(
        async (
          _args: unknown,
        ): Promise<{ id: string; payload: unknown }[]> => [],
      ),
      create: jest.fn(async (_args: unknown) => ({ id: 'rep1' })),
      findFirst: jest.fn(
        async (_args: unknown): Promise<StoredRow | null> => null,
      ),
      updateMany: jest.fn(async (_args: unknown) => ({ count: 1 })),
    },
    appointment: {
      findMany: jest.fn(
        async (_args: unknown): Promise<AppointmentRow[]> => [],
      ),
    },
    auditEntry: { create: jest.fn(async (_args: unknown) => ({})) },
  };
  const prisma = {
    $transaction: async (
      fn: (client: typeof tx) => Promise<unknown>,
      _options?: unknown,
    ) => fn(tx),
  } as unknown as PrismaService;
  return { tx, service: new RosterImportService(prisma) };
}

type Tx = ReturnType<typeof setup>['tx'];

/** Stores a PENDING report built the way a dry run would build it. */
function pending(
  tx: Tx,
  rows = ROWS,
  register: RegisterRow[] = REGISTER,
  over: Partial<StoredRow> = {},
) {
  tx.importReport.findFirst.mockResolvedValue({
    id: 'rep1',
    status: 'PENDING',
    expiresAt: new Date(NOW.getTime() + 3_600_000),
    payload: {
      digest: 'd1',
      rows,
      report: buildImportReport(rows, register, UNITS),
    },
    ...over,
  });
}

const dryRunDto = (rows: unknown[]) => ({ rows }) as unknown as DryRunImportDto;
const commitDto = (resolutions?: unknown) =>
  ({ reportId: 'rep1', resolutions }) as unknown as CommitImportDto;

describe('RosterImportService.dryRun', () => {
  it('compares the roster with the register, stores the report and returns it', async () => {
    const { tx, service } = setup();

    const report = await service.dryRun(actor, dryRunDto(ROWS), NOW);

    expect(report).toEqual({
      id: 'rep1',
      createdAt: '2026-11-30T10:00:00.000Z',
      expiresAt: '2026-12-01T10:00:00.000Z',
      totalRows: 2,
      additions: [
        { rowNumber: 3, memberNumber: 'CS/004', fullName: 'Dan', unitId: null },
      ],
      departures: [
        { memberId: 'm2', memberNumber: 'CS/002', fullName: 'Brian' },
      ],
      unchanged: 1,
      duplicates: [],
      unmatched: [],
    });
    expect(tx.importReport.create).toHaveBeenCalledWith({
      data: {
        clubId: 'club1',
        createdAt: NOW,
        expiresAt: new Date('2026-12-01T10:00:00.000Z'),
        status: 'PENDING',
        totalRows: 2,
        payload: {
          digest: expect.any(String),
          rows: ROWS,
          report: expect.objectContaining({ unchanged: 1 }),
        },
      },
      select: { id: true },
    });
    expect(tx.auditEntry.create).toHaveBeenCalledWith({
      data: {
        clubId: 'club1',
        actorUserId: 'acc1',
        action: 'import.dry_run',
        entityType: 'import_report',
        entityId: 'rep1',
      },
    });
  });

  it('changes no member', async () => {
    const { tx, service } = setup();

    await service.dryRun(actor, dryRunDto(ROWS), NOW);

    expect(tx.member.createMany).not.toHaveBeenCalled();
    expect(tx.member.updateMany).not.toHaveBeenCalled();
    expect(tx.memberEvent.createMany).not.toHaveBeenCalled();
  });

  it('replaces an earlier pending report, which keeps only counts and its digest', async () => {
    const { tx, service } = setup();
    tx.importReport.findMany.mockResolvedValue([
      {
        id: 'old1',
        payload: {
          digest: 'dOld',
          rows: [row(2, 'CS/009', 'Zed')],
          report: {
            additions: [],
            departures: [],
            unchanged: 1,
            duplicates: [],
            unmatched: [],
          },
        },
      },
    ]);

    await service.dryRun(actor, dryRunDto(ROWS), NOW);

    expect(tx.importReport.updateMany).toHaveBeenCalledWith({
      where: { id: 'old1', clubId: 'club1' },
      data: {
        status: 'SUPERSEDED',
        payload: {
          digest: 'dOld',
          counts: {
            rows: 1,
            additions: 0,
            departures: 0,
            unchanged: 1,
            duplicates: 0,
            unmatched: 0,
          },
          outcome: 'superseded',
          closedAt: '2026-11-30T10:00:00.000Z',
        },
      },
    });
  });

  it('refuses a club that does not use roster import, or has not chosen yet', async () => {
    for (const membershipSource of ['APPROVED', 'OPEN', null]) {
      const { tx, service } = setup();
      tx.club.findUnique.mockResolvedValue({ membershipSource });

      await expect(
        service.dryRun(actor, dryRunDto(ROWS), NOW),
      ).rejects.toMatchObject({ code: ErrorCode.MEMBERSHIP_SOURCE_MISMATCH });
      expect(tx.importReport.create).not.toHaveBeenCalled();
    }
  });

  it('refuses an empty roster, too many rows and repeated row numbers before touching the database', async () => {
    const tooMany = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) =>
      row(i + 1, `CS/${i}`, 'X'),
    );
    for (const rows of [
      [],
      tooMany,
      [row(2, 'CS/1', 'A'), row(2, 'CS/2', 'B')],
    ]) {
      const { tx, service } = setup();
      await expect(
        service.dryRun(actor, dryRunDto(rows), NOW),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    }
  });
});

describe('RosterImportService.commit', () => {
  it('applies exactly the reviewed changes and closes the report', async () => {
    const { tx, service } = setup();
    pending(tx);

    const result = await service.commit(actor, commitDto(), NOW);

    expect(result).toEqual({ added: 1, departed: 1, excluded: 0 });
    // The club row, then the member who departs.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.importReport.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'rep1', clubId: 'club1' } }),
    );
    expect(tx.member.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['m2'] }, clubId: 'club1', status: 'ACTIVE' },
      data: { status: 'DEPARTED' },
    });
    expect(tx.memberEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          clubId: 'club1',
          memberId: 'm2',
          actor: 'Jeremy Owiti',
          text: 'Marked as departing by roster import',
        },
      ],
    });
    expect(tx.member.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: expect.any(String),
          clubId: 'club1',
          unitId: null,
          memberNumber: 'CS/004',
          fullName: 'Dan',
          status: 'ACTIVE',
          joinDate: new Date('2026-11-30T00:00:00.000Z'),
        },
      ],
    });
    expect(tx.memberEvent.createMany).toHaveBeenCalledWith({
      data: [
        {
          clubId: 'club1',
          memberId: expect.any(String),
          actor: 'Jeremy Owiti',
          text: 'Added by roster import',
        },
      ],
    });
    expect(tx.importReport.updateMany).toHaveBeenCalledWith({
      where: { id: 'rep1', clubId: 'club1', status: 'PENDING' },
      data: {
        status: 'COMMITTED',
        payload: {
          digest: 'd1',
          counts: {
            rows: 2,
            additions: 1,
            departures: 1,
            unchanged: 1,
            duplicates: 0,
            unmatched: 0,
          },
          outcome: 'committed',
          closedAt: '2026-11-30T10:00:00.000Z',
        },
      },
    });
    expect(tx.auditEntry.create).toHaveBeenCalledWith({
      data: {
        clubId: 'club1',
        actorUserId: 'acc1',
        action: 'import.committed',
        entityType: 'import_report',
        entityId: 'rep1',
      },
    });
  });

  it("applies the operator's decisions for duplicate and unmatched rows", async () => {
    const { tx, service } = setup();
    const rows = [
      row(2, 'CS/001', 'Amina', 'Year 1'),
      row(3, 'CS/005', 'Eve', 'Year 9'),
      row(4, 'CS/006', 'Fay'),
      row(5, 'cs/006', 'Fay again'),
    ];
    const register = REGISTER.filter((m) => m.id === 'm1');
    tx.member.findMany.mockResolvedValue(register);
    pending(tx, rows, register);

    const result = await service.commit(
      actor,
      commitDto({
        '3': { action: 'match_unit', unitId: 'u1' },
        '5': { action: 'exclude' },
      }),
      NOW,
    );

    expect(result).toEqual({ added: 2, departed: 0, excluded: 1 });
    expect(tx.member.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ memberNumber: 'CS/006', unitId: null }),
        expect.objectContaining({ memberNumber: 'CS/005', unitId: 'u1' }),
      ],
    });
    expect(tx.member.updateMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1); // nobody departs: no member lock
  });

  it('refuses a report that no longer matches the register, writing nothing', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.member.findMany.mockResolvedValue([
      ...REGISTER,
      { id: 'm9', memberNumber: 'CS/009', fullName: 'Late', status: 'ACTIVE' },
    ]);

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      {
        code: ErrorCode.IMPORT_REPORT_STALE,
      },
    );
    expect(tx.member.createMany).not.toHaveBeenCalled();
    expect(tx.member.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a report that is unknown, from another club, or already used', async () => {
    const unknown = setup();
    await expect(
      unknown.service.commit(actor, commitDto(), NOW),
    ).rejects.toMatchObject({ code: ErrorCode.IMPORT_REPORT_STALE });

    const used = setup();
    pending(used.tx, ROWS, REGISTER, { status: 'COMMITTED' });
    await expect(
      used.service.commit(actor, commitDto(), NOW),
    ).rejects.toMatchObject({ code: ErrorCode.IMPORT_REPORT_STALE });
  });

  it('refuses an expired report', async () => {
    const { tx, service } = setup();
    pending(tx, ROWS, REGISTER, { expiresAt: new Date(NOW.getTime() - 1) });

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      {
        code: ErrorCode.IMPORT_REPORT_STALE,
      },
    );
    expect(tx.member.createMany).not.toHaveBeenCalled();
  });

  it('refuses a club that does not use roster import', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.club.findUnique.mockResolvedValue({ membershipSource: 'APPROVED' });

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      {
        code: ErrorCode.MEMBERSHIP_SOURCE_MISMATCH,
      },
    );
  });

  it('refuses malformed decisions before touching the database', async () => {
    const { tx, service } = setup();

    await expect(
      service.commit(actor, commitDto({ abc: { action: 'exclude' } }), NOW),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses while a problem row has no decision, writing nothing', async () => {
    const { tx, service } = setup();
    const rows = [row(2, 'CS/001', 'Amina', 'Year 1'), row(3, '', 'No Number')];
    pending(tx, rows);

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      {
        code: ErrorCode.CONFLICT,
      },
    );
    expect(tx.member.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a commit that would leave the club with no active administrator', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([office('m2', 'administrator')]);

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      { code: ErrorCode.MEMBER_HOLDS_OFFICE },
    );
    expect(tx.member.updateMany).not.toHaveBeenCalled();
  });

  it('refuses when the only other administrator has no account and cannot sign in', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([
      office('m2', 'administrator'),
      office('m0', 'administrator', { hasAccount: false }),
    ]);

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      { code: ErrorCode.MEMBER_HOLDS_OFFICE },
    );
    expect(tx.member.updateMany).not.toHaveBeenCalled();
  });

  it('refuses when the only other administrator is not active', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([
      office('m2', 'administrator'),
      office('m0', 'administrator', { status: 'INACTIVE' }),
    ]);

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      { code: ErrorCode.MEMBER_HOLDS_OFFICE },
    );
    expect(tx.member.updateMany).not.toHaveBeenCalled();
  });

  it('lets an administrator depart when another administrator who can sign in remains', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([
      office('m2', 'administrator'),
      office('m0', 'administrator'),
    ]);

    await expect(service.commit(actor, commitDto(), NOW)).resolves.toEqual({
      added: 1,
      departed: 1,
      excluded: 0,
    });
  });

  it('lets an administrator with no account depart when one who can sign in remains', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([
      office('m2', 'administrator', { hasAccount: false }),
      office('m0', 'administrator'),
    ]);

    await expect(
      service.commit(actor, commitDto(), NOW),
    ).resolves.toMatchObject({ departed: 1 });
  });

  it('lets an officeholder below administrator level depart', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.appointment.findMany.mockResolvedValue([
      office('m2', 'officeholder'),
      office('m0', 'administrator'),
    ]);

    await expect(
      service.commit(actor, commitDto(), NOW),
    ).resolves.toMatchObject({ departed: 1 });
  });

  it('maps a unique violation while adding members to IMPORT_REPORT_STALE', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.member.createMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toMatchObject(
      {
        code: ErrorCode.IMPORT_REPORT_STALE,
      },
    );
  });

  it('rethrows errors it does not recognise', async () => {
    const { tx, service } = setup();
    pending(tx);
    tx.member.createMany.mockRejectedValueOnce(new Error('boom'));

    await expect(service.commit(actor, commitDto(), NOW)).rejects.toThrow(
      'boom',
    );
  });
});
