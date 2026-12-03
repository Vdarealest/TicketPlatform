import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ModerationService } from './moderation.service';
import { BannedWordsService } from './banned-words.service';
import { BannedWordsController } from './banned-words.controller';
import { BannedWord } from './entities/banned-word.entity';
import { User } from '../users/entities/user.entity';

@Module({
  // User: AdminGuard looks up the caller's role.
  imports: [TypeOrmModule.forFeature([BannedWord, User])],
  controllers: [BannedWordsController],
  providers: [ModerationService, BannedWordsService],
  exports: [ModerationService, BannedWordsService],
})
export class ModerationModule {}
