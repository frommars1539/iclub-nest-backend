import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ClubsModule } from '../clubs/clubs.module';
import { UsersController } from './users.controller';

@Module({
  imports: [ClubsModule, AccessModule],
  controllers: [UsersController],
})
export class UsersModule {}
