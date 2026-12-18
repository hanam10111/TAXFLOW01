import { Injectable } from '@nestjs/common';
import { PrismaService, Tx } from '../prisma/prisma.service';

/** Bộ đếm theo tổ chức, an toàn khi đồng thời (UPSERT atomic). */
@Injectable()
export class CounterService {
  constructor(private prisma: PrismaService) {}
  async next(orgId: string, key: string, tx?: Tx, by = 1): Promise<number> {
    const db = (tx ?? this.prisma) as PrismaService;
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO counters ("organizationId", key, value) VALUES (${orgId}, ${key}, ${by})
      ON CONFLICT ("organizationId", key) DO UPDATE SET value = counters.value + ${by}
      RETURNING value`;
    return rows[0].value;
  }
  async code(orgId: string, key: string, prefix: string, pad = 5, tx?: Tx) {
    return `${prefix}${String(await this.next(orgId, key, tx)).padStart(pad, '0')}`;
  }
}
