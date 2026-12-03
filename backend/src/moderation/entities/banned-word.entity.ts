import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * A word or phrase an admin added to the review filter, on top of the list
 * built into word-filter.ts.
 */
@Entity()
export class BannedWord {
  @PrimaryGeneratedColumn()
  id: number;

  /** As the admin typed it, trimmed and lower-case. */
  @Column({ type: 'varchar', length: 80, unique: true })
  term: string;

  /** block: the review is refused; flag: it waits for an admin. */
  @Column({ type: 'varchar', length: 10, default: 'flag' })
  severity: 'block' | 'flag';

  @CreateDateColumn()
  createdAt: Date;
}
