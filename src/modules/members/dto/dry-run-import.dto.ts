import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_IMPORT_ROWS } from '../roster-import.rules';

/** One roster row as the wizard sends it. Blank cells are allowed: the dry run reports them. */
export class ImportRowDto {
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  rowNumber!: number;

  @IsString()
  @MaxLength(50)
  memberNumber!: string;

  @IsString()
  @MaxLength(200)
  fullName!: string;

  @IsString()
  @MaxLength(100)
  unit!: string;
}

export class DryRunImportDto {
  @IsArray()
  @ArrayMaxSize(MAX_IMPORT_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows!: ImportRowDto[];
}
