import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Review } from './entities/review.entity';
import { Event } from '../events/entities/event.entity';
import { Reservation } from '../reservations/entities/reservation.entity';
import { User } from '../users/entities/user.entity';

import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { ModerationModule } from '../moderation/moderation.module';

@Module({
  imports: [
    // User: AdminGuard on the moderation queue looks up the caller's role.
    TypeOrmModule.forFeature([Review, Event, Reservation, User]),
    ModerationModule,
  ],
  controllers: [ReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
