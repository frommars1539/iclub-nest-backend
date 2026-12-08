import {
  cancelledText,
  describeSlot,
  pickResponsiblePosition,
  planSchedule,
  rescheduledText,
  toNairobiParts,
} from './activities.rules';

describe('planSchedule', () => {
  it('converts Nairobi time to UTC (UTC+3)', () => {
    const result = planSchedule('2026-12-10', '09:00', '10:30');
    expect(result).toEqual({
      ok: true,
      startsAt: new Date('2026-12-10T06:00:00.000Z'),
      endsAt: new Date('2026-12-10T07:30:00.000Z'),
    });
  });

  it('puts a night-time start on the previous UTC day', () => {
    const result = planSchedule('2026-12-10', '01:00', '02:00');
    expect(result).toMatchObject({
      ok: true,
      startsAt: new Date('2026-12-09T22:00:00.000Z'),
    });
  });

  it('rejects an end that is not after the start', () => {
    expect(planSchedule('2026-12-10', '10:00', '10:00')).toEqual({
      ok: false,
      problem: 'END_NOT_AFTER_START',
    });
    expect(planSchedule('2026-12-10', '10:00', '09:00')).toEqual({
      ok: false,
      problem: 'END_NOT_AFTER_START',
    });
  });

  it('rejects a day that does not exist', () => {
    expect(planSchedule('2026-02-31', '09:00', '10:00')).toEqual({
      ok: false,
      problem: 'INVALID_DATE',
    });
  });
});

describe('toNairobiParts', () => {
  it('reads a stored instant back as Nairobi date and time', () => {
    expect(toNairobiParts(new Date('2026-12-10T06:00:00.000Z'))).toEqual({
      date: '2026-12-10',
      time: '09:00',
    });
  });

  it('rolls into the next Nairobi day after 21:00 UTC', () => {
    expect(toNairobiParts(new Date('2026-12-10T21:30:00.000Z'))).toEqual({
      date: '2026-12-11',
      time: '00:30',
    });
  });

  it('round-trips with planSchedule', () => {
    const plan = planSchedule('2026-12-10', '23:15', '23:45');
    if (!plan.ok) throw new Error('plan failed');
    expect(toNairobiParts(plan.startsAt)).toEqual({
      date: '2026-12-10',
      time: '23:15',
    });
  });
});

describe('pickResponsiblePosition', () => {
  const unitLeader = {
    positionId: 'p-soprano',
    accessLevel: 'officeholder',
    unitId: 'u1',
  };
  const secretary = {
    positionId: 'p-secretary',
    accessLevel: 'coordinator',
    unitId: null,
  };
  const admin = {
    positionId: 'p-admin',
    accessLevel: 'administrator',
    unitId: null,
  };

  it("prefers the caller's own unit office for a unit activity", () => {
    expect(pickResponsiblePosition([secretary, unitLeader], 'u1')).toBe(
      'p-soprano',
    );
  });

  it('uses a club-wide office for a club-wide activity', () => {
    expect(pickResponsiblePosition([unitLeader, secretary], null)).toBe(
      'p-secretary',
    );
  });

  it('falls back to a club-wide office for a unit the caller has no office in', () => {
    expect(pickResponsiblePosition([admin], 'u9')).toBe('p-admin');
  });

  it('returns null when no held office can manage activities', () => {
    expect(
      pickResponsiblePosition(
        [{ positionId: 'p-t', accessLevel: 'treasurer', unitId: null }],
        null,
      ),
    ).toBeNull();
    expect(pickResponsiblePosition([unitLeader], null)).toBeNull();
    expect(pickResponsiblePosition([], null)).toBeNull();
  });

  it('is stable when several offices tie', () => {
    const a = { ...secretary, positionId: 'a' };
    const b = { ...secretary, positionId: 'b' };
    expect(pickResponsiblePosition([b, a], null)).toBe('a');
  });
});

describe('history wording', () => {
  it('matches the frontend mock', () => {
    expect(cancelledText('Rain')).toBe('Cancelled. Reason: Rain');
    expect(describeSlot('2026-12-10', '09:00', '10:30')).toBe(
      '2026-12-10 09:00–10:30',
    );
    expect(rescheduledText('2026-12-10 09:00–10:30', 'Clash')).toBe(
      'Rescheduled from 2026-12-10 09:00–10:30. Reason: Clash',
    );
  });
});
