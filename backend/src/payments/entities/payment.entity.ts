import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../users/entities/user.entity';

@Entity()
export class Payment {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  orderId: string;

  @Column({ default: 'VNPAY' })
  provider: string;

  @Column('bigint')
  amount: number;

  @Column({ default: 'PENDING' })
  status: string;

  @Column('simple-array')
  reservationIds: number[];

  @Column({ nullable: true })
  vnpTransactionNo: string;

  @Column({ nullable: true })
  bankCode: string;

  @Column({ nullable: true })
  bankTranNo: string;

  @Column({ nullable: true })
  cardType: string;

  @Column({ nullable: true })
  payDate: string;

  @Column({ nullable: true })
  responseCode: string;

  // Null for guest checkouts — ownership of the payment is then derived from
  // the underlying reservations' guestToken (see PaymentsService.assertOwnsPayment).
  @ManyToOne(() => User, { nullable: true })
  user: User | null;

  // ── Refund (status REFUND_REQUIRED / REFUNDED) ─────────────────────────
  /** When the buyer was emailed that their money will come back. */
  @Column({ type: 'timestamp', nullable: true })
  refundNotifiedAt: Date | null;

  /**
   * VietQR only: hash of the one-time link the buyer uses to give the
   * account to refund to. Cleared once they have.
   */
  @Column({ type: 'varchar', length: 64, nullable: true })
  refundTokenHash: string | null;

  /** The buyer's account for a VietQR refund: Napas BIN, number, holder. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  refundBankBin: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  refundAccountNo: string | null;

  @Column({ type: 'varchar', length: 60, nullable: true })
  refundAccountName: string | null;

  @Column({ type: 'timestamp', nullable: true })
  refundInfoAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  /**
   * Last change. A payment left in PROCESSING (the server stopped while
   * settling it) is recovered once this is a few minutes old.
   */
  @UpdateDateColumn()
  updatedAt: Date;
}
