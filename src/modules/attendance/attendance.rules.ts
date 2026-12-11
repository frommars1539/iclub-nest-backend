/** Marking opens this many minutes before an activity starts. */
export const MARKING_OPENS_MINUTES_BEFORE = 20;

/** A register closes by itself this many days after the activity ends. */
export const REGISTER_CLOSES_AFTER_DAYS = 30;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export type MarkStatus = 'PRESENT' | 'ABSENT' | 'EXCUSED';

export interface ActivityWindow {
  startsAt: Date;
  endsAt: Date;
  status: 'SCHEDULED' | 'CANCELLED';
}

/** An activity plus whether a club-wide office closed its register by hand. */
export interface RegisterActivity extends ActivityWindow {
  attendanceClosedAt: Date | null;
}

/**
 * True only if attendance may be marked at `now`, ignoring closure:
 *  1. a CANCELLED activity can never be marked
 *  2. marking opens MARKING_OPENS_MINUTES_BEFORE minutes before startsAt
 *  3. late marking is allowed here; the register's closure (below) is what
 *     eventually stops it, and changes after endsAt are "amendments"
 */
export function isMarkingOpen(activity: ActivityWindow, now: Date): boolean {
  if (activity.status === 'CANCELLED') {
    return false;
  }

  const opensAt =
    activity.startsAt.getTime() - MARKING_OPENS_MINUTES_BEFORE * MINUTE_MS;

  return now.getTime() >= opensAt;
}

/** A change made after the activity has ended is an amendment (FR-033). */
export function isAmendment(activity: ActivityWindow, now: Date): boolean {
  return now.getTime() > activity.endsAt.getTime();
}

/* -------------------------------- closure --------------------------------- */

export type RegisterClosure = 'MANUAL' | 'EXPIRED';

/**
 * Why a register is closed, or null while it is open. EXPIRED wins over
 * MANUAL: a register past its 30 days is closed for good, so it cannot be
 * "reopened" (it would close again at once). Only a MANUAL closure can be
 * reopened.
 */
export function registerClosure(
  activity: RegisterActivity,
  now: Date,
): RegisterClosure | null {
  const expiresAt =
    activity.endsAt.getTime() + REGISTER_CLOSES_AFTER_DAYS * DAY_MS;
  if (now.getTime() >= expiresAt) return 'EXPIRED';
  return activity.attendanceClosedAt ? 'MANUAL' : null;
}

/* ------------------------------ marking rules ------------------------------ */

export type MarkProblem =
  'CANCELLED' | 'NOT_OPEN' | 'CLOSED' | 'REASON_REQUIRED';

export type MarkDecision =
  | { kind: 'REFUSE'; problem: MarkProblem }
  /** The member already has exactly this mark: write nothing. */
  | { kind: 'UNCHANGED' }
  /** The member has no mark yet (including a late first mark). */
  | { kind: 'CREATE' }
  /** A different status while the activity is still running: just overwrite. */
  | { kind: 'OVERWRITE' }
  /** A change after the end, or by an administrator on a closed register. */
  | { kind: 'AMEND'; reason: string };

export interface MarkInput {
  activity: RegisterActivity;
  /** The member's current mark, or null if they have none. */
  existingStatus: MarkStatus | null;
  newStatus: MarkStatus;
  /** Optional. Required only when the decision turns out to be an amendment. */
  reason: string | null | undefined;
  /** Administrators may still amend a closed register. */
  isAdministrator: boolean;
  now: Date;
}

const refuse = (problem: MarkProblem): MarkDecision => ({
  kind: 'REFUSE',
  problem,
});

/**
 * Decides what a mark request does. Order matters and is part of the
 * contract: cancelled, then not yet open, then closed, then the normal rules.
 */
export function decideMark(input: MarkInput): MarkDecision {
  const { activity, existingStatus, newStatus, isAdministrator, now } = input;
  const reason = input.reason?.trim() || null;

  if (activity.status === 'CANCELLED') return refuse('CANCELLED');
  if (!isMarkingOpen(activity, now)) return refuse('NOT_OPEN');

  if (registerClosure(activity, now)) {
    // Closed: only an administrator may still correct an EXISTING mark, and
    // always with a reason. Adding a brand-new mark means reopening first.
    if (!isAdministrator || existingStatus === null) return refuse('CLOSED');
    if (existingStatus === newStatus) return { kind: 'UNCHANGED' };
    return reason ? { kind: 'AMEND', reason } : refuse('REASON_REQUIRED');
  }

  if (existingStatus === null) return { kind: 'CREATE' };
  if (existingStatus === newStatus) return { kind: 'UNCHANGED' };
  if (!isAmendment(activity, now)) return { kind: 'OVERWRITE' };
  return reason ? { kind: 'AMEND', reason } : refuse('REASON_REQUIRED');
}

/* ------------------------------ participation ------------------------------ */

export interface ParticipationCounts {
  inScope: number;
  present: number;
  absent: number;
  excused: number;
  unmarked: number;
  /** Whole percent, present / (present + absent). Null when neither exists. */
  rate: number | null;
}

/**
 * present / (present + absent), rounded to a whole percent. Excused is left
 * out and unmarked is never counted as absent. Null when there is nothing to
 * divide.
 */
export function attendanceRate(present: number, absent: number): number | null {
  const total = present + absent;
  return total === 0 ? null : Math.round((present / total) * 100);
}

/** Only activities that have started and were not cancelled count (AC-035.3). */
export function countsTowardParticipation(
  activity: { startsAt: Date; status: 'SCHEDULED' | 'CANCELLED' },
  now: Date,
): boolean {
  return (
    activity.status === 'SCHEDULED' &&
    activity.startsAt.getTime() <= now.getTime()
  );
}

/**
 * One member's counts. An activity applies to a member when it is club-wide
 * (no unit) or belongs to the member's own unit. A member with no unit is in
 * scope only for club-wide activities.
 */
export function summariseParticipation(
  memberUnitId: string | null,
  activities: readonly { id: string; unitId: string | null }[],
  statusOf: (activityId: string) => MarkStatus | undefined,
): ParticipationCounts {
  const applicable = activities.filter(
    (activity) => activity.unitId === null || activity.unitId === memberUnitId,
  );

  let present = 0;
  let absent = 0;
  let excused = 0;
  let unmarked = 0;
  for (const activity of applicable) {
    const status = statusOf(activity.id);
    if (status === 'PRESENT') present += 1;
    else if (status === 'ABSENT') absent += 1;
    else if (status === 'EXCUSED') excused += 1;
    else unmarked += 1;
  }

  return {
    inScope: applicable.length,
    present,
    absent,
    excused,
    unmarked,
    rate: attendanceRate(present, absent),
  };
}
