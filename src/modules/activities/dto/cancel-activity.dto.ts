import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { REASON_MAX } from '../activities.constants';
import { trim } from './create-activity.dto';

export class CancelActivityDto {
  @IsUUID()
  id!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(REASON_MAX)
  reason!: string;
}
