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
import { ActivitiesService, type ActivitiesActor } from './activities.service';
import { CancelActivityDto } from './dto/cancel-activity.dto';
import { CreateActivityDto } from './dto/create-activity.dto';
import { RescheduleActivityDto } from './dto/reschedule-activity.dto';

/** Who is acting, taken from the signed-in user and nothing else. */
function activitiesActor(user: AuthUser): ActivitiesActor {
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

@ApiTags('activities')
@ApiBearerAuth()
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  /** Every activity of the club. Anyone who can read the roster can read these. */
  @Get()
  @RequirePermission('members.view')
  list(@CurrentUser() user: AuthUser) {
    return this.activities.list(activitiesActor(user));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('activities.manage')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateActivityDto) {
    return this.activities.create(activitiesActor(user), dto);
  }

  @Post('reschedule')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('activities.manage')
  reschedule(
    @CurrentUser() user: AuthUser,
    @Body() dto: RescheduleActivityDto,
  ) {
    return this.activities.reschedule(activitiesActor(user), dto);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('activities.manage')
  cancel(@CurrentUser() user: AuthUser, @Body() dto: CancelActivityDto) {
    return this.activities.cancel(activitiesActor(user), dto);
  }
}
