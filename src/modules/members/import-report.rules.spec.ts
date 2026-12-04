import {
  closedPayload,
  parseStoredPayload,
  reportsMatch,
} from './import-report.rules';
import type { ImportCategories } from './roster-import.rules';

const NOW = new Date('2026-11-30T10:00:00Z');

const categories = (
  over: Partial<ImportCategories> = {},
): ImportCategories => ({
  additions: [
    { rowNumber: 2, memberNumber: 'CS/004', fullName: 'Dan', unitId: 'u1' },
  ],
  departures: [
    { memberId: 'm1', memberNumber: 'CS/001', fullName: 'Amina' },
    { memberId: 'm2', memberNumber: 'CS/002', fullName: 'Brian' },
  ],
  unchanged: 3,
  duplicates: [],
  unmatched: [],
  ...over,
});

const rows = [
  { rowNumber: 2, memberNumber: 'CS/004', fullName: 'Dan', unit: 'Year 1' },
];

describe('reportsMatch', () => {
  it('matches identical reports', () => {
    expect(reportsMatch(categories(), categories())).toBe(true);
  });

  it('ignores key order, as when a report comes back from a jsonb column', () => {
    const reordered = {
      unmatched: [],
      duplicates: [],
      unchanged: 3,
      departures: [
        { fullName: 'Amina', memberNumber: 'CS/001', memberId: 'm1' },
        { fullName: 'Brian', memberNumber: 'CS/002', memberId: 'm2' },
      ],
      additions: [
        { unitId: 'u1', fullName: 'Dan', memberNumber: 'CS/004', rowNumber: 2 },
      ],
    } as ImportCategories;
    expect(reportsMatch(categories(), reordered)).toBe(true);
  });

  it('treats departures as a set, whatever their order', () => {
    const reversed = categories({
      departures: [
        { memberId: 'm2', memberNumber: 'CS/002', fullName: 'Brian' },
        { memberId: 'm1', memberNumber: 'CS/001', fullName: 'Amina' },
      ],
    });
    expect(reportsMatch(categories(), reversed)).toBe(true);
  });

  it('notices a different unchanged count', () => {
    expect(reportsMatch(categories(), categories({ unchanged: 4 }))).toBe(
      false,
    );
  });

  it('notices an extra or different addition', () => {
    expect(reportsMatch(categories(), categories({ additions: [] }))).toBe(
      false,
    );
    expect(
      reportsMatch(
        categories(),
        categories({
          additions: [
            {
              rowNumber: 2,
              memberNumber: 'CS/004',
              fullName: 'Dan',
              unitId: null,
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('notices a different set of departures', () => {
    const fewer = categories({
      departures: [
        { memberId: 'm1', memberNumber: 'CS/001', fullName: 'Amina' },
      ],
    });
    expect(reportsMatch(categories(), fewer)).toBe(false);
  });
});

describe('parseStoredPayload', () => {
  const valid = { digest: 'd1', rows, report: categories() };

  it('reads back a payload we stored', () => {
    expect(parseStoredPayload(valid)).toEqual(valid);
  });

  it('refuses anything that does not look like ours', () => {
    expect(parseStoredPayload(null)).toBeNull();
    expect(parseStoredPayload('x')).toBeNull();
    expect(parseStoredPayload([])).toBeNull();
    expect(parseStoredPayload({})).toBeNull();
    expect(parseStoredPayload({ ...valid, digest: 5 })).toBeNull();
    expect(
      parseStoredPayload({ ...valid, rows: [{ rowNumber: 'x' }] }),
    ).toBeNull();
    expect(
      parseStoredPayload({
        ...valid,
        report: { ...categories(), unchanged: 'x' },
      }),
    ).toBeNull();
    expect(
      parseStoredPayload({ ...valid, report: { unchanged: 1 } }),
    ).toBeNull();
  });
});

describe('closedPayload', () => {
  it('keeps counts and the digest, and no names or numbers', () => {
    const closed = closedPayload(
      { digest: 'd1', rows, report: categories() },
      'committed',
      NOW,
    );
    expect(closed).toEqual({
      digest: 'd1',
      counts: {
        rows: 1,
        additions: 1,
        departures: 2,
        unchanged: 3,
        duplicates: 0,
        unmatched: 0,
      },
      outcome: 'committed',
      closedAt: '2026-11-30T10:00:00.000Z',
    });
    expect(JSON.stringify(closed)).not.toContain('Dan');
    expect(JSON.stringify(closed)).not.toContain('CS/');
  });

  it('keeps only the outcome when the stored payload cannot be read', () => {
    expect(closedPayload(null, 'superseded', NOW)).toEqual({
      outcome: 'superseded',
      closedAt: '2026-11-30T10:00:00.000Z',
    });
  });
});
