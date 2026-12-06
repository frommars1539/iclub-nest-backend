import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { API_BASES, type ApiBasis } from '../leadership.rules';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** The frontend sends only positionId and memberId; basis is optional. */
export class AppointDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  positionId!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  memberId!: string;

  @IsOptional()
  @IsIn(API_BASES)
  basis?: ApiBasis;
}
