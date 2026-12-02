import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
} from 'typeorm';

import { Event } from '../../events/entities/event.entity';
import { Seat } from './seat.entity';

@Entity()
export class Ticket {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Event, (event) => event.tickets)
  event: Event;

  @Column()
  type: string;

  @Column()
  price: number;

  @Column()
  quantity: number;

  // SEATED: buyer picks specific seats off the venue map (existing flow).
  // GENERAL: standing/GA admission — no seat map, buyer just picks a
  // quantity and reservations are tracked purely against this column.
  // Defaults to SEATED so every ticket created before this column existed
  // keeps behaving exactly as it did.
  @Column({ type: 'varchar', default: 'SEATED' })
  seating: 'SEATED' | 'GENERAL';

  /** What the tier includes ("Vé bao gồm: fansign, photocard…"). */
  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * The tier's colour ("#e8c46a"). Used for the tier when the seat map does
   * not give it one (standing tiers, events without a drawn map).
   */
  @Column({ type: 'varchar', length: 9, nullable: true })
  color: string | null;

  @OneToMany(() => Seat, (seat) => seat.ticket)
  seats: Seat[];
}
