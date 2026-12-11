import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ActivityIdDto } from './activity-id.dto';
import { MarkAttendanceDto } from './mark-attendance.dto';

const ID_A = '625e4fd5-f9cd-41e9-a9b8-45d4acf76926';
const ID_B = '1f5b8bfc-3f3f-43e1-89e2-586fcdb538a5';

const markFrom = (body: Record<string, unknown>) =>
  plainToInstance(MarkAttendanceDto, body);

describe('MarkAttendanceDto', () => {
  const valid = { activityId: ID_A, memberId: ID_B, status: 'present' };

  it('accepts a mark without a reason', () => {
    expect(validateSync(markFrom(valid))).toHaveLength(0);
  });

  it('accepts all three statuses and rejects anything else', () => {
    for (const status of ['present', 'absent', 'excused']) {
      expect(validateSync(markFrom({ ...valid, status }))).toHaveLength(0);
    }
    expect(
      validateSync(markFrom({ ...valid, status: 'late' })),
    ).not.toHaveLength(0);
    expect(
      validateSync(markFrom({ ...valid, status: 'PRESENT' })),
    ).not.toHaveLength(0);
  });

  it('rejects ids that are not UUIDs', () => {
    expect(
      validateSync(markFrom({ ...valid, activityId: 'x' })),
    ).not.toHaveLength(0);
    expect(
      validateSync(markFrom({ ...valid, memberId: 'x' })),
    ).not.toHaveLength(0);
  });

  it('trims a reason and turns a blank one into null', () => {
    expect(markFrom({ ...valid, reason: '  Arrived late  ' }).reason).toBe(
      'Arrived late',
    );
    expect(markFrom({ ...valid, reason: '   ' }).reason).toBeNull();
    expect(validateSync(markFrom({ ...valid, reason: '   ' }))).toHaveLength(0);
  });

  it('rejects a reason longer than 500 characters', () => {
    expect(
      validateSync(markFrom({ ...valid, reason: 'x'.repeat(501) })),
    ).not.toHaveLength(0);
    expect(
      validateSync(markFrom({ ...valid, reason: 'x'.repeat(500) })),
    ).toHaveLength(0);
  });
});

describe('ActivityIdDto', () => {
  it('needs a UUID', () => {
    expect(
      validateSync(plainToInstance(ActivityIdDto, { activityId: ID_A })),
    ).toHaveLength(0);
    expect(
      validateSync(plainToInstance(ActivityIdDto, { activityId: 'nope' })),
    ).not.toHaveLength(0);
  });
});
