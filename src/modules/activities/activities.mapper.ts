import { toNairobiParts } from './activities.rules';

export interface ActivityRow {
  id: string;
  name: string;
  startsAt: Date;
  endsAt: Date;
  location: string | null;
  unitId: string | null;
  status: 'SCHEDULED' | 'CANCELLED';
  cancelReason: string | null;
  events: { id: string; at: Date; actor: string; text: string }[];
}

/** Shaped like the frontend's Activity, plus `canEdit` so it never repeats scope logic. */
export interface ActivityResponse {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  unitId: string | null;
  status: 'scheduled' | 'cancelled';
  cancelReason?: string;
  canEdit: boolean;
  history: { id: string; at: string; by: string; text: string }[];
}

export function toActivityResponse(
  row: ActivityRow,
  canEdit: boolean,
): ActivityResponse {
  const start = toNairobiParts(row.startsAt);
  const end = toNairobiParts(row.endsAt);
  return {
    id: row.id,
    name: row.name,
    date: start.date,
    startTime: start.time,
    endTime: end.time,
    location: row.location ?? '',
    unitId: row.unitId,
    status: row.status === 'CANCELLED' ? 'cancelled' : 'scheduled',
    ...(row.cancelReason ? { cancelReason: row.cancelReason } : {}),
    canEdit,
    history: row.events.map((event) => ({
      id: event.id,
      at: event.at.toISOString(),
      by: event.actor,
      text: event.text,
    })),
  };
}
