import { toActivityResponse } from './activities.mapper';

const row = {
  id: 'a1',
  name: 'Rehearsal',
  startsAt: new Date('2026-12-10T06:00:00.000Z'),
  endsAt: new Date('2026-12-10T07:30:00.000Z'),
  location: null,
  unitId: 'u1',
  status: 'SCHEDULED' as const,
  cancelReason: null,
  events: [
    {
      id: 'e1',
      at: new Date('2026-12-08T10:00:00.000Z'),
      actor: 'Jeremy Owiti',
      text: 'Scheduled',
    },
  ],
};

describe('toActivityResponse', () => {
  it('shapes a scheduled activity like the frontend type', () => {
    expect(toActivityResponse(row, true)).toEqual({
      id: 'a1',
      name: 'Rehearsal',
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '10:30',
      location: '',
      unitId: 'u1',
      status: 'scheduled',
      canEdit: true,
      history: [
        {
          id: 'e1',
          at: '2026-12-08T10:00:00.000Z',
          by: 'Jeremy Owiti',
          text: 'Scheduled',
        },
      ],
    });
  });

  it('includes the reason only for a cancelled activity', () => {
    const cancelled = toActivityResponse(
      { ...row, status: 'CANCELLED', cancelReason: 'Rain' },
      false,
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toBe('Rain');
    expect(cancelled.canEdit).toBe(false);
    expect(toActivityResponse(row, true)).not.toHaveProperty('cancelReason');
  });
});
