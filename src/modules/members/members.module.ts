import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';
import { RosterImportController } from './roster-import.controller';
import { RosterImportService } from './roster-import.service';

@Module({
  imports: [AccessModule],
  controllers: [MembersController, RosterImportController],
  providers: [MembersService, RosterImportService],
})
export class MembersModule {}
