import { levelGrants } from '../access/permissions';

/**
 * Kenya has no daylight saving, so Nairobi is always UTC+3. That lets us
 * convert the frontend's plain date and times without a time zone library.
 */
export const NAIROBI_OFFSET_MINUTES = 180;
const MINUTE_MS = 60_000;

export type ScheduleProblem = 'INVALID_DATE' | 'END_NOT_AFTER_START';

export type ScheduleResult =
  | { ok: true; startsAt: Date; endsAt: Date }
  | { ok: false; problem: ScheduleProblem };

/** The instant at which `time` on `date` happens in Nairobi, or null if either is not real. */
function nairobiInstant(date: string, time: string): Date | null {
  const day = new Date(`${date}T00:00:00.000Z`);
  // 2026-02-31 parses to March 3rd, so compare the day back to catch it.
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    return null;
  }
  const [hours, minutes] = time.split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
  return new Date(
    day.getTime() + (hours * 60 + minutes - NAIROBI_OFFSET_MINUTES) * MINUTE_MS,
  );
}

/** Turns the frontend's date and two times into the UTC instants we store. */
export function planSchedule(
  date: string,
  startTime: string,
  endTime: string,
): ScheduleResult {
  const startsAt = nairobiInstant(date, startTime);
  const endsAt = nairobiInstant(date, endTime);
  if (!startsAt || !endsAt) return { ok: false, problem: 'INVALID_DATE' };
  if (endsAt.getTime() <= startsAt.getTime()) {
    return { ok: false, problem: 'END_NOT_AFTER_START' };
  }
  return { ok: true, startsAt, endsAt };
}

/** The Nairobi date (YYYY-MM-DD) and time (HH:MM) of a stored instant. */
export function toNairobiParts(instant: Date): { date: string; time: string } {
  const local = new Date(
    instant.getTime() + NAIROBI_OFFSET_MINUTES * MINUTE_MS,
  );
  const iso = local.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** A held office, reduced to what choosing the responsible office needs. */
export interface HeldActivityOffice {
  positionId: string;
  accessLevel: string;
  unitId: string | null;
}

/**
 * Which of the caller's offices is recorded as responsible for an activity.
 * The frontend never asks, but the table requires one. Only offices whose
 * level can manage activities count. For a unit activity, an office in that
 * unit wins; otherwise a club-wide office (or the administrator) is used.
 * Ties are broken by position id so the choice is stable.
 */
export function pickResponsiblePosition(
  offices: readonly HeldActivityOffice[],
  activityUnitId: string | null,
): string | null {
  const eligible = offices
    .filter((office) => levelGrants(office.accessLevel, 'activities.manage'))
    .sort((a, b) => a.positionId.localeCompare(b.positionId));

  if (activityUnitId !== null) {
    const inUnit = eligible.find(
      (office) =>
        office.accessLevel !== 'administrator' &&
        office.unitId === activityUnitId,
    );
    if (inUnit) return inUnit.positionId;
  }
  const clubWide = eligible.find(
    (office) =>
      office.accessLevel === 'administrator' || office.unitId === null,
  );
  return clubWide?.positionId ?? null;
}

/* ---------------------- history wording (from the mock) ---------------------- */

export const SCHEDULED_TEXT = 'Scheduled';

export const cancelledText = (reason: string) => `Cancelled. Reason: ${reason}`;

export const describeSlot = (
  date: string,
  startTime: string,
  endTime: string,
) => `${date} ${startTime}–${endTime}`;

export const rescheduledText = (was: string, reason: string) =>
  `Rescheduled from ${was}. Reason: ${reason}`;
