import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { Review, ReviewStatus } from './entities/review.entity';
import { Event } from '../events/entities/event.entity';
import { Reservation } from '../reservations/entities/reservation.entity';
import { User } from '../users/entities/user.entity';
import { ModerationService } from '../moderation/moderation.service';

/**
 * The name shown next to a review. Reviews are public, so this never reveals
 * the email address. Accounts made before a name was required may have none:
 * they get the start and end of the email's local part, the rest masked
 * ("tester.user@…" → "t******r"), the way shops show buyers' names.
 */
export function publicName(
  user: Pick<User, 'id' | 'name'> & { email?: string | null },
): string {
  const name = user.name?.trim();
  if (name) return name;
  const local = (user.email ?? '').split('@')[0];
  if (local.length >= 2) {
    return `${local[0]}${'*'.repeat(Math.min(local.length - 2, 6) || 1)}${local[local.length - 1]}`;
  }
  return `Khách hàng #${user.id}`;
}

function publicReview(r: Review) {
  return {
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.createdAt,
    user: {
      id: r.user.id,
      name: publicName(r.user),
      avatarUrl: r.user.avatarUrl,
    },
  };
}

/** Checks rating and comment; returns the trimmed comment. */
function validateReview(rating: number, comment: string): string {
  if (rating < 1 || rating > 5 || !Number.isInteger(rating)) {
    throw new BadRequestException('Đánh giá phải từ 1 đến 5 sao.');
  }
  const text = (comment ?? '').trim();
  if (!text) throw new BadRequestException('Vui lòng nhập bình luận.');
  if (text.length > 1000) {
    throw new BadRequestException('Bình luận tối đa 1000 ký tự.');
  }
  return text;
}

@Injectable()
export class ReviewsService {
  constructor(
    @InjectRepository(Review)
    private reviewRepository: Repository<Review>,

    @InjectRepository(Event)
    private eventRepository: Repository<Event>,

    @InjectRepository(Reservation)
    private reservationRepository: Repository<Reservation>,

    private moderation: ModerationService,
  ) {}

  async create(
    userId: number,
    eventId: number,
    rating: number,
    comment: string,
  ) {
    const text = validateReview(rating, comment);

    const event = await this.eventRepository.findOne({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại.');

    if (new Date(event.endTime) > new Date()) {
      throw new BadRequestException(
        'Chỉ có thể đánh giá sau khi sự kiện kết thúc.',
      );
    }

    const hasTicket = await this.reservationRepository.findOne({
      where: {
        user: { id: userId },
        ticket: { event: { id: eventId } },
        status: 'CONFIRMED',
      },
      relations: ['ticket', 'ticket.event'],
    });

    if (!hasTicket) {
      throw new ForbiddenException(
        'Bạn cần có vé đã xác nhận để đánh giá sự kiện này.',
      );
    }

    const existing = await this.reviewRepository.findOne({
      where: { user: { id: userId }, event: { id: eventId } },
    });

    if (existing) {
      throw new BadRequestException('Bạn đã đánh giá sự kiện này rồi.');
    }

    const review = this.reviewRepository.create({
      user: { id: userId },
      event: { id: eventId },
      rating,
      comment: text,
      ...(await this.screen(text)),
    });

    await this.reviewRepository.save(review);

    const saved = await this.reviewRepository.findOneOrFail({
      where: { id: review.id },
      relations: ['user'],
    });
    return { ...publicReview(saved), status: saved.status };
  }

  /**
   * Approved reviews of an event, plus — for a logged-in viewer — their own
   * review whatever its status, so they can see that it is waiting for an
   * admin instead of being offered the form again.
   */
  async getByEvent(eventId: number, viewerId?: number | null) {
    const reviews = await this.reviewRepository.find({
      where: { event: { id: eventId }, status: 'APPROVED' },
      relations: ['user'],
      order: { createdAt: 'DESC' },
    });

    const total = reviews.length;
    const avgRating =
      total > 0 ? reviews.reduce((sum, r) => sum + r.rating, 0) / total : 0;

    const mine = viewerId
      ? await this.reviewRepository.findOne({
          where: { event: { id: eventId }, user: { id: viewerId } },
          relations: ['user'],
        })
      : null;

    return {
      reviews: reviews.map(publicReview),
      total,
      avgRating: Math.round(avgRating * 10) / 10,
      mine: mine ? { ...publicReview(mine), status: mine.status } : null,
    };
  }

  /**
   * The author edits their own review. The new text goes through moderation
   * again, exactly like a new review: it may be published, held for an admin
   * or refused. Editing a held or rejected review is how its author fixes it.
   */
  async update(
    reviewId: number,
    userId: number,
    rating: number,
    comment: string,
  ) {
    const text = validateReview(rating, comment);
    const review = await this.reviewRepository.findOne({
      where: { id: reviewId },
      relations: ['user'],
    });
    if (!review) throw new NotFoundException('Đánh giá không tồn tại.');
    if (review.user.id !== userId) {
      throw new ForbiddenException(
        'Bạn không thể sửa đánh giá của người khác.',
      );
    }

    Object.assign(review, { rating, comment: text }, await this.screen(text));
    await this.reviewRepository.save(review);
    return { ...publicReview(review), status: review.status };
  }

  /**
   * Moderation for a review's text: refuses it outright (nothing is stored)
   * or returns the status and reason to store with it.
   */
  private async screen(text: string) {
    const check = await this.moderation.assess(text);
    if (check.verdict === 'block') {
      throw new BadRequestException(
        'Nhận xét có ngôn từ thô tục, xúc phạm hoặc thù ghét nên không thể đăng. Vui lòng sửa lại.',
      );
    }
    return {
      status: (check.verdict === 'flag'
        ? 'PENDING'
        : 'APPROVED') as ReviewStatus,
      moderationReason: check.reason,
      toxicity: check.toxicity,
    };
  }

  async delete(reviewId: number, userId: number) {
    const review = await this.reviewRepository.findOne({
      where: { id: reviewId },
      relations: ['user'],
    });

    if (!review) throw new NotFoundException('Đánh giá không tồn tại.');
    if (review.user.id !== userId) {
      throw new ForbiddenException(
        'Bạn không thể xoá đánh giá của người khác.',
      );
    }

    await this.reviewRepository.remove(review);
    return { message: 'Đã xoá đánh giá.' };
  }

  // ── Admin ──────────────────────────────────────────────────────────────

  /** Reviews for the admin queue, newest first; all of them when no status. */
  async listForAdmin(status?: ReviewStatus) {
    const rows = await this.reviewRepository.find({
      where: status ? { status } : {},
      relations: ['user', 'event'],
      order: { createdAt: 'DESC' },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      status: r.status,
      moderationReason: r.moderationReason,
      toxicity: r.toxicity,
      createdAt: r.createdAt,
      user: { id: r.user.id, name: publicName(r.user), email: r.user.email },
      event: { id: r.event.id, title: r.event.title },
    }));
  }

  async setStatus(reviewId: number, status: 'APPROVED' | 'REJECTED') {
    const review = await this.reviewRepository.findOne({
      where: { id: reviewId },
    });
    if (!review) throw new NotFoundException('Đánh giá không tồn tại.');
    review.status = status;
    await this.reviewRepository.save(review);
    return { id: review.id, status: review.status };
  }

  /**
   * Runs the word lists again over every review still on show or waiting,
   * after an admin added words: a hit that would now be refused is rejected,
   * one that would be held goes back to the queue. A review an admin already
   * approved for the same reason is left alone.
   */
  async rescan() {
    const rows = await this.reviewRepository.find({
      where: { status: In(['APPROVED', 'PENDING'] as ReviewStatus[]) },
    });
    let rejected = 0;
    let held = 0;
    for (const r of rows) {
      const check = await this.moderation.assessWords(r.comment ?? '');
      if (check.verdict === 'allow') continue;
      if (check.verdict === 'block') {
        r.status = 'REJECTED';
        rejected++;
      } else if (r.status === 'APPROVED') {
        if (r.moderationReason === check.reason) continue;
        r.status = 'PENDING';
        held++;
      } else if (r.moderationReason === check.reason) {
        continue;
      }
      r.moderationReason = check.reason;
      await this.reviewRepository.save(r);
    }
    return { checked: rows.length, rejected, held };
  }

  async countPending() {
    return {
      pending: await this.reviewRepository.count({
        where: { status: 'PENDING' },
      }),
    };
  }
}
