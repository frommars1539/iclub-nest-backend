import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { ClubSetupService, type SetupActor } from './club-setup.service';
import { ClubsService } from './clubs.service';
import { CreateClubDto } from './dto/create-club.dto';
import { UpdateClubDto } from './dto/update-club.dto';

/**
 * Who is saving setup, taken from the signed-in user and nothing else.
 * club.manage already implies a club and a member; this is the second line
 * of defence, and it narrows the types.
 */
function setupActor(user: AuthUser): SetupActor {
  if (!user.clubId || !user.memberId) {
    throw new DomainException(
      ErrorCode.FORBIDDEN,
      'You do not belong to a club.',
      HttpStatus.FORBIDDEN,
    );
  }
  return { accountId: user.id, clubId: user.clubId, memberId: user.memberId };
}

@ApiTags('clubs')
@ApiBearerAuth()
@Controller('clubs')
export class ClubsController {
  constructor(
    private readonly clubs: ClubsService,
    private readonly setup: ClubSetupService,
  ) {}

  /** Any signed-in account without a club may register one. */
  @Post()
  create(@CurrentUser('id') accountId: string, @Body() dto: CreateClubDto) {
    return this.clubs.createClub(accountId, dto);
  }

  /** Saves wizard steps for the caller's own club. */
  @Patch('current')
  @RequirePermission('club.manage')
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateClubDto) {
    return this.setup.updateClub(setupActor(user), dto);
  }

  /** Marks setup complete (200, like the mock, not 201). */
  @Post('current/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('club.manage')
  complete(@CurrentUser() user: AuthUser) {
    return this.setup.completeClub(setupActor(user));
  }
}
