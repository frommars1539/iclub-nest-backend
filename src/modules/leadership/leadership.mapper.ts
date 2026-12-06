import { leadershipStatus, type LeadershipStatus } from './leadership.rules';

/** Mirrors the frontend's LeadershipRow type. */
export type LeadershipRowResponse = {
  positionId: string;
  positionName: string;
  unitId: string | null;
  requiredOffice: boolean;
  inVerifiedRoster: boolean;
  status: LeadershipStatus;
  holder: { memberId: string; fullName: string; memberNumber: string } | null;
  hasAccount: boolean;
};

/** Mirrors the frontend's Appointment type. Dates are full ISO timestamps. */
export type AppointmentResponse = {
  id: string;
  positionId: string;
  memberId: string;
  termName: string;
  appointedAt: string;
  appointedBy: string;
  endedAt?: string;
};

export interface LeadershipPositionRow {
  id: string;
  name: string;
  unitId: string | null;
  requiredOffice: boolean;
  inVerifiedRoster: boolean;
}

export interface CurrentHolderRow {
  positionId: string;
  member: {
    id: string;
    fullName: string;
    memberNumber: string | null;
    status: string;
    account: { id: string } | null;
  };
}

/**
 * One row per live position, in the order given. Built field by field so a
 * new column never leaks into the response by accident.
 */
export function toLeadershipRows(
  positions: readonly LeadershipPositionRow[],
  holders: readonly CurrentHolderRow[],
): LeadershipRowResponse[] {
  const byPosition = new Map<string, CurrentHolderRow['member']>();
  for (const holder of holders) {
    if (!byPosition.has(holder.positionId)) {
      byPosition.set(holder.positionId, holder.member);
    }
  }

  return positions.map((position) => {
    const member = byPosition.get(position.id) ?? null;
    return {
      positionId: position.id,
      positionName: position.name,
      unitId: position.unitId,
      requiredOffice: position.requiredOffice,
      inVerifiedRoster: position.inVerifiedRoster,
      status: leadershipStatus(member),
      holder: member
        ? {
            memberId: member.id,
            fullName: member.fullName,
            memberNumber: member.memberNumber ?? '',
          }
        : null,
      hasAccount: member ? member.account !== null : false,
    };
  });
}

export function toAppointmentResponse(row: {
  id: string;
  positionId: string;
  memberId: string;
  termName: string;
  appointedAt: Date;
  appointedBy: string;
  endedAt: Date | null;
}): AppointmentResponse {
  return {
    id: row.id,
    positionId: row.positionId,
    memberId: row.memberId,
    termName: row.termName,
    appointedAt: row.appointedAt.toISOString(),
    appointedBy: row.appointedBy,
    ...(row.endedAt ? { endedAt: row.endedAt.toISOString() } : {}),
  };
}
