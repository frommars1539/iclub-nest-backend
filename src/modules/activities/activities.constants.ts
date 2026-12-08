/** YYYY-MM-DD. Whether the day really exists is checked in activities.rules. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** HH:MM on a 24-hour clock. */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ACTIVITY_NAME_MAX = 120;
export const ACTIVITY_LOCATION_MAX = 160;
export const REASON_MAX = 500;
