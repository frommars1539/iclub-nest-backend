import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ACCESS_LEVELS } from '../../access/permissions';
import type { ApiMembershipSource } from '../club-setup.rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** The only values the wizard may send. The database's OPEN is deliberately absent. */
const MEMBERSHIP_SOURCES: readonly ApiMembershipSource[] = [
  'import_roster',
  'officer_added',
];

/** A generous ceiling so one request cannot carry thousands of rows. */
const MAX_ROWS = 50;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class UnitDraftDto {
  /** Chosen by the browser; the backend only uses it to recognise its own units. */
  @IsString()
  @MaxLength(64)
  id: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;
}

export class PositionDraftDto {
  @IsString()
  @MaxLength(64)
  id: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  /** Required, but null means "whole club". */
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(64)
  unitId: string | null;

  @IsBoolean()
  requiredOffice: boolean;

  @IsBoolean()
  inVerifiedRoster: boolean;

  @IsIn(ACCESS_LEVELS)
  accessLevel: string;
}

export class TermDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @Matches(DATE_ONLY, { message: 'startDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  startDate: string;

  @Matches(DATE_ONLY, { message: 'endDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  endDate: string;
}

/**
 * The setup wizard's save. Every field is optional because each step saves
 * its own part. Nothing else is accepted: the global pipe rejects unknown
 * properties, so setupStatus, shortCode or a clubId in the body get a 400.
 */
export class UpdateClubDto {
  /** An empty string clears it. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  institution?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ROWS)
  @ValidateNested({ each: true })
  @Type(() => UnitDraftDto)
  units?: UnitDraftDto[];

  @IsOptional()
  @IsIn(MEMBERSHIP_SOURCES)
  membershipSource?: ApiMembershipSource;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ROWS)
  @ValidateNested({ each: true })
  @Type(() => PositionDraftDto)
  positions?: PositionDraftDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TermDto)
  term?: TermDto;
}
