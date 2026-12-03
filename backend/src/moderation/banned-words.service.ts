import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { BannedWord } from './entities/banned-word.entity';
import {
  compileTerm,
  CompiledTerm,
  normaliseMarked,
  scanText,
  Severity,
} from './word-filter';

/** Most terms one request may add (a pasted or uploaded list). */
const MAX_PER_REQUEST = 2000;
const MAX_LENGTH = 80;

/**
 * Splits pasted text or an uploaded file into terms: one per line, or
 * separated by commas or semicolons. Lines starting with # are comments.
 */
export function splitTerms(input: string): string[] {
  return input
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .flatMap((line) => line.split(/[,;]/))
    .map((t) => t.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/**
 * The admins' own filter words, kept in the database and cached in memory:
 * every review is checked against them, so they are read once and reloaded
 * only after a change.
 */
@Injectable()
export class BannedWordsService {
  private cache: CompiledTerm[] | null = null;

  constructor(
    @InjectRepository(BannedWord)
    private repo: Repository<BannedWord>,
  ) {}

  /** Compiled terms for scanText. */
  async compiled(): Promise<CompiledTerm[]> {
    if (!this.cache) {
      const rows = await this.repo.find();
      this.cache = rows
        .map((r) => compileTerm(r.term, r.severity))
        .filter((t): t is CompiledTerm => t !== null);
    }
    return this.cache;
  }

  list() {
    return this.repo.find({ order: { createdAt: 'DESC', id: 'DESC' } });
  }

  /** Adds every new term in the text; ones already there are skipped. */
  async add(input: string, severity: Severity) {
    if (severity !== 'block' && severity !== 'flag') {
      throw new BadRequestException('Mức xử lý không hợp lệ.');
    }
    const terms = [...new Set(splitTerms(input))];
    if (terms.length === 0) {
      throw new BadRequestException('Chưa có từ nào để thêm.');
    }
    if (terms.length > MAX_PER_REQUEST) {
      throw new BadRequestException(
        `Mỗi lần thêm tối đa ${MAX_PER_REQUEST} từ.`,
      );
    }
    const tooLong = terms.filter((t) => t.length > MAX_LENGTH);
    const usable = terms.filter(
      (t) => t.length <= MAX_LENGTH && normaliseMarked(t).length >= 2,
    );
    const existing = new Set(
      usable.length
        ? (await this.repo.find({ where: { term: In(usable) } })).map(
            (r) => r.term,
          )
        : [],
    );
    const fresh = usable.filter((t) => !existing.has(t));
    if (fresh.length) {
      await this.repo.insert(fresh.map((term) => ({ term, severity })));
      this.cache = null;
    }
    return {
      added: fresh.length,
      existing: existing.size,
      skipped: terms.length - usable.length,
      tooLong: tooLong.length,
    };
  }

  async setSeverity(id: number, severity: Severity) {
    if (severity !== 'block' && severity !== 'flag') {
      throw new BadRequestException('Mức xử lý không hợp lệ.');
    }
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy từ này.');
    row.severity = severity;
    await this.repo.save(row);
    this.cache = null;
    return row;
  }

  async remove(id: number) {
    const res = await this.repo.delete(id);
    if (!res.affected) throw new NotFoundException('Không tìm thấy từ này.');
    this.cache = null;
    return { id };
  }

  /** What the word filters (built-in and admin) find in a text. */
  async test(text: string) {
    return scanText(text ?? '', await this.compiled());
  }
}
