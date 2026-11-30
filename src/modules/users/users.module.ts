import { Module } from '@nestjs/common';
import { ClubsModule } from '../clubs/clubs.module';
import { UsersController } from './users.controller';

@Module({
  imports: [ClubsModule],
  controllers: [UsersController],
})
export class UsersModule {}
