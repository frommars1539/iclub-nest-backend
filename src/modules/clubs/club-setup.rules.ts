import { nairobiMidnightUtc } from '../../common/nairobi-date';

/* ---------------------------------- term ---------------------------------- */

export type SetupTerm = { name: string; startDate: string; endDate: string };
export type TermProblem = 'END_NOT_AFTER_START' | 'EXCLUDES_TODAY';

const dayString = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Dates are YYYY-MM-DD strings, which compare correctly as text. While
 * setup is in progress the term must contain today (Nairobi): the
 * administrator's permissions depend on a term that is running today, so a
 * term starting later would lock them out mid-setup. The caller decides when
 * to apply this check (setup in progress only).
 */
export function checkSetupTerm(term: SetupTerm, now: Date): TermProblem | null {
  if (term.endDate <= term.startDate) return 'END_NOT_AFTER_START';
  const today = dayString(nairobiMidnightUtc(now));
  if (today < term.startDate || today > term.endDate) return 'EXCLUDES_TODAY';
  return null;
}

/* ------------------------------ membership source ------------------------------ */

export type ApiMembershipSource = 'import_roster' | 'officer_added';
export type DbMembershipSource = 'DERIVED' | 'APPROVED' | 'OPEN';

/** PROVISIONAL mapping: confirm with the team (see "SRS/ERD updates owed"). */
const MEMBERSHIP_TO_DB: Record<ApiMembershipSource, DbMembershipSource> = {
  import_roster: 'DERIVED',
  officer_added: 'APPROVED',
};

/** OPEN has no frontend value (the join form is out of v1), so it maps to "unset". */
const MEMBERSHIP_TO_API: Record<
  DbMembershipSource,
  ApiMembershipSource | undefined
> = {
  DERIVED: 'import_roster',
  APPROVED: 'officer_added',
  OPEN: undefined,
};

export const toDbMembershipSource = (
  value: ApiMembershipSource,
): DbMembershipSource => MEMBERSHIP_TO_DB[value];

export const toApiMembershipSource = (
  value: DbMembershipSource | null,
): ApiMembershipSource | undefined =>
  value === null ? undefined : MEMBERSHIP_TO_API[value];

/* ---------------------------------- units ---------------------------------- */

export type SubmittedUnit = { id: string; name: string };
/** Only ACTIVE units of the caller's club: inactive units are invisible to the wizard. */
export type ExistingUnit = { id: string; name: string };

export type UnitPlan = {
  create: { name: string }[];
  rename: { id: string; name: string }[];
  deactivate: string[];
};

export type UnitProblem =
  | 'UNIT_NAME_BLANK'
  | 'UNIT_NAME_DUPLICATE'
  | 'UNIT_ID_DUPLICATE'
  | 'UNIT_IN_USE';

export type UnitPlanResult =
  | { ok: true; plan: UnitPlan }
  | { ok: false; problem: UnitProblem; name: string };

const nameKey = (name: string) =>
  name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Turns the wizard's whole units array into changes. Replace semantics, but
 * nothing is ever deleted.
 *
 * Which existing unit does a draft stand for? Its id first (unknown ids and
 * ids of other clubs simply don't match), then the same name, because the
 * wizard sends fresh ids every time and never shows existing units. A draft
 * that matches nothing is created, so a rename from the wizard arrives as
 * "new unit + old unit left out".
 *
 * Active units left out are deactivated, unless an active position still
 * uses them (`unitIdsInUse`): that is refused rather than leaving a position
 * pointing at an inactive unit.
 */
export function planUnits(
  submitted: readonly SubmittedUnit[],
  existing: readonly ExistingUnit[],
  unitIdsInUse: readonly string[] = [],
): UnitPlanResult {
  // 1. Check each draft on its own.
  const seenNames = new Set<string>();
  for (const unit of submitted) {
    const name = unit.name.trim();
    if (!name)
      return { ok: false, problem: 'UNIT_NAME_BLANK', name: unit.name };

    const key = nameKey(name);
    if (seenNames.has(key)) {
      return { ok: false, problem: 'UNIT_NAME_DUPLICATE', name };
    }
    seenNames.add(key);
  }

  // 2. Decide which existing unit each draft stands for.
  const matches: (ExistingUnit | undefined)[] = submitted.map(() => undefined);
  const claimed = new Set<string>();
  const existingById = new Map(existing.map((unit) => [unit.id, unit]));

  for (const [index, unit] of submitted.entries()) {
    const current = existingById.get(unit.id);
    if (!current) continue;
    if (claimed.has(current.id)) {
      return {
        ok: false,
        problem: 'UNIT_ID_DUPLICATE',
        name: unit.name.trim(),
      };
    }
    claimed.add(current.id);
    matches[index] = current;
  }
  for (const [index, unit] of submitted.entries()) {
    if (matches[index]) continue;
    const key = nameKey(unit.name);
    const current = existing.find(
      (u) => !claimed.has(u.id) && nameKey(u.name) === key,
    );
    if (!current) continue;
    claimed.add(current.id);
    matches[index] = current;
  }

  // 3. Build the plan.
  const plan: UnitPlan = { create: [], rename: [], deactivate: [] };
  for (const [index, unit] of submitted.entries()) {
    const name = unit.name.trim();
    const current = matches[index];
    if (!current) {
      plan.create.push({ name });
    } else if (current.name !== name) {
      plan.rename.push({ id: current.id, name });
    }
  }

  const inUse = new Set(unitIdsInUse);
  for (const unit of existing) {
    if (claimed.has(unit.id)) continue;
    if (inUse.has(unit.id)) {
      return { ok: false, problem: 'UNIT_IN_USE', name: unit.name };
    }
    plan.deactivate.push(unit.id);
  }
  return { ok: true, plan };
}

/* ------------------------------- completion ------------------------------- */

export type SetupGap = 'membershipSource';

/**
 * What must be saved before setup can be marked complete. The mock also
 * requires `term`, but a club always has its provisional term, so it can
 * never be missing here.
 */
export function setupGaps(club: {
  membershipSource: DbMembershipSource | null;
}): SetupGap[] {
  return club.membershipSource === null ? ['membershipSource'] : [];
}

/* -------------------------------- positions -------------------------------- */

export type SubmittedPosition = {
  id: string;
  name: string;
  unitId: string | null;
  requiredOffice: boolean;
  inVerifiedRoster: boolean;
  accessLevel: string;
};

/** Only ACTIVE (not retired) positions of the caller's club. */
export type ExistingPosition = SubmittedPosition & {
  /** Someone holds it now (an appointment that has not ended). */
  held: boolean;
  /** The caller holds it now. The wizard never lists these offices. */
  heldByCaller: boolean;
};

export type PositionFields = Omit<SubmittedPosition, 'id'>;

export type PositionPlan = {
  create: PositionFields[];
  update: (PositionFields & { id: string })[];
  retire: string[];
};

export type PositionProblem =
  | 'POSITION_NAME_BLANK'
  | 'POSITION_NAME_DUPLICATE'
  | 'POSITION_ID_DUPLICATE'
  | 'POSITION_UNIT_UNKNOWN'
  | 'POSITION_IN_USE';

export type PositionPlanResult =
  | { ok: true; plan: PositionPlan }
  | { ok: false; problem: PositionProblem; name: string };

const failPositions = (
  problem: PositionProblem,
  name: string,
): PositionPlanResult => ({ ok: false, problem, name });

const positionKey = (name: string, unitId: string | null) =>
  `${nameKey(name)}|${unitId ?? ''}`;

/**
 * Turns the wizard's whole positions array into changes. Nothing is deleted.
 *
 * Which existing position does a draft stand for? Its id first (ids of other
 * clubs or unknown ids simply don't match), then the same name in the same
 * unit, because the wizard sends fresh ids every time. A draft that matches
 * nothing is created.
 *
 * A held position keeps its access level and unit: changing them would
 * silently change what its holder may do. A position the caller holds is
 * never retired by omission (the wizard doesn't know about the Administrator
 * office); any other held position that is omitted is an error; unheld ones
 * are retired.
 *
 * `activeUnitIds` are the club's active units, after any unit changes.
 */
export function planPositions(
  submitted: readonly SubmittedPosition[],
  existing: readonly ExistingPosition[],
  activeUnitIds: readonly string[],
): PositionPlanResult {
  const unitIds = new Set(activeUnitIds);
  const seenKeys = new Set<string>();

  // 1. Check each draft on its own.
  for (const draft of submitted) {
    const name = draft.name.trim();
    if (!name) return failPositions('POSITION_NAME_BLANK', draft.name);
    if (draft.unitId !== null && !unitIds.has(draft.unitId)) {
      return failPositions('POSITION_UNIT_UNKNOWN', name);
    }
    const key = positionKey(name, draft.unitId);
    if (seenKeys.has(key))
      return failPositions('POSITION_NAME_DUPLICATE', name);
    seenKeys.add(key);
  }

  // 2. Decide which existing position each draft stands for.
  const matches: (ExistingPosition | undefined)[] = submitted.map(
    () => undefined,
  );
  const claimed = new Set<string>();
  const existingById = new Map(existing.map((p) => [p.id, p]));

  for (const [index, draft] of submitted.entries()) {
    const current = existingById.get(draft.id);
    if (!current) continue;
    if (claimed.has(current.id)) {
      return failPositions('POSITION_ID_DUPLICATE', draft.name.trim());
    }
    claimed.add(current.id);
    matches[index] = current;
  }
  for (const [index, draft] of submitted.entries()) {
    if (matches[index]) continue;
    const key = positionKey(draft.name, draft.unitId);
    const current = existing.find(
      (p) => !claimed.has(p.id) && positionKey(p.name, p.unitId) === key,
    );
    if (!current) continue;
    claimed.add(current.id);
    matches[index] = current;
  }

  // 3. Build the plan.
  const plan: PositionPlan = { create: [], update: [], retire: [] };

  for (const [index, draft] of submitted.entries()) {
    const fields: PositionFields = {
      name: draft.name.trim(),
      unitId: draft.unitId,
      requiredOffice: draft.requiredOffice,
      inVerifiedRoster: draft.inVerifiedRoster,
      accessLevel: draft.accessLevel,
    };
    const current = matches[index];
    if (!current) {
      plan.create.push(fields);
      continue;
    }
    if (
      current.held &&
      (current.accessLevel !== fields.accessLevel ||
        current.unitId !== fields.unitId)
    ) {
      return failPositions('POSITION_IN_USE', fields.name);
    }
    const changed =
      current.name !== fields.name ||
      current.unitId !== fields.unitId ||
      current.requiredOffice !== fields.requiredOffice ||
      current.inVerifiedRoster !== fields.inVerifiedRoster ||
      current.accessLevel !== fields.accessLevel;
    if (changed) plan.update.push({ id: current.id, ...fields });
  }

  for (const current of existing) {
    if (claimed.has(current.id) || current.heldByCaller) continue;
    if (current.held) return failPositions('POSITION_IN_USE', current.name);
    plan.retire.push(current.id);
  }

  return { ok: true, plan };
}
