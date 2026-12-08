import { PERMISSIONS, permissionsFor } from './permissions';

const ALL_LEVELS = [
  'administrator',
  'coordinator',
  'officeholder',
  'treasurer',
  'patron',
  'viewer',
];

const levelsWith = (permission: (typeof PERMISSIONS)[number]) =>
  ALL_LEVELS.filter((level) => permissionsFor([level]).includes(permission));

describe('permissionsFor', () => {
  it('gives an administrator every permission', () => {
    expect(permissionsFor(['administrator']).sort()).toEqual(
      [...PERMISSIONS].sort(),
    );
  });

  it('unions several offices without duplicates', () => {
    const granted = permissionsFor(['treasurer', 'patron']);
    expect(granted.sort()).toEqual([
      'finance.post',
      'finance.view',
      'members.view',
    ]);
  });

  it('lets every level read the roster', () => {
    expect(levelsWith('members.view')).toEqual(ALL_LEVELS);
  });

  it('lets only the administrator, coordinator and officeholder change the roster', () => {
    expect(levelsWith('members.manage')).toEqual([
      'administrator',
      'coordinator',
      'officeholder',
    ]);
  });

  it('lets only the administrator, coordinator and officeholder run activities and attendance', () => {
    const expected = ['administrator', 'coordinator', 'officeholder'];
    expect(levelsWith('activities.manage')).toEqual(expected);
    expect(levelsWith('attendance.record')).toEqual(expected);
    expect(levelsWith('records.manage')).toEqual(expected);
  });

  it('keeps roster import, club setup and leadership with the administrator only', () => {
    expect(levelsWith('members.import')).toEqual(['administrator']);
    expect(levelsWith('club.manage')).toEqual(['administrator']);
    expect(levelsWith('leadership.manage')).toEqual(['administrator']);
  });

  it('lets only the administrator and treasurer post to the ledger', () => {
    expect(levelsWith('finance.post')).toEqual(['administrator', 'treasurer']);
  });

  it('lets finances be read by the administrator, coordinator, treasurer and patron', () => {
    expect(levelsWith('finance.view')).toEqual([
      'administrator',
      'coordinator',
      'treasurer',
      'patron',
    ]);
  });

  it('gives a coordinator exactly the officeholder permissions plus finance.view', () => {
    expect(permissionsFor(['coordinator']).sort()).toEqual(
      [...permissionsFor(['officeholder']), 'finance.view'].sort(),
    );
  });

  it('gives a viewer the roster and nothing else', () => {
    expect(permissionsFor(['viewer'])).toEqual(['members.view']);
  });

  it('grants nothing for an unrecognised level (fail closed)', () => {
    expect(permissionsFor(['superuser', 'constructor'])).toEqual([]);
  });

  it('grants nothing when no office is held', () => {
    expect(permissionsFor([])).toEqual([]);
  });
});
