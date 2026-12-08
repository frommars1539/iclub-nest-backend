export const PERMISSIONS = [
  'club.manage',
  'members.view',
  'members.manage',
  'members.import',
  'leadership.manage',
  'activities.manage',
  'attendance.record',
  'finance.view',
  'finance.post',
  'records.manage',
  'handover.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ACCESS_LEVELS = [
  'administrator',
  'coordinator',
  'officeholder',
  'treasurer',
  'patron',
  'viewer',
] as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/**
 * PROVISIONAL: mirrors the frontend's src/lib/permissions.ts; the team must
 * approve it. Every office can read the roster (members.view).
 *
 * - administrator: everything.
 * - coordinator: what an officeholder can do, plus reading finances. For
 *   club-wide officers such as a Secretary. It cannot post to the ledger,
 *   appoint leaders, import a roster or change club setup.
 * - officeholder: runs the roster, activities, attendance and records. With a
 *   unit on the position it acts only inside that unit (see unit-scope.rules).
 * - treasurer: reads and posts finances.
 * - patron: read-only, including finances.
 * - viewer: reads the roster only (for example a publicity officer).
 */
export const LEVEL_PERMISSIONS: Record<AccessLevel, readonly Permission[]> = {
  administrator: PERMISSIONS,
  coordinator: [
    'members.view',
    'members.manage',
    'activities.manage',
    'attendance.record',
    'records.manage',
    'finance.view',
  ],
  officeholder: [
    'members.view',
    'members.manage',
    'activities.manage',
    'attendance.record',
    'records.manage',
  ],
  treasurer: ['members.view', 'finance.view', 'finance.post'],
  patron: ['members.view', 'finance.view'],
  viewer: ['members.view'],
};

const isAccessLevel = (value: string): value is AccessLevel =>
  (ACCESS_LEVELS as readonly string[]).includes(value);

/**
 * The union of what each access level grants. `Position.accessLevel` is a
 * free-text column, so an unrecognised value grants nothing: fail closed.
 */
export function permissionsFor(levels: readonly string[]): Permission[] {
  const granted = new Set<Permission>();
  for (const level of levels) {
    if (!isAccessLevel(level)) continue;
    for (const permission of LEVEL_PERMISSIONS[level]) granted.add(permission);
  }
  return [...granted];
}

/** True when this access level grants the permission. An unknown level grants nothing. */
export function levelGrants(level: string, permission: Permission): boolean {
  return isAccessLevel(level) && LEVEL_PERMISSIONS[level].includes(permission);
}
