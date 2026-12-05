import {
  API_BASES,
  DEFAULT_BASIS,
  appointProblem,
  appointedText,
  leadershipStatus,
  leavesNoAdministrator,
  leftOfficeText,
  occupiedMessage,
  runningTerm,
  toDbBasis,
  type CurrentAppointment,
} from './leadership.rules';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('leadershipStatus', () => {
  it('is vacant when nobody holds the office', () => {
    expect(leadershipStatus(null)).toBe('vacant');
  });

  it('is verified for an ACTIVE holder', () => {
    expect(leadershipStatus({ status: 'ACTIVE' })).toBe('verified');
  });

  it('needs attention when the holder is INACTIVE or DEPARTED', () => {
    expect(leadershipStatus({ status: 'INACTIVE' })).toBe('attention');
    expect(leadershipStatus({ status: 'DEPARTED' })).toBe('attention');
  });
});

describe('appointment basis', () => {
  it('maps every API value to its database value', () => {
    expect(toDbBasis('elected')).toBe('ELECTED');
    expect(toDbBasis('appointed')).toBe('APPOINTED');
    expect(toDbBasis('seconded')).toBe('SECONDED');
  });

  it('defaults to appointed, which is a valid value', () => {
    expect(DEFAULT_BASIS).toBe('appointed');
    expect(API_BASES).toContain(DEFAULT_BASIS);
  });
});

describe('runningTerm', () => {
  const t1 = {
    id: 't1',
    startDate: day('2026-01-01'),
    endDate: day('2026-06-30'),
  };
  const t2 = {
    id: 't2',
    startDate: day('2026-07-01'),
    endDate: day('2026-12-31'),
  };

  it('finds the term that contains today', () => {
    expect(runningTerm([t1, t2], day('2026-03-15'))?.id).toBe('t1');
    expect(runningTerm([t1, t2], day('2026-09-01'))?.id).toBe('t2');
  });

  it('includes both the first and the last day', () => {
    expect(runningTerm([t1], day('2026-01-01'))?.id).toBe('t1');
    expect(runningTerm([t1], day('2026-06-30'))?.id).toBe('t1');
  });

  it('returns null before, after, or with no terms at all', () => {
    expect(runningTerm([t1], day('2025-12-31'))).toBeNull();
    expect(runningTerm([t1], day('2026-07-01'))).toBeNull();
    expect(runningTerm([], day('2026-03-15'))).toBeNull();
  });

  it('prefers the latest start if terms overlap by mistake', () => {
    const wide = {
      id: 'wide',
      startDate: day('2026-01-01'),
      endDate: day('2026-12-31'),
    };
    expect(runningTerm([wide, t2], day('2026-08-01'))?.id).toBe('t2');
  });
});

describe('appointProblem', () => {
  const fine = {
    positionRetired: false,
    memberStatus: 'ACTIVE',
    occupied: false,
  };

  it('allows an ACTIVE member into a vacant, live position', () => {
    expect(appointProblem(fine)).toBeNull();
  });

  it('refuses a retired position (AC-020.4)', () => {
    expect(appointProblem({ ...fine, positionRetired: true })).toBe(
      'POSITION_RETIRED',
    );
  });

  it('refuses an inactive or departed member (AC-021.2)', () => {
    expect(appointProblem({ ...fine, memberStatus: 'INACTIVE' })).toBe(
      'MEMBER_NOT_ACTIVE',
    );
    expect(appointProblem({ ...fine, memberStatus: 'DEPARTED' })).toBe(
      'MEMBER_NOT_ACTIVE',
    );
  });

  it('refuses an occupied slot (AC-021.1)', () => {
    expect(appointProblem({ ...fine, occupied: true })).toBe(
      'POSITION_OCCUPIED',
    );
  });

  it('reports the retired position before the member, and the member before the slot', () => {
    expect(
      appointProblem({
        positionRetired: true,
        memberStatus: 'DEPARTED',
        occupied: true,
      }),
    ).toBe('POSITION_RETIRED');
    expect(
      appointProblem({ ...fine, memberStatus: 'DEPARTED', occupied: true }),
    ).toBe('MEMBER_NOT_ACTIVE');
  });
});

describe('leavesNoAdministrator', () => {
  const admin = (
    id: string,
    memberStatus = 'ACTIVE',
    hasAccount = true,
  ): CurrentAppointment => ({
    id,
    memberStatus,
    hasAccount,
    accessLevel: 'administrator',
  });
  const other = (
    id: string,
    accessLevel = 'officeholder',
  ): CurrentAppointment => ({
    id,
    memberStatus: 'ACTIVE',
    hasAccount: true,
    accessLevel,
  });

  it('is true when ending the only administrator who can act', () => {
    expect(leavesNoAdministrator([admin('a1'), other('o1')], 'a1')).toBe(true);
  });

  it('is false while another administrator who can act remains', () => {
    expect(leavesNoAdministrator([admin('a1'), admin('a2')], 'a1')).toBe(false);
  });

  it('is false for an office that is not an administrator office', () => {
    expect(
      leavesNoAdministrator([admin('a1'), other('t1', 'treasurer')], 't1'),
    ).toBe(false);
  });

  it('does not count an administrator whose holder is not ACTIVE', () => {
    const current = [admin('a1'), admin('a2', 'DEPARTED')];
    expect(leavesNoAdministrator(current, 'a1')).toBe(true);
    expect(leavesNoAdministrator(current, 'a2')).toBe(false);
  });

  it('does not count an administrator who has no account', () => {
    const current = [admin('a1'), admin('a2', 'ACTIVE', false)];
    expect(leavesNoAdministrator(current, 'a1')).toBe(true);
    expect(leavesNoAdministrator(current, 'a2')).toBe(false);
  });

  it('ignores a level the system does not recognise (fails closed)', () => {
    const current = [admin('a1'), other('x1', 'mystery')];
    expect(leavesNoAdministrator(current, 'a1')).toBe(true);
    expect(leavesNoAdministrator(current, 'x1')).toBe(false);
  });

  it('is false for an appointment that is not in the list, or an empty list', () => {
    expect(leavesNoAdministrator([admin('a1')], 'ghost')).toBe(false);
    expect(leavesNoAdministrator([], 'a1')).toBe(false);
  });
});

describe('history and error wording', () => {
  it('words the history lines like the frontend mock', () => {
    expect(appointedText('Secretary', '2026')).toBe(
      'Appointed Secretary, Term 2026',
    );
    expect(leftOfficeText('Secretary')).toBe('Left office: Secretary');
  });

  it('names the existing holder, or falls back to Someone', () => {
    expect(occupiedMessage('Amina Otieno', 'Chairperson', '2026')).toBe(
      'Amina Otieno already holds Chairperson for Term 2026. Choose a vacant position.',
    );
    expect(occupiedMessage(null, 'Chairperson', '2026')).toContain(
      'Someone already holds',
    );
  });
});
