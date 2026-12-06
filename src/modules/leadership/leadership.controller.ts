import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { AppointDto } from './dto/appoint.dto';
import { EndAppointmentDto } from './dto/end-appointment.dto';
import { LeadershipService, type LeadershipActor } from './leadership.service';

/**
 * Who is acting, taken from the signed-in user and nothing else. The
 * permission already implies a club and a member; this is the second line of
 * defence, and it narrows the types.
 */
function leadershipActor(user: AuthUser): LeadershipActor {
  if (!user.clubId || !user.memberId) {
    throw new DomainException(
      ErrorCode.FORBIDDEN,
      'You do not belong to a club.',
      HttpStatus.FORBIDDEN,
    );
  }
  return {
    accountId: user.id,
    memberId: user.memberId,
    clubId: user.clubId,
    name: user.name,
  };
}

@ApiTags('leadership')
@ApiBearerAuth()
@Controller('leadership')
export class LeadershipController {
  constructor(private readonly leadership: LeadershipService) {}

  /** Every live position with its current holder. */
  @Get()
  @RequirePermission('members.view')
  list(@CurrentUser() user: AuthUser) {
    return this.leadership.list(user.clubId);
  }

  @Post('appoint')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('leadership.manage')
  appoint(@CurrentUser() user: AuthUser, @Body() dto: AppointDto) {
    return this.leadership.appoint(leadershipActor(user), dto);
  }

  @Post('end')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('leadership.manage')
  end(@CurrentUser() user: AuthUser, @Body() dto: EndAppointmentDto) {
    return this.leadership.end(leadershipActor(user), dto);
  }
}
