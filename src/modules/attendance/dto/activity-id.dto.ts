import { IsUUID } from 'class-validator';

export class ActivityIdDto {
  @IsUUID()
  activityId!: string;
}
