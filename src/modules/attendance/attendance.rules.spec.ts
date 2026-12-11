import {
  attendanceRate,
  countsTowardParticipation,
  decideMark,
  isAmendment,
  isMarkingOpen,
  registerClosure,
  summariseParticipation,
  type MarkInput,
  type MarkStatus,
} from './attendance.rules';

const activity = {
  startsAt: new Date('2026-12-01T10:00:00Z'),
  endsAt: new Date('2026-12-01T11:00:00Z'),
  status: 'SCHEDULED' as const,
};

describe('isMarkingOpen', () => {
  it('is closed 21 minutes before start', () => {
    expect(isMarkingOpen(activity, new Date('2026-12-01T09:39:00Z'))).toBe(
      false,
    );
  });
  it('is open exactly 20 minutes before start', () => {
    expect(isMarkingOpen(activity, new Date('2026-12-01T09:40:00Z'))).toBe(
      true,
    );
  });
  it('is open after the activity ends', () => {
    expect(isMarkingOpen(activity, new Date('2026-12-01T12:00:00Z'))).toBe(
      true,
    );
  });
  it('is never open for a cancelled activity', () => {
    expect(
      isMarkingOpen(
        { ...activity, status: 'CANCELLED' },
        new Date('2026-12-01T10:30:00Z'),
      ),
    ).toBe(false);
  });
});

describe('isAmendment', () => {
  it('is false while the activity is running', () => {
    expect(isAmendment(activity, new Date('2026-12-01T10:30:00Z'))).toBe(false);
  });
  it('is true after it ends', () => {
    expect(isAmendment(activity, new Date('2026-12-01T11:01:00Z'))).toBe(true);
  });
});

describe('registerClosure', () => {
  const open = { ...activity, attendanceClosedAt: null };
  const manual = {
    ...activity,
    attendanceClosedAt: new Date('2026-12-02T08:00:00Z'),
  };

  it('is open by default', () => {
    expect(registerClosure(open, new Date('2026-12-01T12:00:00Z'))).toBeNull();
  });
  it('is MANUAL once a club-wide office closed it', () => {
    expect(registerClosure(manual, new Date('2026-12-03T08:00:00Z'))).toBe(
      'MANUAL',
    );
  });
  it('is open one second before 30 days after the end', () => {
    expect(registerClosure(open, new Date('2026-12-31T10:59:59Z'))).toBeNull();
  });
  it('is EXPIRED exactly 30 days after the end', () => {
    expect(registerClosure(open, new Date('2026-12-31T11:00:00Z'))).toBe(
      'EXPIRED',
    );
  });
  it('reports EXPIRED rather than MANUAL when both apply', () => {
    expect(registerClosure(manual, new Date('2027-01-15T00:00:00Z'))).toBe(
      'EXPIRED',
    );
  });
});

describe('decideMark', () => {
  const base: MarkInput = {
    activity: { ...activity, attendanceClosedAt: null },
    existingStatus: null,
    newStatus: 'PRESENT',
    reason: null,
    isAdministrator: false,
    now: new Date('2026-12-01T10:30:00Z'),
  };
  const at = (iso: string, over: Partial<MarkInput> = {}): MarkInput => ({
    ...base,
    ...over,
    now: new Date(iso),
  });
  const closedManually = {
    ...activity,
    attendanceClosedAt: new Date('2026-12-02T08:00:00Z'),
  };

  it('refuses a cancelled activity first', () => {
    expect(
      decideMark({
        ...base,
        activity: {
          ...base.activity,
          status: 'CANCELLED',
          attendanceClosedAt: new Date('2026-12-02T08:00:00Z'),
        },
      }),
    ).toEqual({ kind: 'REFUSE', problem: 'CANCELLED' });
  });

  it('refuses before the window opens and accepts at the opening instant', () => {
    expect(decideMark(at('2026-12-01T09:39:00Z'))).toEqual({
      kind: 'REFUSE',
      problem: 'NOT_OPEN',
    });
    expect(decideMark(at('2026-12-01T09:40:00Z'))).toEqual({ kind: 'CREATE' });
  });

  it('creates a first mark, including a late one after the end', () => {
    expect(decideMark(base)).toEqual({ kind: 'CREATE' });
    expect(decideMark(at('2026-12-01T12:00:00Z'))).toEqual({ kind: 'CREATE' });
  });

  it('writes nothing when the status is the same', () => {
    expect(decideMark({ ...base, existingStatus: 'PRESENT' })).toEqual({
      kind: 'UNCHANGED',
    });
    expect(
      decideMark(at('2026-12-01T12:00:00Z', { existingStatus: 'PRESENT' })),
    ).toEqual({ kind: 'UNCHANGED' });
  });

  it('overwrites a different status while the activity is running, with no reason needed', () => {
    expect(decideMark({ ...base, existingStatus: 'ABSENT' })).toEqual({
      kind: 'OVERWRITE',
    });
  });

  it('needs a reason to change a mark after the end', () => {
    const late = at('2026-12-01T12:00:00Z', { existingStatus: 'ABSENT' });
    expect(decideMark(late)).toEqual({
      kind: 'REFUSE',
      problem: 'REASON_REQUIRED',
    });
    expect(decideMark({ ...late, reason: '   ' })).toEqual({
      kind: 'REFUSE',
      problem: 'REASON_REQUIRED',
    });
  });

  it('turns a change after the end into an amendment, with the reason trimmed', () => {
    expect(
      decideMark(
        at('2026-12-01T12:00:00Z', {
          existingStatus: 'ABSENT',
          reason: '  Arrived late  ',
        }),
      ),
    ).toEqual({ kind: 'AMEND', reason: 'Arrived late' });
  });

  it('refuses an ordinary officer on a manually closed register, even for the same status', () => {
    const closed = at('2026-12-03T08:00:00Z', {
      activity: closedManually,
      existingStatus: 'PRESENT',
    });
    expect(decideMark(closed)).toEqual({ kind: 'REFUSE', problem: 'CLOSED' });
    expect(decideMark({ ...closed, newStatus: 'ABSENT' })).toEqual({
      kind: 'REFUSE',
      problem: 'CLOSED',
    });
    expect(decideMark({ ...closed, existingStatus: null })).toEqual({
      kind: 'REFUSE',
      problem: 'CLOSED',
    });
  });

  it('refuses an ordinary officer on an expired register', () => {
    expect(
      decideMark(at('2026-12-31T11:00:00Z', { existingStatus: 'PRESENT' })),
    ).toEqual({ kind: 'REFUSE', problem: 'CLOSED' });
  });

  it('lets an administrator amend an existing mark on a closed register, with a reason', () => {
    const closed = at('2026-12-03T08:00:00Z', {
      activity: closedManually,
      existingStatus: 'PRESENT',
      newStatus: 'ABSENT',
      isAdministrator: true,
    });
    expect(decideMark(closed)).toEqual({
      kind: 'REFUSE',
      problem: 'REASON_REQUIRED',
    });
    expect(decideMark({ ...closed, reason: 'Register error' })).toEqual({
      kind: 'AMEND',
      reason: 'Register error',
    });
    expect(
      decideMark({ ...closed, newStatus: 'PRESENT', reason: null }),
    ).toEqual({ kind: 'UNCHANGED' });
  });

  it('does not let even an administrator add a brand-new mark to a closed register', () => {
    expect(
      decideMark(
        at('2026-12-03T08:00:00Z', {
          activity: closedManually,
          isAdministrator: true,
          reason: 'Forgot',
        }),
      ),
    ).toEqual({ kind: 'REFUSE', problem: 'CLOSED' });
  });

  it('lets an administrator amend an expired register too', () => {
    expect(
      decideMark(
        at('2026-12-31T11:00:00Z', {
          existingStatus: 'ABSENT',
          isAdministrator: true,
          reason: 'Late correction',
        }),
      ),
    ).toEqual({ kind: 'AMEND', reason: 'Late correction' });
  });
});

describe('attendanceRate', () => {
  it.each([
    [1, 1, 50],
    [1, 2, 33],
    [2, 1, 67],
    [3, 0, 100],
    [0, 3, 0],
  ])('present %i, absent %i gives %i%%', (present, absent, expected) => {
    expect(attendanceRate(present, absent)).toBe(expected);
  });

  it('is null when there is nothing to divide', () => {
    expect(attendanceRate(0, 0)).toBeNull();
  });
});

describe('countsTowardParticipation', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  it('counts a scheduled activity that has started', () => {
    expect(
      countsTowardParticipation(
        { startsAt: new Date('2026-12-10T12:00:00Z'), status: 'SCHEDULED' },
        now,
      ),
    ).toBe(true);
  });
  it('skips an activity that has not started yet', () => {
    expect(
      countsTowardParticipation(
        { startsAt: new Date('2026-12-10T12:01:00Z'), status: 'SCHEDULED' },
        now,
      ),
    ).toBe(false);
  });
  it('skips a cancelled activity', () => {
    expect(
      countsTowardParticipation(
        { startsAt: new Date('2026-12-01T10:00:00Z'), status: 'CANCELLED' },
        now,
      ),
    ).toBe(false);
  });
});

describe('summariseParticipation', () => {
  // A and B are club-wide, C is Sopranos only, D is Basses only.
  const activities = [
    { id: 'A', unitId: null },
    { id: 'B', unitId: null },
    { id: 'C', unitId: 'sop' },
    { id: 'D', unitId: 'bas' },
  ];
  const marks = (entries: Record<string, MarkStatus>) => (id: string) =>
    entries[id];

  it("counts only the member's own unit and club-wide activities, with unmarked separate", () => {
    expect(
      summariseParticipation(
        'sop',
        activities,
        marks({ A: 'PRESENT', B: 'ABSENT' }),
      ),
    ).toEqual({
      inScope: 3,
      present: 1,
      absent: 1,
      excused: 0,
      unmarked: 1,
      rate: 50,
    });
  });

  it('leaves excused out of the rate', () => {
    expect(
      summariseParticipation(
        'bas',
        activities,
        marks({ A: 'EXCUSED', B: 'PRESENT', D: 'PRESENT' }),
      ),
    ).toEqual({
      inScope: 3,
      present: 2,
      absent: 0,
      excused: 1,
      unmarked: 0,
      rate: 100,
    });
  });

  it('sees only club-wide activities for a member with no unit', () => {
    expect(summariseParticipation(null, activities, marks({}))).toEqual({
      inScope: 2,
      present: 0,
      absent: 0,
      excused: 0,
      unmarked: 2,
      rate: null,
    });
  });

  it('gives a null rate when everything is unmarked or excused', () => {
    expect(
      summariseParticipation('sop', activities, marks({ A: 'EXCUSED' })).rate,
    ).toBeNull();
  });
});
