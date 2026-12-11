import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { AttendanceService, type AttendanceActor } from './attendance.service';
import { ActivityIdDto } from './dto/activity-id.dto';
import { MarkAttendanceDto } from './dto/mark-attendance.dto';

/** Who is acting, taken from the signed-in user and nothing else. */
function attendanceActor(user: AuthUser): AttendanceActor {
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
    isAdministrator: user.permissions.includes('club.manage'),
  };
}

@ApiTags('attendance')
@ApiBearerAuth()
@Controller()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  /** The register of one activity. Anyone who can read the roster can read it. */
  @Get('attendance')
  @RequirePermission('members.view')
  register(@CurrentUser() user: AuthUser, @Query() query: ActivityIdDto) {
    return this.attendance.register(attendanceActor(user), query.activityId);
  }

  @Post('attendance/mark')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('attendance.record')
  mark(@CurrentUser() user: AuthUser, @Body() dto: MarkAttendanceDto) {
    return this.attendance.mark(attendanceActor(user), dto);
  }

  /** Per-member participation for the running term. */
  @Get('participation')
  @RequirePermission('members.view')
  participation(@CurrentUser() user: AuthUser) {
    return this.attendance.participation(attendanceActor(user));
  }
}
