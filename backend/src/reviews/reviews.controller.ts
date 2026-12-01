import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ReviewsService } from './reviews.service';
import type { AuthRequest } from '../auth/auth-request';
import { CreateReviewDto } from './dto/create-review.dto';

@Controller('reviews')
export class ReviewsController {
  constructor(private reviewsService: ReviewsService) {}

  @Get('event/:eventId')
  getByEvent(@Param('eventId', ParseIntPipe) eventId: number) {
    return this.reviewsService.getByEvent(eventId);
  }

  @Post('event/:eventId')
  @UseGuards(JwtAuthGuard)
  create(
    @Param('eventId', ParseIntPipe) eventId: number,
    @Req() req: AuthRequest,
    @Body() body: CreateReviewDto,
  ) {
    return this.reviewsService.create(
      req.user.userId,
      eventId,
      body.rating,
      body.comment,
    );
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  delete(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) {
    return this.reviewsService.delete(id, req.user.userId);
  }
}
