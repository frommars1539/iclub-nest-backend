/**
 * Pure rules for a stored import report: what is kept while it is pending,
 * what is kept after it closes, and how commit decides it is stale.
 */
import type {
  ImportCategories,
  ImportDeparture,
  ImportRowInput,
} from './roster-import.rules';

/**
 * What a dry run stores while the report is PENDING: the rows (kept only
 * until the report closes, BR-012.4), the report the operator reviewed, and a
 * digest of the rows for the audit trail.
 */
export type StoredPayload = {
  digest: string;
  rows: ImportRowInput[];
  report: ImportCategories;
};

export type ReportOutcome = 'committed' | 'superseded';

export type ReportCounts = {
  rows: number;
  additions: number;
  departures: number;
  unchanged: number;
  duplicates: number;
  unmatched: number;
};

/** What stays after a report closes: counts and the digest, never names or numbers. */
export type ClosedPayload = {
  digest?: string;
  counts?: ReportCounts;
  outcome: ReportOutcome;
  closedAt: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRow = (value: unknown): value is ImportRowInput =>
  isRecord(value) &&
  typeof value.rowNumber === 'number' &&
  typeof value.memberNumber === 'string' &&
  typeof value.fullName === 'string' &&
  typeof value.unit === 'string';

/** Reads a payload back from the database. Anything that does not look like ours is null. */
export function parseStoredPayload(value: unknown): StoredPayload | null {
  if (!isRecord(value)) return null;
  const { digest, rows, report } = value;
  if (typeof digest !== 'string') return null;
  if (!Array.isArray(rows) || !rows.every(isRow)) return null;
  if (!isRecord(report)) return null;
  if (
    !Array.isArray(report.additions) ||
    !Array.isArray(report.departures) ||
    !Array.isArray(report.duplicates) ||
    !Array.isArray(report.unmatched) ||
    typeof report.unchanged !== 'number'
  ) {
    return null;
  }
  return { digest, rows, report: report as unknown as ImportCategories };
}

export function countsOf(
  rowCount: number,
  report: ImportCategories,
): ReportCounts {
  return {
    rows: rowCount,
    additions: report.additions.length,
    departures: report.departures.length,
    unchanged: report.unchanged,
    duplicates: report.duplicates.length,
    unmatched: report.unmatched.length,
  };
}

/** The payload a report keeps once it is closed. A payload we cannot read keeps only the outcome. */
export function closedPayload(
  stored: StoredPayload | null,
  outcome: ReportOutcome,
  now: Date,
): ClosedPayload {
  return {
    ...(stored
      ? {
          digest: stored.digest,
          counts: countsOf(stored.rows.length, stored.report),
        }
      : {}),
    outcome,
    closedAt: now.toISOString(),
  };
}

/** Structural equality for JSON values. Key order is ignored (jsonb reorders keys). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (key) =>
      key in b &&
      deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      ),
  );
}

const byMember = (list: readonly ImportDeparture[]) =>
  [...list].sort((x, y) =>
    x.memberId < y.memberId ? -1 : x.memberId > y.memberId ? 1 : 0,
  );

/**
 * True when two reports say the same thing. Used at commit: the stored report
 * (what the operator reviewed) against one rebuilt from the current register.
 * Departures are compared as a set; the other lists follow row order.
 */
export function reportsMatch(
  a: ImportCategories,
  b: ImportCategories,
): boolean {
  return (
    a.unchanged === b.unchanged &&
    deepEqual(a.additions, b.additions) &&
    deepEqual(a.duplicates, b.duplicates) &&
    deepEqual(a.unmatched, b.unmatched) &&
    deepEqual(byMember(a.departures), byMember(b.departures))
  );
}
