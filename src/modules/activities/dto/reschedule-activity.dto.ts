import { Transform } from 'class-transformer';
import {
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { DAY_PATTERN, REASON_MAX, TIME_PATTERN } from '../activities.constants';
import { trim } from './create-activity.dto';

export class RescheduleActivityDto {
  @IsUUID()
  id!: string;

  @Matches(DAY_PATTERN)
  date!: string;

  @Matches(TIME_PATTERN)
  startTime!: string;

  @Matches(TIME_PATTERN)
  endTime!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(REASON_MAX)
  reason!: string;
}
