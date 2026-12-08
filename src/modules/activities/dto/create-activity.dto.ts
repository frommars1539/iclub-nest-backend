import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  ACTIVITY_LOCATION_MAX,
  ACTIVITY_NAME_MAX,
  DAY_PATTERN,
  TIME_PATTERN,
} from '../activities.constants';

export const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateActivityDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ACTIVITY_NAME_MAX)
  name!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ACTIVITY_LOCATION_MAX)
  location!: string;

  @Matches(DAY_PATTERN)
  date!: string;

  @Matches(TIME_PATTERN)
  startTime!: string;

  @Matches(TIME_PATTERN)
  endTime!: string;

  /** null or missing = the whole club. The form sends '' for "Whole club". */
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID()
  unitId?: string | null;
}
