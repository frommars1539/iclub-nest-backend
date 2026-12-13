import { levelGrants } from '../access/permissions';

/**
 * Pure rules for leadership: no database, no Nest. The service reads rows,
 * these functions decide.
 */

/** Mirrors the frontend's LeadershipStatus type. */
export type LeadershipStatus = 'verified' | 'vacant' | 'attention';

/**
 * An office with no holder is vacant. A holder who is not ACTIVE leaves the
 * office effectively vacant (access is already withdrawn, TC-021.3), but the
 * appointment row stays, so the row is flagged for review instead.
 */
export function leadershipStatus(
  holder: { status: string } | null,
): LeadershipStatus {
  if (!holder) return 'vacant';
  return holder.status === 'ACTIVE' ? 'verified' : 'attention';
}

/** Appointment basis (IN-021.5). The frontend does not send it yet: default. */
export type ApiBasis = 'elected' | 'appointed' | 'seconded';
export type DbBasis = 'ELECTED' | 'APPOINTED' | 'SECONDED';

export const API_BASES: readonly ApiBasis[] = [
  'elected',
  'appointed',
  'seconded',
];
export const DEFAULT_BASIS: ApiBasis = 'appointed';

const BASIS_TO_DB: Record<ApiBasis, DbBasis> = {
  elected: 'ELECTED',
  appointed: 'APPOINTED',
  seconded: 'SECONDED',
};

export const toDbBasis = (basis: ApiBasis): DbBasis => BASIS_TO_DB[basis];

export interface TermDates {
  id: string;
  startDate: Date;
  endDate: Date;
}

/**
 * The one definition of "an administrator who can act": ACTIVE, with a linked
 * account (so they can sign in), holding an administrator-level office. The
 * caller passes only offices open in a running term. Both the leadership
 * guard and the roster import guard use this, so they cannot disagree.
 */
export function canActAsAdministrator(
  appointment: Pick<
    CurrentAppointment,
    'memberStatus' | 'hasAccount' | 'accessLevel'
  >,
): boolean {
  return (
    appointment.memberStatus === 'ACTIVE' &&
    appointment.hasAccount &&
    levelGrants(appointment.accessLevel, 'club.manage')
  );
}

/**
 * The term running today: start and end dates are both inclusive, and `today`
 * is Nairobi midnight as a UTC date (see nairobiMidnightUtc). Terms should not
 * overlap (AC-020.2); if they ever do, the latest start wins.
 */
export function runningTerm<T extends TermDates>(
  terms: readonly T[],
  today: Date,
): T | null {
  const t = today.getTime();
  const running = terms.filter(
    (term) => term.startDate.getTime() <= t && t <= term.endDate.getTime(),
  );
  if (running.length === 0) return null;
  return running.reduce((best, term) =>
    term.startDate.getTime() > best.startDate.getTime() ? term : best,
  );
}

export type AppointProblem =
  'POSITION_RETIRED' | 'MEMBER_NOT_ACTIVE' | 'POSITION_OCCUPIED';

/**
 * Why an appointment must be refused, or null if it may go ahead. The order
 * matters: a retired position is reported first, then an inactive nominee,
 * then an occupied slot.
 */
export function appointProblem(input: {
  positionRetired: boolean;
  memberStatus: string;
  occupied: boolean;
}): AppointProblem | null {
  if (input.positionRetired) return 'POSITION_RETIRED';
  if (input.memberStatus !== 'ACTIVE') return 'MEMBER_NOT_ACTIVE';
  if (input.occupied) return 'POSITION_OCCUPIED';
  return null;
}

/** The slice of a current appointment that the administrator guard needs. */
/** The slice of a current appointment that the administrator guard needs. */
export interface CurrentAppointment {
  id: string;
  memberStatus: string;
  /** Whether the holder has a linked account, so can actually sign in. */
  hasAccount: boolean;
  accessLevel: string;
}

/**
 * True if ending this appointment would leave the club with no administrator
 * who can act: ACTIVE, with a linked account, holding an administrator-level
 * office in the running term. A holder with no account cannot sign in, so
 * counting them would let the last real administrator lock everyone out.
 * Counting is by appointment, so a member who holds two administrator-level
 * offices keeps access when one of them ends. Ending any office that is not
 * such an administrator office never changes the count.
 */
export function leavesNoAdministrator(
  current: readonly CurrentAppointment[],
  endingId: string,
): boolean {
  const administrators = current.filter(canActAsAdministrator);
  if (!administrators.some((a) => a.id === endingId)) return false;
  return administrators.every((a) => a.id === endingId);
}

/** Member history lines, worded like the frontend mock. */
export const appointedText = (position: string, term: string) =>
  `Appointed ${position}, Term ${term}`;

export const leftOfficeText = (position: string) => `Left office: ${position}`;

/** ERR-021.1: the existing holder is named. */
export const occupiedMessage = (
  holder: string | null,
  position: string,
  term: string,
) =>
  `${holder ?? 'Someone'} already holds ${position} for Term ${term}. Choose a vacant position.`;
