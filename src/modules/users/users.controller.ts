import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../auth/auth-user';
import { ClubsService } from '../clubs/clubs.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly clubs: ClubsService) {}

  /**
   * The signed-in user plus their club, shaped like the frontend's `User`.
   * `club` is left out for an account that has not created one yet.
   */
  @Get('me')
  async getMe(@CurrentUser() user: AuthUser) {
    const club = user.clubId ? await this.clubs.findClub(user.clubId) : null;
    return { ...user, club: club ?? undefined };
  }
}
