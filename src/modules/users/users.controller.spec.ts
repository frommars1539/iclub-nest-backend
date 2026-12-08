import { jest } from '@jest/globals';
import type { AccessService } from '../access/access.service';
import type { UnitScope } from '../access/unit-scope.rules';
import type { AuthUser } from '../auth/auth-user';
import type { ClubResponse } from '../clubs/club.mapper';
import type { ClubsService } from '../clubs/clubs.service';
import { UsersController } from './users.controller';

const user = (over: Record<string, unknown> = {}) =>
  ({
    id: 'acc1',
    email: 'jeremy@test.local',
    name: 'Jeremy',
    memberId: 'mem1',
    clubId: 'club1',
    permissions: ['club.manage'],
    offices: ['Administrator'],
    ...over,
  }) as unknown as AuthUser;

const CLUB = { id: 'club1', shortCode: 'LISH' } as ClubResponse;
const CLUB_WIDE: UnitScope = { clubWide: true };

function build(club: ClubResponse | null = CLUB, scope: UnitScope = CLUB_WIDE) {
  const findClub = jest.fn(
    async (_clubId: string): Promise<ClubResponse | null> => club,
  );
  const unitScopeFor = jest.fn(
    async (..._args: unknown[]): Promise<UnitScope> => scope,
  );
  const controller = new UsersController(
    { findClub } as unknown as ClubsService,
    { unitScopeFor } as unknown as AccessService,
  );
  return { controller, findClub, unitScopeFor };
}

describe('UsersController.getMe', () => {
  it('returns the user with their club', async () => {
    const { controller, findClub } = build();

    const me = await controller.getMe(user());

    expect(findClub).toHaveBeenCalledWith('club1');
    expect(me).toMatchObject({
      id: 'acc1',
      permissions: ['club.manage'],
      club: CLUB,
    });
  });

  it('returns the scope for managing activities', async () => {
    const { controller, unitScopeFor } = build(CLUB, {
      clubWide: false,
      unitIds: ['u1'],
    });

    const me = await controller.getMe(user());

    expect(unitScopeFor).toHaveBeenCalledWith('mem1', 'activities.manage');
    expect(me.activityScope).toEqual({ clubWide: false, unitIds: ['u1'] });
  });

  it('returns a club-wide scope for a club-wide office', async () => {
    const { controller } = build();
    const me = await controller.getMe(user());
    expect(me.activityScope).toEqual({ clubWide: true });
  });

  it('leaves the club out and grants no scope for an account without one, without querying', async () => {
    const { controller, findClub, unitScopeFor } = build(null);

    const me = await controller.getMe(user({ memberId: null, clubId: null }));

    expect(findClub).not.toHaveBeenCalled();
    expect(unitScopeFor).not.toHaveBeenCalled();
    expect(me.club).toBeUndefined();
    expect(me.activityScope).toEqual({ clubWide: false, unitIds: [] });
  });
});
