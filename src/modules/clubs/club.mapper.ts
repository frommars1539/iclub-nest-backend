import { nairobiMidnightUtc } from '../../common/nairobi-date';
import type { Prisma } from '../../generated/prisma/client';
import {
  toApiMembershipSource,
  type ApiMembershipSource,
  type DbMembershipSource,
} from './club-setup.rules';

/** Active units and non-retired positions only: the wizard never sees the rest. */
export const CLUB_SELECT = {
  id: true,
  name: true,
  shortCode: true,
  purpose: true,
  foundingDate: true,
  institution: true,
  membershipSource: true,
  setupStatus: true,
  units: {
    where: { active: true },
    select: { id: true, name: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  },
  positions: {
    where: { retired: false },
    select: {
      id: true,
      name: true,
      unitId: true,
      requiredOffice: true,
      inVerifiedRoster: true,
      accessLevel: true,
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  },
  terms: {
    select: { name: true, startDate: true, endDate: true },
    orderBy: { startDate: 'desc' },
  },
} satisfies Prisma.ClubSelect;

export type PositionRow = {
  id: string;
  name: string;
  unitId: string | null;
  requiredOffice: boolean;
  inVerifiedRoster: boolean;
  accessLevel: string;
};

export type ClubRow = {
  id: string;
  name: string;
  shortCode: string;
  purpose: string | null;
  foundingDate: Date | null;
  institution: string | null;
  membershipSource: DbMembershipSource | null;
  setupStatus: string;
  units: { id: string; name: string }[];
  positions: PositionRow[];
  terms: { name: string; startDate: Date; endDate: Date }[];
};

/** Mirrors the frontend's `Club` type (src/types/index.ts). */
export type ClubResponse = {
  id: string;
  name: string;
  shortCode: string;
  purpose: string;
  foundingDate: string;
  institution?: string;
  units: { id: string; name: string }[];
  membershipSource?: ApiMembershipSource;
  positions: PositionRow[];
  term?: { name: string; startDate: string; endDate: string };
  setupStatus: string;
};

const toDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The term to show: the one running today (Nairobi); if none is, the one with
 * the latest start date. During setup a club has exactly one term.
 */
function pickTerm(terms: ClubRow['terms'], now: Date) {
  const today = nairobiMidnightUtc(now).getTime();
  const newestFirst = [...terms].sort(
    (a, b) => b.startDate.getTime() - a.startDate.getTime(),
  );
  return (
    newestFirst.find(
      (t) => t.startDate.getTime() <= today && today <= t.endDate.getTime(),
    ) ?? newestFirst[0]
  );
}

/** Built field by field on purpose: a new column never leaks into responses by accident. */
export function toClubResponse(row: ClubRow, now = new Date()): ClubResponse {
  const term = pickTerm(row.terms, now);
  return {
    id: row.id,
    name: row.name,
    shortCode: row.shortCode,
    purpose: row.purpose ?? '',
    foundingDate: row.foundingDate ? toDay(row.foundingDate) : '',
    institution: row.institution ?? undefined,
    units: row.units.map((unit) => ({ id: unit.id, name: unit.name })),
    membershipSource: toApiMembershipSource(row.membershipSource),
    positions: row.positions.map((position) => ({
      id: position.id,
      name: position.name,
      unitId: position.unitId,
      requiredOffice: position.requiredOffice,
      inVerifiedRoster: position.inVerifiedRoster,
      accessLevel: position.accessLevel,
    })),
    term: term
      ? {
          name: term.name,
          startDate: toDay(term.startDate),
          endDate: toDay(term.endDate),
        }
      : undefined,
    setupStatus: row.setupStatus,
  };
}
