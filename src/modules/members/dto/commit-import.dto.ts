import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CommitImportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  reportId!: string;

  /** Decisions keyed by row number. Checked by parseResolutions in the service. */
  @IsOptional()
  @IsObject()
  resolutions?: Record<string, unknown>;
}
