import { Transform, type TransformFnParams } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ATTENDANCE_REASON_MAX } from '../attendance.constants';
import type { ApiStatus } from '../attendance.mapper';

const STATUSES: readonly ApiStatus[] = ['present', 'absent', 'excused'];

/** Trims text; a blank reason means "no reason given". */
const blankToNull = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() || null : value;

export class MarkAttendanceDto {
  @IsUUID()
  activityId!: string;

  @IsUUID()
  memberId!: string;

  @IsIn(STATUSES)
  status!: ApiStatus;

  /** Needed only when this mark corrects an existing one after the activity ended. */
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(ATTENDANCE_REASON_MAX)
  reason?: string | null;
}
