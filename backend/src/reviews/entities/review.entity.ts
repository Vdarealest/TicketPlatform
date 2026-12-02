import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  Unique,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';
import { Event } from '../../events/entities/event.entity';

export type ReviewStatus = 'APPROVED' | 'PENDING' | 'REJECTED';

@Entity()
@Unique(['user', 'event'])
export class Review {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => User, { eager: true })
  user: User;

  @ManyToOne(() => Event)
  event: Event;

  @Column({ type: 'int' })
  rating: number;

  @Column({ type: 'text' })
  comment: string;

  /**
   * Moderation outcome (see ModerationService). APPROVED is shown; PENDING
   * waits for an admin; REJECTED is never shown. Rows from before moderation
   * existed default to APPROVED.
   */
  @Column({ type: 'varchar', length: 16, default: 'APPROVED' })
  status: ReviewStatus;

  /** Why moderation held it back, e.g. "wordlist:insult:óc chó". */
  @Column({ type: 'varchar', length: 160, nullable: true })
  moderationReason: string | null;

  /** Perspective TOXICITY score 0..1, when Perspective could score the text. */
  @Column({ type: 'real', nullable: true })
  toxicity: number | null;

  @CreateDateColumn()
  createdAt: Date;
}
