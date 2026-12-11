import type { ActivityResponse } from '../activities/activities.mapper';
import type { MarkStatus, ParticipationCounts } from './attendance.rules';

/** The frontend's attendance vocabulary. The database uses upper case. */
export type ApiStatus = 'present' | 'absent' | 'excused';

const TO_API: Record<MarkStatus, ApiStatus> = {
  PRESENT: 'present',
  ABSENT: 'absent',
  EXCUSED: 'excused',
};

const TO_DB: Record<ApiStatus, MarkStatus> = {
  present: 'PRESENT',
  absent: 'ABSENT',
  excused: 'EXCUSED',
};

export const toApiStatus = (status: MarkStatus): ApiStatus => TO_API[status];
export const toDbStatus = (status: ApiStatus): MarkStatus => TO_DB[status];

/** What the service hands the mapper: names already resolved from ids. */
export interface MarkSource {
  status: MarkStatus;
  markerName: string;
  markedAt: Date;
  amendments: {
    previousStatus: MarkStatus;
    newStatus: MarkStatus;
    byName: string;
    at: Date;
    reason: string;
  }[];
}

export interface RegisterMemberSource {
  id: string;
  memberNumber: string | null;
  fullName: string;
  unitId: string | null;
  mark: MarkSource | null;
}

export interface MarkResponse {
  status: ApiStatus;
  by: string;
  at: string;
}

export interface AmendmentResponse {
  previousStatus: ApiStatus;
  newStatus: ApiStatus;
  by: string;
  at: string;
  reason: string;
}

export interface RegisterRowResponse {
  memberId: string;
  memberNumber: string;
  fullName: string;
  unitId: string | null;
  mark: MarkResponse | null;
  canMark: boolean;
  amendments: AmendmentResponse[];
}

export interface RegisterResponse {
  activity: ActivityResponse;
  rows: RegisterRowResponse[];
  markingOpen: boolean;
  ended: boolean;
  closed: boolean;
}

export interface ParticipationRowResponse {
  memberId: string;
  memberNumber: string;
  fullName: string;
  inScope: number;
  present: number;
  excused: number;
  absent: number;
  unmarked: number;
  rate: number | null;
}

export function toMarkResponse(mark: {
  status: MarkStatus;
  markerName: string;
  markedAt: Date;
}): MarkResponse {
  return {
    status: toApiStatus(mark.status),
    by: mark.markerName,
    at: mark.markedAt.toISOString(),
  };
}

export function toRegisterRow(
  member: RegisterMemberSource,
  canMark: boolean,
): RegisterRowResponse {
  return {
    memberId: member.id,
    memberNumber: member.memberNumber ?? '',
    fullName: member.fullName,
    unitId: member.unitId,
    mark: member.mark ? toMarkResponse(member.mark) : null,
    canMark,
    amendments: (member.mark?.amendments ?? []).map((a) => ({
      previousStatus: toApiStatus(a.previousStatus),
      newStatus: toApiStatus(a.newStatus),
      by: a.byName,
      at: a.at.toISOString(),
      reason: a.reason,
    })),
  };
}

export function toParticipationRow(
  member: { id: string; memberNumber: string | null; fullName: string },
  counts: ParticipationCounts,
): ParticipationRowResponse {
  return {
    memberId: member.id,
    memberNumber: member.memberNumber ?? '',
    fullName: member.fullName,
    inScope: counts.inScope,
    present: counts.present,
    excused: counts.excused,
    absent: counts.absent,
    unmarked: counts.unmarked,
    rate: counts.rate,
  };
}
