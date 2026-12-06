import {
  checkSetupTerm,
  planPositions,
  planUnits,
  setupGaps,
  toApiMembershipSource,
  toDbMembershipSource,
  type ExistingPosition,
  type SubmittedPosition,
} from './club-setup.rules';

describe('checkSetupTerm', () => {
  const now = new Date('2026-11-28T10:00:00Z'); // 28 November in Nairobi

  const term = (startDate: string, endDate: string) => ({
    name: 'Term',
    startDate,
    endDate,
  });

  it('accepts a term that contains today', () => {
    expect(checkSetupTerm(term('2026-09-01', '2027-06-30'), now)).toBeNull();
  });

  it('accepts a term that starts today or ends today', () => {
    expect(checkSetupTerm(term('2026-11-28', '2027-11-27'), now)).toBeNull();
    expect(checkSetupTerm(term('2026-01-01', '2026-11-28'), now)).toBeNull();
  });

  it('refuses a term that starts after today', () => {
    expect(checkSetupTerm(term('2026-11-29', '2027-11-28'), now)).toBe(
      'EXCLUDES_TODAY',
    );
  });

  it('refuses a term that ended before today', () => {
    expect(checkSetupTerm(term('2025-11-01', '2026-11-27'), now)).toBe(
      'EXCLUDES_TODAY',
    );
  });

  it('refuses an end date before the start date', () => {
    expect(checkSetupTerm(term('2027-01-10', '2027-01-09'), now)).toBe(
      'END_NOT_AFTER_START',
    );
  });

  it('refuses an end date equal to the start date, like the wizard does', () => {
    expect(checkSetupTerm(term('2026-11-28', '2026-11-28'), now)).toBe(
      'END_NOT_AFTER_START',
    );
  });

  it('uses the Nairobi date, not the UTC date, late in the evening', () => {
    // 22:00 UTC on 28 Nov is 01:00 on 29 Nov in Nairobi (UTC+3).
    const late = new Date('2026-11-28T22:00:00Z');
    expect(checkSetupTerm(term('2026-11-29', '2027-11-28'), late)).toBeNull();
    expect(checkSetupTerm(term('2026-01-01', '2026-11-28'), late)).toBe(
      'EXCLUDES_TODAY',
    );
  });
});

describe('membership source mapping', () => {
  it('maps the frontend values to the database values', () => {
    expect(toDbMembershipSource('import_roster')).toBe('DERIVED');
    expect(toDbMembershipSource('officer_added')).toBe('APPROVED');
  });

  it('maps back, and treats OPEN and null as unset', () => {
    expect(toApiMembershipSource('DERIVED')).toBe('import_roster');
    expect(toApiMembershipSource('APPROVED')).toBe('officer_added');
    expect(toApiMembershipSource('OPEN')).toBeUndefined();
    expect(toApiMembershipSource(null)).toBeUndefined();
  });
});

describe('planUnits', () => {
  const existing = [
    { id: 'u1', name: 'Year 1' },
    { id: 'u2', name: 'Year 2' },
  ];

  it('changes nothing when the same list is submitted', () => {
    const result = planUnits(existing, existing);
    expect(result).toEqual({
      ok: true,
      plan: { create: [], rename: [], deactivate: [] },
    });
  });

  it('recognises a unit by name when the wizard sends a fresh id', () => {
    const result = planUnits(
      [
        { id: 'fresh-1', name: 'year 1' },
        { id: 'fresh-2', name: 'Year 2' },
      ],
      existing,
    );
    expect(result).toEqual({
      ok: true,
      plan: {
        create: [],
        rename: [{ id: 'u1', name: 'year 1' }],
        deactivate: [],
      },
    });
  });

  it('creates new units, ignoring the id the client chose', () => {
    const result = planUnits(
      [...existing, { id: 'client-temp-id', name: 'Year 3' }],
      existing,
    );
    expect(result).toMatchObject({
      ok: true,
      plan: { create: [{ name: 'Year 3' }] },
    });
  });

  it('treats an id from another club exactly like an unknown id', () => {
    const result = planUnits(
      [{ id: 'other-clubs-unit', name: 'Year 9' }],
      existing,
    );
    expect(result).toEqual({
      ok: true,
      plan: {
        create: [{ name: 'Year 9' }],
        rename: [],
        deactivate: ['u1', 'u2'],
      },
    });
  });

  it('renames a unit whose name changed (known id) and trims names', () => {
    const result = planUnits(
      [
        { id: 'u1', name: '  Freshers ' },
        { id: 'u2', name: 'Year 2' },
      ],
      existing,
    );
    expect(result).toMatchObject({
      ok: true,
      plan: { rename: [{ id: 'u1', name: 'Freshers' }], deactivate: [] },
    });
  });

  it('deactivates active units left out, never deleting them', () => {
    const result = planUnits([{ id: 'u1', name: 'Year 1' }], existing);
    expect(result).toMatchObject({ ok: true, plan: { deactivate: ['u2'] } });
  });

  it('deactivates everything when an empty list is submitted', () => {
    const result = planUnits([], existing);
    expect(result).toMatchObject({
      ok: true,
      plan: { deactivate: ['u1', 'u2'] },
    });
  });

  it('refuses to deactivate a unit that an active position still uses', () => {
    const result = planUnits([{ id: 'u1', name: 'Year 1' }], existing, ['u2']);
    expect(result).toEqual({
      ok: false,
      problem: 'UNIT_IN_USE',
      name: 'Year 2',
    });
  });

  it('lets a unit that positions use stay', () => {
    const result = planUnits(existing, existing, ['u1', 'u2']);
    expect(result).toMatchObject({ ok: true, plan: { deactivate: [] } });
  });

  it('refuses a blank name', () => {
    expect(planUnits([{ id: 'x', name: '   ' }], existing)).toMatchObject({
      ok: false,
      problem: 'UNIT_NAME_BLANK',
    });
  });

  it('refuses duplicate names ignoring case and spacing', () => {
    const result = planUnits(
      [
        { id: 'a', name: 'Year  3' },
        { id: 'b', name: 'year 3' },
      ],
      existing,
    );
    expect(result).toMatchObject({ ok: false, problem: 'UNIT_NAME_DUPLICATE' });
  });

  it('refuses the same existing unit submitted twice', () => {
    const result = planUnits(
      [
        { id: 'u1', name: 'Year 1' },
        { id: 'u1', name: 'Year One' },
      ],
      existing,
    );
    expect(result).toMatchObject({ ok: false, problem: 'UNIT_ID_DUPLICATE' });
  });
});
