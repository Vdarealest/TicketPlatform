import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  ParseIntPipe,
  BadRequestException,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { AdminGuard } from '../auth/guards/admin.guard';
import { ReviewsService } from './reviews.service';
import type { AuthRequest, OptionalAuthRequest } from '../auth/auth-request';
import { CreateReviewDto, SetReviewStatusDto } from './dto/create-review.dto';
import type { ReviewStatus } from './entities/review.entity';

const STATUSES: ReviewStatus[] = ['APPROVED', 'PENDING', 'REJECTED'];

@Controller('reviews')
export class ReviewsController {
  constructor(private reviewsService: ReviewsService) {}

  // ── Admin moderation queue (declared before ':id' routes) ──

  @Get('admin')
  @UseGuards(JwtAuthGuard, AdminGuard)
  listForAdmin(@Query('status') status?: string) {
    if (status && !STATUSES.includes(status as ReviewStatus)) {
      throw new BadRequestException('Trạng thái không hợp lệ.');
    }
    return this.reviewsService.listForAdmin(status as ReviewStatus | undefined);
  }

  @Get('admin/pending-count')
  @UseGuards(JwtAuthGuard, AdminGuard)
  pendingCount() {
    return this.reviewsService.countPending();
  }

  /** Check every shown or waiting review again, after words were added. */
  @Post('admin/rescan')
  @UseGuards(JwtAuthGuard, AdminGuard)
  rescan() {
    return this.reviewsService.rescan();
  }

  @Patch('admin/:id')
  @UseGuards(JwtAuthGuard, AdminGuard)
  setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SetReviewStatusDto,
  ) {
    return this.reviewsService.setStatus(id, body.status);
  }

  // ── Public ──

  @Get('event/:eventId')
  @UseGuards(OptionalJwtAuthGuard)
  getByEvent(
    @Param('eventId', ParseIntPipe) eventId: number,
    @Req() req: OptionalAuthRequest,
  ) {
    return this.reviewsService.getByEvent(eventId, req.user?.userId ?? null);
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

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: AuthRequest,
    @Body() body: CreateReviewDto,
  ) {
    return this.reviewsService.update(
      id,
      req.user.userId,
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
