import { Controller, Get, Module, NotFoundException, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators';
import { LEGAL_KEYS, LEGAL_VERSION, LegalKey, legalMissing, legalReviewed, renderLegal } from './legal.content';

/** Văn bản pháp lý công khai (xem được khi chưa đăng nhập, cần cho trang đăng ký). */
@ApiTags('legal') @Public() @Controller('legal')
export class LegalController {
  @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Get()
  list() { return { version: LEGAL_VERSION, reviewed: legalReviewed(), complete: legalMissing().length === 0, documents: LEGAL_KEYS.map((k) => ({ key: k, title: renderLegal(k).title })) }; }
  @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Get(':key')
  one(@Param('key') key: string) {
    if (!(LEGAL_KEYS as string[]).includes(key)) throw new NotFoundException('Không có văn bản này.');
    return renderLegal(key as LegalKey);
  }
}
@Module({ controllers: [LegalController] })
export class LegalModule {}
