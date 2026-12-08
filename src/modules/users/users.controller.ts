import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { AccessService } from '../access/access.service';
import { NO_SCOPE } from '../access/unit-scope.rules';
import type { AuthUser } from '../auth/auth-user';
import { ClubsService } from '../clubs/clubs.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly clubs: ClubsService,
    private readonly access: AccessService,
  ) {}

  /**
   * The signed-in user plus their club, shaped like the frontend's `User`.
   * `club` is left out for an account that has not created one yet.
   * `activityScope` says which units this user may create and change
   * activities for, so the frontend never repeats the unit rule.
   */
  @Get('me')
  async getMe(@CurrentUser() user: AuthUser) {
    const [club, activityScope] = await Promise.all([
      user.clubId ? this.clubs.findClub(user.clubId) : null,
      user.memberId
        ? this.access.unitScopeFor(user.memberId, 'activities.manage')
        : NO_SCOPE,
    ]);
    return { ...user, club: club ?? undefined, activityScope };
  }
}
