import { bulkConcurrency, forEachGrouped } from '../src/common/concurrency';

describe('thao tác hàng loạt song song', () => {
  it('cùng nhóm chạy tuần tự đúng thứ tự, khác nhóm chạy song song trong giới hạn', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ i, group: `g${i % 5}` }));
    const running = new Set<string>(); const seen: Record<string, number[]> = {}; let max = 0; let clash = false;
    await forEachGrouped(items, (x) => x.group, async (x, index) => {
      if (running.has(x.group)) clash = true;
      running.add(x.group); max = Math.max(max, running.size);
      await new Promise((r) => setTimeout(r, 2));
      (seen[x.group] ??= []).push(index);
      running.delete(x.group);
    }, 3);
    expect(clash).toBe(false);
    expect(max).toBe(3);
    expect(Object.values(seen).flat()).toHaveLength(30);
    for (const order of Object.values(seen)) expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('chừa kết nối CSDL cho người dùng khác; BULK_CONCURRENCY ghi đè được', () => {
    const saved = { url: process.env.DATABASE_URL, forced: process.env.BULK_CONCURRENCY };
    try {
      delete process.env.BULK_CONCURRENCY;
      process.env.DATABASE_URL = 'postgresql://localhost/x?connection_limit=3';
      expect(bulkConcurrency()).toBe(1);
      process.env.DATABASE_URL = 'postgresql://localhost/x?schema=public&connection_limit=20';
      expect(bulkConcurrency()).toBe(4);
      process.env.BULK_CONCURRENCY = '';
      expect(bulkConcurrency()).toBe(4);
      process.env.BULK_CONCURRENCY = '2';
      expect(bulkConcurrency()).toBe(2);
    } finally {
      process.env.DATABASE_URL = saved.url;
      if (saved.forced === undefined) delete process.env.BULK_CONCURRENCY; else process.env.BULK_CONCURRENCY = saved.forced;
    }
  });
});
