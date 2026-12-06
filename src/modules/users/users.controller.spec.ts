import { jest } from '@jest/globals';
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

describe('UsersController.getMe', () => {
  it('returns the user with their club', async () => {
    const club = { id: 'club1', shortCode: 'LISH' } as ClubResponse;
    const findClub = jest.fn(async (_clubId: string) => club);
    const controller = new UsersController({
      findClub,
    } as unknown as ClubsService);

    const me = await controller.getMe(user());

    expect(findClub).toHaveBeenCalledWith('club1');
    expect(me).toMatchObject({
      id: 'acc1',
      permissions: ['club.manage'],
      club,
    });
  });

  it('leaves the club out for an account without one, without querying', async () => {
    const findClub = jest.fn(async (_clubId: string) => null);
    const controller = new UsersController({
      findClub,
    } as unknown as ClubsService);

    const me = await controller.getMe(user({ memberId: null, clubId: null }));

    expect(findClub).not.toHaveBeenCalled();
    expect(me.club).toBeUndefined();
  });
});
