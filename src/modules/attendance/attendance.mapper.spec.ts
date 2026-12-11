import {
  toApiStatus,
  toDbStatus,
  toParticipationRow,
  toRegisterRow,
} from './attendance.mapper';

describe('status mapping', () => {
  it('maps database statuses to the frontend vocabulary and back', () => {
    expect(toApiStatus('PRESENT')).toBe('present');
    expect(toApiStatus('ABSENT')).toBe('absent');
    expect(toApiStatus('EXCUSED')).toBe('excused');
    expect(toDbStatus('present')).toBe('PRESENT');
    expect(toDbStatus('absent')).toBe('ABSENT');
    expect(toDbStatus('excused')).toBe('EXCUSED');
  });
});

describe('toRegisterRow', () => {
  it('shapes an unmarked member with an empty number and no amendments', () => {
    expect(
      toRegisterRow(
        {
          id: 'm1',
          memberNumber: null,
          fullName: 'Amina Otieno',
          unitId: null,
          mark: null,
        },
        false,
      ),
    ).toEqual({
      memberId: 'm1',
      memberNumber: '',
      fullName: 'Amina Otieno',
      unitId: null,
      mark: null,
      canMark: false,
      amendments: [],
    });
  });

  it('shapes a marked member with its amendment history', () => {
    const row = toRegisterRow(
      {
        id: 'm2',
        memberNumber: 'S-1',
        fullName: 'Carol Wanjiru',
        unitId: 'u1',
        mark: {
          status: 'ABSENT',
          markerName: 'Unit Leader Check',
          markedAt: new Date('2026-12-01T10:05:00Z'),
          amendments: [
            {
              previousStatus: 'PRESENT',
              newStatus: 'ABSENT',
              byName: 'Lead Check',
              at: new Date('2026-12-02T08:00:00Z'),
              reason: 'Register error',
            },
          ],
        },
      },
      true,
    );

    expect(row.mark).toEqual({
      status: 'absent',
      by: 'Unit Leader Check',
      at: '2026-12-01T10:05:00.000Z',
    });
    expect(row.canMark).toBe(true);
    expect(row.amendments).toEqual([
      {
        previousStatus: 'present',
        newStatus: 'absent',
        by: 'Lead Check',
        at: '2026-12-02T08:00:00.000Z',
        reason: 'Register error',
      },
    ]);
  });
});

describe('toParticipationRow', () => {
  it('copies the counts and blanks a missing member number', () => {
    expect(
      toParticipationRow(
        { id: 'm1', memberNumber: null, fullName: 'Amina Otieno' },
        {
          inScope: 4,
          present: 2,
          absent: 1,
          excused: 1,
          unmarked: 0,
          rate: 67,
        },
      ),
    ).toEqual({
      memberId: 'm1',
      memberNumber: '',
      fullName: 'Amina Otieno',
      inScope: 4,
      present: 2,
      excused: 1,
      absent: 1,
      unmarked: 0,
      rate: 67,
    });
  });
});
