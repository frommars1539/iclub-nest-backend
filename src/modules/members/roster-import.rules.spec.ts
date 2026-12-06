import {
  MAX_IMPORT_ROWS,
  applyResolutions,
  buildImportReport,
  checkImportRows,
  parseResolutions,
  type RegisterMember,
  type RowResolution,
} from './roster-import.rules';
import type { DbMemberStatus } from './members.rules';

const row = (
  rowNumber: number,
  memberNumber = 'CS/001',
  fullName = 'Amina',
  unit = '',
) => ({ rowNumber, memberNumber, fullName, unit });

describe('checkImportRows', () => {
  it('accepts a normal file', () => {
    expect(checkImportRows([row(2), row(3, 'CS/002')])).toBeNull();
  });

  it('refuses an empty file', () => {
    expect(checkImportRows([])).toBe('EMPTY');
  });

  it('refuses more rows than the cap', () => {
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) =>
      row(i + 1),
    );
    expect(checkImportRows(many)).toBe('TOO_MANY');
  });

  it('refuses a repeated row number, because decisions are keyed by it', () => {
    expect(checkImportRows([row(2), row(2, 'CS/002')])).toBe(
      'ROW_NUMBER_DUPLICATE',
    );
  });
});

describe('buildImportReport', () => {
  const units = [{ id: 'u1', name: 'Year 1' }];

  const person = (
    id: string,
    memberNumber: string | null,
    fullName: string,
    status: DbMemberStatus = 'ACTIVE',
  ): RegisterMember => ({ id, memberNumber, fullName, status });

  const register = [
    person('m1', 'CS/001', 'Amina'),
    person('m2', 'CS/002', 'Brian'),
    person('m3', 'CS/003', 'Cate', 'DEPARTED'),
    person('m5', 'CS/005', 'Eve', 'INACTIVE'),
    person('m0', null, 'Jeremy'), // the club administrator: no member number
  ];

  it('puts every row in exactly one category, and the counts add up', () => {
    const rows = [
      row(2, 'CS/001', 'Amina', 'Year 1'),
      row(3, 'CS/002', 'Brian'),
      row(4, 'CS/004', 'Dan', 'year  1'),
      row(5, 'cs/004', 'Dan again'),
      row(6, '', 'Nobody'),
      row(7, 'CS/006', 'Fay', 'Year 9'),
    ];

    const report = buildImportReport(rows, register, units);

    expect(report.unchanged).toBe(2);
    expect(report.additions).toEqual([
      { rowNumber: 4, memberNumber: 'CS/004', fullName: 'Dan', unitId: 'u1' },
    ]);
    expect(report.duplicates).toEqual([
      {
        rowNumber: 5,
        memberNumber: 'cs/004',
        fullName: 'Dan again',
        kind: 'duplicate',
        reason: 'Repeats row 4',
      },
    ]);
    expect(report.unmatched).toEqual([
      {
        rowNumber: 6,
        memberNumber: '',
        fullName: 'Nobody',
        kind: 'missing',
        reason: 'Missing member number or full name',
      },
      {
        rowNumber: 7,
        memberNumber: 'CS/006',
        fullName: 'Fay',
        kind: 'unit',
        reason: `"Year 9" is not one of your club's units`,
      },
    ]);
    expect(report.departures).toEqual([]);
    expect(
      report.unchanged +
        report.additions.length +
        report.duplicates.length +
        report.unmatched.length,
    ).toBe(rows.length);
  });

  it('matches member numbers ignoring case and surrounding spaces', () => {
    const report = buildImportReport([row(2, ' cs/001 ')], register, units);
    expect(report.unchanged).toBe(1);
    expect(report.additions).toEqual([]);
  });

  it('counts a registered number as unchanged whatever its status, without reinstating', () => {
    const report = buildImportReport(
      [row(2, 'CS/003', 'Cate')],
      register,
      units,
    );
    expect(report.unchanged).toBe(1);
    expect(report.additions).toEqual([]);
  });

  it('proposes departures only for ACTIVE members missing from the roster', () => {
    const report = buildImportReport([row(2, 'CS/001')], register, units);
    expect(report.departures).toEqual([
      { memberId: 'm2', memberNumber: 'CS/002', fullName: 'Brian' },
    ]);
  });

  it('never proposes the member with no member number (the club administrator)', () => {
    const report = buildImportReport(
      [row(2, 'CS/999', 'Someone')],
      register,
      units,
    );
    const ids = report.departures.map((d) => d.memberId);
    expect(ids).toEqual(['m1', 'm2']);
    expect(ids).not.toContain('m0');
  });

  it('does not propose departing a member whose number is on a row that lacks a name', () => {
    const report = buildImportReport([row(2, 'CS/002', '')], register, units);
    expect(report.unmatched[0]).toMatchObject({ kind: 'missing' });
    expect(report.departures.map((d) => d.memberId)).toEqual(['m1']);
  });

  it('flags an unknown unit as kind "unit" and still protects that member from departure', () => {
    const report = buildImportReport(
      [row(2, 'CS/001', 'Amina', 'Year 9')],
      register,
      units,
    );
    expect(report.unmatched).toHaveLength(1);
    expect(report.unmatched[0]).toMatchObject({ kind: 'unit' });
    expect(report.unchanged).toBe(0);
    expect(report.departures.map((d) => d.memberId)).toEqual(['m2']);
  });
});

describe('parseResolutions', () => {
  it('treats missing decisions as none made', () => {
    expect(parseResolutions(undefined)?.size).toBe(0);
    expect(parseResolutions(null)?.size).toBe(0);
  });

  it('accepts exclude and match_unit, keyed by row number', () => {
    const result = parseResolutions({
      '3': { action: 'exclude' },
      '7': { action: 'match_unit', unitId: 'u1' },
    });
    expect(result?.get(3)).toEqual({ action: 'exclude' });
    expect(result?.get(7)).toEqual({ action: 'match_unit', unitId: 'u1' });
  });

  it('refuses anything that is not a plain object', () => {
    expect(parseResolutions('x')).toBeNull();
    expect(parseResolutions([{ action: 'exclude' }])).toBeNull();
  });

  it('refuses keys that are not positive row numbers, including __proto__', () => {
    const exclude = { action: 'exclude' };
    expect(parseResolutions({ '0': exclude })).toBeNull();
    expect(parseResolutions({ '-1': exclude })).toBeNull();
    expect(parseResolutions({ '1.5': exclude })).toBeNull();
    expect(parseResolutions({ abc: exclude })).toBeNull();
    expect(
      parseResolutions(JSON.parse('{"__proto__":{"action":"exclude"}}')),
    ).toBeNull();
  });

  it('refuses unknown actions, extra fields and bad unit ids', () => {
    expect(parseResolutions({ '2': { action: 'delete' } })).toBeNull();
    expect(
      parseResolutions({ '2': { action: 'exclude', unitId: 'u1' } }),
    ).toBeNull();
    expect(parseResolutions({ '2': { action: 'match_unit' } })).toBeNull();
    expect(
      parseResolutions({ '2': { action: 'match_unit', unitId: '' } }),
    ).toBeNull();
    expect(
      parseResolutions({ '2': { action: 'match_unit', unitId: 5 } }),
    ).toBeNull();
    expect(
      parseResolutions({
        '2': { action: 'match_unit', unitId: 'x'.repeat(65) },
      }),
    ).toBeNull();
  });

  it('refuses more decisions than the row cap', () => {
    const tooMany = Object.fromEntries(
      Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => [
        String(i + 1),
        { action: 'exclude' },
      ]),
    );
    expect(parseResolutions(tooMany)).toBeNull();
  });
});

describe('applyResolutions', () => {
  const report = {
    additions: [
      { rowNumber: 2, memberNumber: 'CS/010', fullName: 'Zed', unitId: null },
    ],
    duplicates: [
      {
        rowNumber: 5,
        memberNumber: 'cs/010',
        fullName: 'Zed again',
        reason: 'Repeats row 2',
        kind: 'duplicate' as const,
      },
    ],
    unmatched: [
      {
        rowNumber: 4,
        memberNumber: 'CS/011',
        fullName: 'Yan',
        reason: `"Year 9" is not one of your club's units`,
        kind: 'unit' as const,
      },
      {
        rowNumber: 6,
        memberNumber: '',
        fullName: 'No Number',
        reason: 'Missing member number or full name',
        kind: 'missing' as const,
      },
    ],
  };

  const decisions = (input: Record<number, RowResolution>) =>
    new Map<number, RowResolution>(
      Object.entries(input).map(([key, value]) => [Number(key), value]),
    );

  const exclude: RowResolution = { action: 'exclude' };
  const toUnit = (unitId: string): RowResolution => ({
    action: 'match_unit',
    unitId,
  });

  it('applies the decisions: matched rows are added, excluded ones counted', () => {
    const result = applyResolutions(
      report,
      decisions({ 4: toUnit('u1'), 5: exclude, 6: exclude }),
      ['u1'],
      ['CS/001'],
    );
    expect(result).toEqual({
      ok: true,
      additions: [
        { rowNumber: 2, memberNumber: 'CS/010', fullName: 'Zed', unitId: null },
        { rowNumber: 4, memberNumber: 'CS/011', fullName: 'Yan', unitId: 'u1' },
      ],
      excluded: 2,
    });
  });

  it('needs no decisions when the report has no problem rows', () => {
    const clean = { ...report, duplicates: [], unmatched: [] };
    expect(applyResolutions(clean, decisions({}), ['u1'], [])).toEqual({
      ok: true,
      additions: report.additions,
      excluded: 0,
    });
  });

  it('refuses while a problem row has no decision, lowest row first', () => {
    expect(applyResolutions(report, decisions({}), ['u1'], [])).toEqual({
      ok: false,
      problem: 'UNRESOLVED',
      rowNumber: 4,
    });
    expect(
      applyResolutions(
        report,
        decisions({ 4: exclude, 5: exclude }),
        ['u1'],
        [],
      ),
    ).toEqual({ ok: false, problem: 'UNRESOLVED', rowNumber: 6 });
  });

  it('lets a duplicate row only be excluded', () => {
    const result = applyResolutions(
      report,
      decisions({ 4: exclude, 5: toUnit('u1'), 6: exclude }),
      ['u1'],
      [],
    );
    expect(result).toEqual({
      ok: false,
      problem: 'ONLY_EXCLUDE',
      rowNumber: 5,
    });
  });

  it('lets a row with no number or name only be excluded', () => {
    const result = applyResolutions(
      report,
      decisions({ 4: exclude, 5: exclude, 6: toUnit('u1') }),
      ['u1'],
      [],
    );
    expect(result).toEqual({
      ok: false,
      problem: 'ONLY_EXCLUDE',
      rowNumber: 6,
    });
  });

  it('refuses a unit that is not an active unit of the club', () => {
    const result = applyResolutions(
      report,
      decisions({ 4: toUnit('nope'), 5: exclude, 6: exclude }),
      ['u1'],
      [],
    );
    expect(result).toEqual({
      ok: false,
      problem: 'UNIT_UNKNOWN',
      rowNumber: 4,
    });
  });

  it('refuses a number that is already registered, ignoring case', () => {
    const result = applyResolutions(
      report,
      decisions({ 4: toUnit('u1'), 5: exclude, 6: exclude }),
      ['u1'],
      ['cs/011'],
    );
    expect(result).toEqual({
      ok: false,
      problem: 'NUMBER_TAKEN',
      rowNumber: 4,
    });
  });
});
