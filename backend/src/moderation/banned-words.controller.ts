import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../auth/guards/admin.guard';
import { BannedWordsService } from './banned-words.service';
import type { Severity } from './word-filter';

class AddWordsDto {
  /** One term per line (or comma separated): pasted or read from a file. */
  @IsString()
  @MaxLength(200_000)
  terms: string;

  @IsIn(['block', 'flag'])
  severity: Severity;
}

class SeverityDto {
  @IsIn(['block', 'flag'])
  severity: Severity;
}

class TestDto {
  @IsString()
  @MaxLength(5000)
  text: string;
}

/** Admins' own words for the review filter. */
@Controller('moderation/words')
@UseGuards(JwtAuthGuard, AdminGuard)
export class BannedWordsController {
  constructor(private words: BannedWordsService) {}

  @Get()
  list() {
    return this.words.list();
  }

  @Post()
  add(@Body() body: AddWordsDto) {
    return this.words.add(body.terms, body.severity);
  }

  /** Try a sentence against the filter without posting anything. */
  @Post('test')
  test(@Body() body: TestDto) {
    return this.words.test(body.text);
  }

  @Patch(':id')
  setSeverity(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SeverityDto,
  ) {
    return this.words.setSeverity(id, body.severity);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.words.remove(id);
  }
}
