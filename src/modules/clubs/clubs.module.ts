import { Module } from '@nestjs/common';
import { ClubSetupService } from './club-setup.service';
import { ClubsController } from './clubs.controller';
import { ClubsService } from './clubs.service';

@Module({
  controllers: [ClubsController],
  providers: [ClubsService, ClubSetupService],
  exports: [ClubsService],
})
export class ClubsModule {}
