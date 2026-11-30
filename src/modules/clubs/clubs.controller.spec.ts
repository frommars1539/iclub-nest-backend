import { jest } from '@jest/globals';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AuthUser } from '../auth/auth-user';
import { ClubSetupService, type SetupActor } from './club-setup.service';
import { ClubsController } from './clubs.controller';
import type { ClubsService } from './clubs.service';
import type { UpdateClubDto } from './dto/update-club.dto';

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

function setup() {
  const setupService = {
    updateClub: jest.fn(
      async (_actor: SetupActor, _dto: UpdateClubDto) => ({}),
    ),
    completeClub: jest.fn(async (_actor: SetupActor) => ({})),
  };
  const controller = new ClubsController(
    {} as ClubsService,
    setupService as unknown as ClubSetupService,
  );
  return { setupService, controller };
}

describe('ClubsController setup routes', () => {
  it('saves setup for the signed-in user, taking the club from the user', async () => {
    const { setupService, controller } = setup();
    const dto = { institution: 'Kabarak University' } as UpdateClubDto;

    await controller.update(user(), dto);

    expect(setupService.updateClub).toHaveBeenCalledWith(
      { accountId: 'acc1', clubId: 'club1', memberId: 'mem1' },
      dto,
    );
  });

  it('completes setup for the signed-in user', async () => {
    const { setupService, controller } = setup();

    await controller.complete(user());

    expect(setupService.completeClub).toHaveBeenCalledWith({
      accountId: 'acc1',
      clubId: 'club1',
      memberId: 'mem1',
    });
  });

  it('refuses a user with no club, without calling the service', () => {
    const { setupService, controller } = setup();

    expect(() =>
      controller.update(
        user({ clubId: null, memberId: null }),
        {} as UpdateClubDto,
      ),
    ).toThrow(expect.objectContaining({ code: ErrorCode.FORBIDDEN }));
    expect(setupService.updateClub).not.toHaveBeenCalled();
  });
});
