/**
 * Pure rules for the roster import: no Nest, no Prisma, no I/O.
 *
 * Mirrors the frontend mock (src/app/api/members/import/*), except where
 * noted: the mock is the contract, the SRS (FR-012) is the fallback.
 */
import type { DbMemberStatus } from './members.rules';

/** Same cap as the mock. The SRS says 10,000: recorded as a conflict. */
export const MAX_IMPORT_ROWS = 5000;

/** BR-012.3: a dry-run report expires after 24 hours. */
export const REPORT_LIFETIME_MS = 24 * 60 * 60 * 1000;

export type ImportRowInput = {
  rowNumber: number;
  memberNumber: string;
  fullName: string;
  unit: string;
};

/** The slice of a Member the comparison needs. */
export type RegisterMember = {
  id: string;
  memberNumber: string | null;
  fullName: string;
  status: DbMemberStatus;
};

/** Only the club's ACTIVE units. */
export type ImportUnit = { id: string; name: string };

export type ImportIssue = {
  rowNumber: number;
  memberNumber: string;
  fullName: string;
  reason: string;
  kind: 'duplicate' | 'missing' | 'unit';
};

export type ImportAddition = {
  rowNumber: number;
  memberNumber: string;
  fullName: string;
  unitId: string | null;
};

export type ImportDeparture = {
  memberId: string;
  memberNumber: string;
  fullName: string;
};

export type ImportCategories = {
  additions: ImportAddition[];
  departures: ImportDeparture[];
  unchanged: number;
  duplicates: ImportIssue[];
  unmatched: ImportIssue[];
};

export type RowResolution =
  { action: 'exclude' } | { action: 'match_unit'; unitId: string };

/* ------------------------------ the rows sent ------------------------------ */

export type RowsProblem = 'EMPTY' | 'TOO_MANY' | 'ROW_NUMBER_DUPLICATE';

/** Row numbers must be unique: the commit's decisions are keyed by them. */
export function checkImportRows(
  rows: readonly ImportRowInput[],
): RowsProblem | null {
  if (rows.length === 0) return 'EMPTY';
  if (rows.length > MAX_IMPORT_ROWS) return 'TOO_MANY';
  const seen = new Set<number>();
  for (const row of rows) {
    if (seen.has(row.rowNumber)) return 'ROW_NUMBER_DUPLICATE';
    seen.add(row.rowNumber);
  }
  return null;
}

/* ----------------------------------- dry run ----------------------------------- */

/** Case-insensitive like the members_club_id_lower_member_number_key index. */
const numberKey = (value: string) => value.trim().toLowerCase();

/** Same normalisation as the unit-name rule in club-setup.rules. */
const unitKey = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Compares the roster with the register. Changes nothing; every row lands in
 * exactly one of: unchanged, additions, duplicates, unmatched (AC-012.2).
 *
 * Differences from the mock, on purpose:
 * - the unknown-unit case is kind 'unit' (the UI's "match to a unit" needs it);
 * - a number on ANY row, even an unusable one, protects that member from
 *   departure;
 * - a member with no number is never proposed for departure: it cannot be
 *   matched, and the club administrator is such a member.
 *
 * Kept from the mock: a number already in the register is "unchanged"
 * whatever its status (a departed member is not reinstated), and only ACTIVE
 * members are proposed for departure.
 */
export function buildImportReport(
  rows: readonly ImportRowInput[],
  register: readonly RegisterMember[],
  units: readonly ImportUnit[],
): ImportCategories {
  const registered = new Set<string>();
  for (const member of register) {
    if (member.memberNumber === null) continue;
    const key = numberKey(member.memberNumber);
    if (key !== '') registered.add(key);
  }

  const unitByName = new Map<string, string>();
  for (const unit of units) {
    const key = unitKey(unit.name);
    if (!unitByName.has(key)) unitByName.set(key, unit.id);
  }

  const report: ImportCategories = {
    additions: [],
    departures: [],
    unchanged: 0,
    duplicates: [],
    unmatched: [],
  };
  const present = new Set<string>();
  const firstSeen = new Map<string, number>();

  for (const row of rows) {
    const memberNumber = row.memberNumber.trim();
    const fullName = row.fullName.trim();
    const unit = row.unit.trim();
    const base = { rowNumber: row.rowNumber, memberNumber, fullName };

    if (memberNumber) present.add(numberKey(memberNumber));

    if (!memberNumber || !fullName) {
      report.unmatched.push({
        ...base,
        kind: 'missing',
        reason: 'Missing member number or full name',
      });
      continue;
    }

    const key = numberKey(memberNumber);
    const first = firstSeen.get(key);
    if (first !== undefined) {
      report.duplicates.push({
        ...base,
        kind: 'duplicate',
        reason: `Repeats row ${first}`,
      });
      continue;
    }
    firstSeen.set(key, row.rowNumber);

    let unitId: string | null = null;
    if (unit) {
      const found = unitByName.get(unitKey(unit));
      if (!found) {
        report.unmatched.push({
          ...base,
          kind: 'unit',
          reason: `"${unit}" is not one of your club's units`,
        });
        continue;
      }
      unitId = found;
    }

    if (registered.has(key)) report.unchanged += 1;
    else report.additions.push({ ...base, unitId });
  }

  for (const member of register) {
    if (member.status !== 'ACTIVE' || member.memberNumber === null) continue;
    const key = numberKey(member.memberNumber);
    if (key === '' || present.has(key)) continue;
    report.departures.push({
      memberId: member.id,
      memberNumber: member.memberNumber,
      fullName: member.fullName,
    });
  }

  return report;
}

/* ---------------------------------- resolutions ---------------------------------- */

/**
 * The commit's decisions arrive as a free-form object keyed by row number, so
 * decorators cannot validate them. This does it by hand: keys must be
 * positive integers, values exactly one of the two shapes, nothing extra.
 * Returns null for anything else. Absent decisions mean "none made".
 */
export function parseResolutions(
  input: unknown,
): Map<number, RowResolution> | null {
  if (input === undefined || input === null) return new Map();
  if (typeof input !== 'object' || Array.isArray(input)) return null;

  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_IMPORT_ROWS) return null;

  const map = new Map<number, RowResolution>();
  for (const [key, value] of entries) {
    if (!/^[1-9]\d{0,8}$/.test(key)) return null;
    const resolution = parseResolution(value);
    if (!resolution) return null;
    map.set(Number(key), resolution);
  }
  return map;
}

function parseResolution(value: unknown): RowResolution | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const keyCount = Object.keys(record).length;

  if (record.action === 'exclude') {
    return keyCount === 1 ? { action: 'exclude' } : null;
  }
  if (record.action === 'match_unit') {
    const { unitId } = record;
    if (
      keyCount === 2 &&
      typeof unitId === 'string' &&
      unitId.length > 0 &&
      unitId.length <= 64
    ) {
      return { action: 'match_unit', unitId };
    }
  }
  return null;
}

export type ReportToResolve = {
  additions: readonly ImportAddition[];
  duplicates: readonly ImportIssue[];
  unmatched: readonly ImportIssue[];
};

export type ResolutionProblem =
  'UNRESOLVED' | 'ONLY_EXCLUDE' | 'UNIT_UNKNOWN' | 'NUMBER_TAKEN';

export type ResolveResult =
  | { ok: true; additions: ImportAddition[]; excluded: number }
  | { ok: false; problem: ResolutionProblem; rowNumber: number };

/**
 * Applies the operator's decisions to the problem rows. Every duplicate and
 * unmatched row needs one. Only a row whose unit was unknown can be matched
 * to a unit (the others have no usable number or name, or repeat another
 * row), and the unit must be an active unit of the club. Problems are
 * reported lowest row first.
 */
export function applyResolutions(
  report: ReportToResolve,
  resolutions: ReadonlyMap<number, RowResolution>,
  activeUnitIds: readonly string[],
  registeredNumbers: readonly string[],
): ResolveResult {
  const units = new Set(activeUnitIds);
  const taken = new Set(registeredNumbers.map(numberKey));
  for (const addition of report.additions) {
    taken.add(numberKey(addition.memberNumber));
  }

  const issues = [...report.duplicates, ...report.unmatched].sort(
    (a, b) => a.rowNumber - b.rowNumber,
  );
  const additions = [...report.additions];
  let excluded = 0;

  for (const issue of issues) {
    const { rowNumber } = issue;
    const decision = resolutions.get(rowNumber);
    if (!decision) return { ok: false, problem: 'UNRESOLVED', rowNumber };

    if (decision.action === 'exclude') {
      excluded += 1;
      continue;
    }
    if (issue.kind !== 'unit') {
      return { ok: false, problem: 'ONLY_EXCLUDE', rowNumber };
    }
    if (!units.has(decision.unitId)) {
      return { ok: false, problem: 'UNIT_UNKNOWN', rowNumber };
    }
    const key = numberKey(issue.memberNumber);
    if (taken.has(key)) {
      return { ok: false, problem: 'NUMBER_TAKEN', rowNumber };
    }
    taken.add(key);
    additions.push({
      rowNumber,
      memberNumber: issue.memberNumber,
      fullName: issue.fullName,
      unitId: decision.unitId,
    });
  }

  return { ok: true, additions, excluded };
}
