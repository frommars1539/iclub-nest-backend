import { jest } from '@jest/globals';
import { ErrorCode } from '../../common/errors/error-codes';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AccessService } from '../access/access.service';
import type { UnitScope } from '../access/unit-scope.rules';
import { AttendanceService } from './attendance.service';

const actor = {
  accountId: 'acc1',
  memberId: 'm0',
  clubId: 'c1',
  name: 'Unit Leader Check',
  isAdministrator: false,
};
const admin = { ...actor, isAdministrator: true };

const CLUB_WIDE: UnitScope = { clubWide: true };
const UNIT_ONLY: UnitScope = { clubWide: false, unitIds: ['u1'] };
const NO_SCOPE: UnitScope = { clubWide: false, unitIds: [] };

// The activity runs 09:00 to 10:30 Nairobi time on 10 Dec 2026.
const STARTS = new Date('2026-12-10T06:00:00.000Z');
const ENDS = new Date('2026-12-10T07:30:00.000Z');
const BEFORE_WINDOW = new Date('2026-12-10T05:00:00.000Z');
const RUNNING = new Date('2026-12-10T06:30:00.000Z');
const AFTER_END = new Date('2026-12-10T09:00:00.000Z');
const AFTER_EXPIRY = new Date('2027-01-10T09:00:00.000Z');

type ActivityOverrides = {
  unitId?: string | null;
  status?: 'SCHEDULED' | 'CANCELLED';
  attendanceClosedAt?: Date | null;
};

const activityRow = (over: ActivityOverrides = {}) => ({
  id: 'a1',
  name: 'Rehearsal',
  startsAt: STARTS,
  endsAt: ENDS,
  location: 'Hall A',
  unitId: null as string | null,
  status: 'SCHEDULED' as 'SCHEDULED' | 'CANCELLED',
  cancelReason: null as string | null,
  attendanceClosedAt: null as Date | null,
  events: [] as { id: string; at: Date; actor: string; text: string }[],
  ...over,
});

const markRow = (status: 'PRESENT' | 'ABSENT' | 'EXCUSED' = 'PRESENT') => ({
  id: 'k1',
  memberId: 'm1',
  status,
  markedAt: new Date('2026-12-10T06:10:00.000Z'),
  marker: { fullName: 'Original Marker' },
});

const memberRow = (over: { status?: string; unitId?: string | null } = {}) => ({
  id: 'm1',
  status: 'ACTIVE',
  unitId: 'u1' as string | null,
  ...over,
});

const markDto = {
  activityId: 'a1',
  memberId: 'm1',
  status: 'present' as 'present' | 'absent' | 'excused',
  reason: undefined as string | null | undefined,
};

type Fn = (args?: unknown) => Promise<unknown>;

function build(
  scopes: { record: UnitScope; edit?: UnitScope },
  opts: {
    activity?: ReturnType<typeof activityRow> | null;
    member?: ReturnType<typeof memberRow> | null;
    existing?: ReturnType<typeof markRow> | null;
    registerMembers?: unknown[];
    registerMarks?: unknown[];
    term?: { startDate: Date; endDate: Date } | null;
    termActivities?: unknown[];
    termMembers?: unknown[];
    termMarks?: unknown[];
  } = {},
) {
  const activity = opts.activity === undefined ? activityRow() : opts.activity;
  const existing = opts.existing === undefined ? null : opts.existing;

  const queryRaw = jest.fn<Fn>().mockResolvedValue([]);
  const txActivityFindFirst = jest.fn<Fn>().mockResolvedValue(activity);
  const txMemberFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.member === undefined ? memberRow() : opts.member);
  const markFindUnique = jest.fn<Fn>().mockResolvedValue(existing);
  const markCreate = jest.fn<Fn>().mockResolvedValue(markRow('PRESENT'));
  const markUpdate = jest
    .fn<Fn>()
    .mockImplementation((args) =>
      Promise.resolve(
        markRow(
          (args as { data: { status: 'PRESENT' | 'ABSENT' | 'EXCUSED' } }).data
            .status,
        ),
      ),
    );
  const amendmentCreate = jest.fn<Fn>().mockResolvedValue({});
  const auditCreate = jest.fn<Fn>().mockResolvedValue({});

  const tx = {
    $queryRaw: queryRaw,
    activity: { findFirst: txActivityFindFirst },
    member: { findFirst: txMemberFindFirst },
    attendanceMark: {
      findUnique: markFindUnique,
      create: markCreate,
      update: markUpdate,
    },
    attendanceAmendment: { create: amendmentCreate },
    auditEntry: { create: auditCreate },
  };
  const transaction = jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );

  const activityFindFirst = jest.fn<Fn>().mockResolvedValue(activity);
  const activityFindMany = jest
    .fn<Fn>()
    .mockResolvedValue(opts.termActivities ?? []);
  const memberFindMany = jest
    .fn<Fn>()
    .mockResolvedValueOnce(opts.registerMembers ?? opts.termMembers ?? []);
  const markFindMany = jest
    .fn<Fn>()
    .mockResolvedValue(opts.registerMarks ?? opts.termMarks ?? []);
  const termFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.term === undefined ? null : opts.term);

  const prisma = {
    $transaction: transaction,
    activity: { findFirst: activityFindFirst, findMany: activityFindMany },
    member: { findMany: memberFindMany },
    attendanceMark: { findMany: markFindMany },
    term: { findFirst: termFindFirst },
  };

  const unitScopeFor = jest
    .fn<
      (memberId: string, permission: string, now: Date) => Promise<UnitScope>
    >()
    .mockImplementation((_memberId, permission) =>
      Promise.resolve(
        permission === 'activities.manage'
          ? (scopes.edit ?? scopes.record)
          : scopes.record,
      ),
    );

  const service = new AttendanceService(
    prisma as unknown as PrismaService,
    { unitScopeFor } as unknown as AccessService,
  );

  return {
    service,
    transaction,
    unitScopeFor,
    queryRaw,
    txActivityFindFirst,
    markCreate,
    markUpdate,
    amendmentCreate,
    auditCreate,
    activityFindFirst,
    activityFindMany,
    memberFindMany,
    markFindMany,
    termFindFirst,
  };
}

describe('AttendanceService.mark: normal marking', () => {
  it('creates a first mark, recording the caller as the marker, and writes no audit entry', async () => {
    const t = build({ record: UNIT_ONLY });
    const result = await t.service.mark(actor, markDto, RUNNING);

    expect(t.unitScopeFor).toHaveBeenCalledWith(
      'm0',
      'attendance.record',
      RUNNING,
    );
    expect(t.markCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          clubId: 'c1',
          activityId: 'a1',
          memberId: 'm1',
          status: 'PRESENT',
          markedBy: 'm0',
          markedAt: RUNNING,
        },
      }),
    );
    expect(t.auditCreate).not.toHaveBeenCalled();
    expect(result.status).toBe('present');
  });

  it('locks the activity row before reading it', async () => {
    const t = build({ record: UNIT_ONLY });
    await t.service.mark(actor, markDto, RUNNING);
    expect(t.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      t.txActivityFindFirst.mock.invocationCallOrder[0],
    );
  });

  it('overwrites a different status while the activity is running, with no amendment', async () => {
    const t = build({ record: UNIT_ONLY }, { existing: markRow('ABSENT') });
    await t.service.mark(actor, markDto, RUNNING);

    expect(t.markUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'k1' },
        data: { status: 'PRESENT', markedBy: 'm0', markedAt: RUNNING },
      }),
    );
    expect(t.amendmentCreate).not.toHaveBeenCalled();
    expect(t.auditCreate).not.toHaveBeenCalled();
  });

  it('writes nothing when the status is the same and returns the existing mark', async () => {
    const t = build({ record: UNIT_ONLY }, { existing: markRow('PRESENT') });
    const result = await t.service.mark(actor, markDto, RUNNING);

    expect(t.markCreate).not.toHaveBeenCalled();
    expect(t.markUpdate).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'present',
      by: 'Original Marker',
      at: '2026-12-10T06:10:00.000Z',
    });
  });

  it('accepts a late first mark after the end without a reason', async () => {
    const t = build({ record: UNIT_ONLY });
    await t.service.mark(actor, markDto, AFTER_END);
    expect(t.markCreate).toHaveBeenCalled();
    expect(t.amendmentCreate).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.mark: refusals from the rules', () => {
  it('refuses before the window opens', async () => {
    const t = build({ record: UNIT_ONLY });
    await expect(
      t.service.mark(actor, markDto, BEFORE_WINDOW),
    ).rejects.toMatchObject({ code: ErrorCode.MARKING_NOT_OPEN });
    expect(t.markCreate).not.toHaveBeenCalled();
  });

  it('refuses a cancelled activity', async () => {
    const t = build(
      { record: UNIT_ONLY },
      { activity: activityRow({ status: 'CANCELLED' }) },
    );
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.ACTIVITY_CANCELLED },
    );
  });

  it('refuses an ordinary officer on a manually closed register', async () => {
    const t = build(
      { record: UNIT_ONLY },
      {
        activity: activityRow({
          attendanceClosedAt: new Date('2026-12-10T08:00:00.000Z'),
        }),
        existing: markRow('PRESENT'),
      },
    );
    await expect(
      t.service.mark(actor, { ...markDto, status: 'absent' }, AFTER_END),
    ).rejects.toMatchObject({ code: ErrorCode.REGISTER_CLOSED });
    expect(t.markUpdate).not.toHaveBeenCalled();
  });

  it('refuses an ordinary officer on an expired register', async () => {
    const t = build({ record: UNIT_ONLY }, { existing: markRow('PRESENT') });
    await expect(
      t.service.mark(actor, { ...markDto, status: 'absent' }, AFTER_EXPIRY),
    ).rejects.toMatchObject({ code: ErrorCode.REGISTER_CLOSED });
  });
});

describe('AttendanceService.mark: amendments', () => {
  it('needs a reason to change a mark after the end', async () => {
    const t = build({ record: UNIT_ONLY }, { existing: markRow('PRESENT') });
    await expect(
      t.service.mark(actor, { ...markDto, status: 'absent' }, AFTER_END),
    ).rejects.toMatchObject({ code: ErrorCode.REASON_REQUIRED });
    expect(t.amendmentCreate).not.toHaveBeenCalled();
    expect(t.markUpdate).not.toHaveBeenCalled();
  });

  it('records an amendment and an audit entry, then updates only the status', async () => {
    const t = build({ record: UNIT_ONLY }, { existing: markRow('PRESENT') });
    const result = await t.service.mark(
      actor,
      { ...markDto, status: 'absent', reason: 'Left early' },
      AFTER_END,
    );

    expect(t.amendmentCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        markId: 'k1',
        previousStatus: 'PRESENT',
        newStatus: 'ABSENT',
        amendedBy: 'm0',
        reason: 'Left early',
        at: AFTER_END,
      },
    });
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        actorUserId: 'acc1',
        action: 'attendance.amended',
        entityType: 'attendance_mark',
        entityId: 'k1',
      },
    });
    expect(t.markUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'ABSENT' } }),
    );
    expect(t.amendmentCreate.mock.invocationCallOrder[0]).toBeLessThan(
      t.markUpdate.mock.invocationCallOrder[0],
    );
    expect(result.status).toBe('absent');
  });

  it('lets an administrator amend an existing mark on a closed register, but not add a new one', async () => {
    const closed = activityRow({
      attendanceClosedAt: new Date('2026-12-10T08:00:00.000Z'),
    });

    const amend = build(
      { record: CLUB_WIDE },
      { activity: closed, existing: markRow('PRESENT') },
    );
    await amend.service.mark(
      admin,
      { ...markDto, status: 'absent', reason: 'Register error' },
      AFTER_END,
    );
    expect(amend.amendmentCreate).toHaveBeenCalled();

    const add = build({ record: CLUB_WIDE }, { activity: closed });
    await expect(
      add.service.mark(admin, { ...markDto, reason: 'Forgot' }, AFTER_END),
    ).rejects.toMatchObject({ code: ErrorCode.REGISTER_CLOSED });
    expect(add.markCreate).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.mark: who and what may be marked', () => {
  it('returns NOT_FOUND for a missing or foreign activity', async () => {
    const t = build({ record: UNIT_ONLY }, { activity: null });
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.NOT_FOUND },
    );
  });

  it('returns NOT_FOUND for a missing or foreign member', async () => {
    const t = build({ record: UNIT_ONLY }, { member: null });
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.NOT_FOUND },
    );
  });

  it('refuses a member who is not active', async () => {
    const t = build(
      { record: UNIT_ONLY },
      { member: memberRow({ status: 'DEPARTED' }) },
    );
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.MEMBER_NOT_ACTIVE },
    );
  });

  it("refuses a member outside the activity's unit before looking at scope", async () => {
    const t = build(
      { record: UNIT_ONLY },
      {
        activity: activityRow({ unitId: 'u1' }),
        member: memberRow({ unitId: 'u2' }),
      },
    );
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.CONFLICT },
    );
  });

  it('refuses a unit leader marking a member of another unit on a club-wide activity', async () => {
    const t = build(
      { record: UNIT_ONLY },
      { member: memberRow({ unitId: 'u2' }) },
    );
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.FORBIDDEN },
    );
    expect(t.markCreate).not.toHaveBeenCalled();
  });

  it('refuses a unit leader marking a member with no unit', async () => {
    const t = build(
      { record: UNIT_ONLY },
      { member: memberRow({ unitId: null }) },
    );
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.FORBIDDEN },
    );
  });

  it('lets a club-wide office mark a member with no unit', async () => {
    const t = build(
      { record: CLUB_WIDE },
      { member: memberRow({ unitId: null }) },
    );
    await t.service.mark(admin, markDto, RUNNING);
    expect(t.markCreate).toHaveBeenCalled();
  });

  it('refuses everyone when the caller has no qualifying office', async () => {
    const t = build({ record: NO_SCOPE });
    await expect(t.service.mark(actor, markDto, RUNNING)).rejects.toMatchObject(
      { code: ErrorCode.FORBIDDEN },
    );
  });
});

describe('AttendanceService.register', () => {
  const people = [
    { id: 'm1', memberNumber: 'S-1', fullName: 'Amina', unitId: 'u1' },
    { id: 'm2', memberNumber: null, fullName: 'Brian', unitId: 'u2' },
  ];

  it('lists active members and flags which ones the caller may mark', async () => {
    const t = build(
      { record: UNIT_ONLY, edit: UNIT_ONLY },
      {
        registerMembers: people,
        registerMarks: [
          {
            ...markRow('PRESENT'),
            amendments: [
              {
                previousStatus: 'ABSENT',
                newStatus: 'PRESENT',
                at: new Date('2026-12-11T08:00:00.000Z'),
                reason: 'Register error',
                amender: { fullName: 'Lead Check' },
              },
            ],
          },
        ],
      },
    );
    const result = await t.service.register(actor, 'a1', AFTER_END);

    expect(t.memberFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clubId: 'c1', status: 'ACTIVE' } }),
    );
    expect(result.rows.map((r) => [r.memberId, r.canMark])).toEqual([
      ['m1', true],
      ['m2', false],
    ]);
    expect(result.rows[0].mark).toEqual({
      status: 'present',
      by: 'Original Marker',
      at: '2026-12-10T06:10:00.000Z',
    });
    expect(result.rows[0].amendments).toHaveLength(1);
    expect(result.rows[0].amendments[0].by).toBe('Lead Check');
    expect(result.rows[1].mark).toBeNull();
    expect(result.rows[1].memberNumber).toBe('');
  });

  it('restricts the rows to the unit of a unit activity', async () => {
    const t = build(
      { record: CLUB_WIDE },
      { activity: activityRow({ unitId: 'u1' }), registerMembers: [] },
    );
    await t.service.register(admin, 'a1', RUNNING);
    expect(t.memberFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clubId: 'c1', status: 'ACTIVE', unitId: 'u1' },
      }),
    );
  });

  it('reports whether marking is open, the activity has ended and the register is closed', async () => {
    const before = await build({ record: CLUB_WIDE }).service.register(
      admin,
      'a1',
      BEFORE_WINDOW,
    );
    expect([before.markingOpen, before.ended, before.closed]).toEqual([
      false,
      false,
      false,
    ]);

    const running = await build({ record: CLUB_WIDE }).service.register(
      admin,
      'a1',
      RUNNING,
    );
    expect([running.markingOpen, running.ended, running.closed]).toEqual([
      true,
      false,
      false,
    ]);

    const closed = await build(
      { record: CLUB_WIDE },
      {
        activity: activityRow({
          attendanceClosedAt: new Date('2026-12-10T08:00:00.000Z'),
        }),
      },
    ).service.register(admin, 'a1', AFTER_END);
    expect([closed.markingOpen, closed.ended, closed.closed]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('returns NOT_FOUND for a missing or foreign activity', async () => {
    const t = build({ record: CLUB_WIDE }, { activity: null });
    await expect(
      t.service.register(admin, 'a1', RUNNING),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });
});

describe('AttendanceService.participation', () => {
  // The term 1 Dec 2026 to 30 Nov 2027 (UTC midnights of Nairobi days).
  const term = {
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date('2027-11-30T00:00:00.000Z'),
  };
  const now = new Date('2026-12-10T12:00:00.000Z');

  const started = new Date('2026-12-05T06:00:00.000Z');
  const termActivities = [
    { id: 'a1', unitId: null, startsAt: started, status: 'SCHEDULED' },
    { id: 'a2', unitId: 'u1', startsAt: started, status: 'SCHEDULED' },
    { id: 'a3', unitId: null, startsAt: started, status: 'CANCELLED' },
    {
      id: 'a4',
      unitId: null,
      startsAt: new Date('2026-12-20T06:00:00.000Z'),
      status: 'SCHEDULED',
    },
  ];
  const termMembers = [
    { id: 'm1', memberNumber: 'S-1', fullName: 'Amina', unitId: 'u1' },
    { id: 'm2', memberNumber: null, fullName: 'Brian', unitId: 'u2' },
  ];

  it('returns an empty list when no term is running', async () => {
    const t = build({ record: CLUB_WIDE }, { term: null });
    await expect(t.service.participation(admin, now)).resolves.toEqual([]);
    expect(t.activityFindMany).not.toHaveBeenCalled();
  });

  it('looks at activities from the Nairobi midnight starting the term to the one after it ends', async () => {
    const t = build({ record: CLUB_WIDE }, { term });
    await t.service.participation(admin, now);
    expect(t.activityFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clubId: 'c1',
          startsAt: {
            gte: new Date('2026-11-30T21:00:00.000Z'),
            lt: new Date('2027-11-30T21:00:00.000Z'),
          },
        },
      }),
    );
  });

  it('counts only started, uncancelled activities that apply to each member', async () => {
    const t = build(
      { record: CLUB_WIDE },
      {
        term,
        termActivities,
        termMembers,
        termMarks: [
          { activityId: 'a1', memberId: 'm1', status: 'PRESENT' },
          { activityId: 'a2', memberId: 'm1', status: 'ABSENT' },
        ],
      },
    );
    const rows = await t.service.participation(admin, now);

    expect(rows).toEqual([
      {
        memberId: 'm1',
        memberNumber: 'S-1',
        fullName: 'Amina',
        inScope: 2,
        present: 1,
        excused: 0,
        absent: 1,
        unmarked: 0,
        rate: 50,
      },
      {
        memberId: 'm2',
        memberNumber: '',
        fullName: 'Brian',
        inScope: 1,
        present: 0,
        excused: 0,
        absent: 0,
        unmarked: 1,
        rate: null,
      },
    ]);
  });

  it('loads all marks in one query, only for the activities that count', async () => {
    const t = build(
      { record: CLUB_WIDE },
      { term, termActivities, termMembers },
    );
    await t.service.participation(admin, now);
    expect(t.markFindMany).toHaveBeenCalledTimes(1);
    expect(t.markFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clubId: 'c1', activityId: { in: ['a1', 'a2'] } },
      }),
    );
  });

  it('skips the marks query when no activity counts', async () => {
    const t = build({ record: CLUB_WIDE }, { term, termMembers });
    const rows = await t.service.participation(admin, now);
    expect(t.markFindMany).not.toHaveBeenCalled();
    expect(rows.every((r) => r.inScope === 0 && r.rate === null)).toBe(true);
  });
});
