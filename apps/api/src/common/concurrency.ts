import { availableParallelism } from 'os';

/**
 * Số luồng cho thao tác hàng loạt: tối đa 4 và luôn chừa lại ít nhất 2 kết nối CSDL cho người dùng khác.
 * Kích thước pool mặc định của Prisma là (số CPU × 2 + 1), đổi bằng `connection_limit` trong DATABASE_URL.
 */
export function bulkConcurrency(): number {
  const forced = Number(process.env.BULK_CONCURRENCY);
  if (forced >= 1) return Math.floor(forced);
  const limit = Number(/[?&]connection_limit=(\d+)/.exec(process.env.DATABASE_URL ?? '')?.[1]) || availableParallelism() * 2 + 1;
  return Math.max(1, Math.min(4, limit - 2));
}

/**
 * Chạy `fn` cho từng phần tử, song song có giới hạn. Các phần tử cùng `keyOf` (vd cùng doanh nghiệp) luôn chạy TUẦN TỰ,
 * theo đúng thứ tự ban đầu, để không tranh chấp dữ liệu dùng chung. `fn` phải tự bắt lỗi của từng phần tử.
 */
export async function forEachGrouped<T>(items: readonly T[], keyOf: (item: T) => string, fn: (item: T, index: number) => Promise<void>, limit = bulkConcurrency()): Promise<void> {
  const groups = new Map<string, number[]>();
  items.forEach((item, i) => { const k = keyOf(item); const g = groups.get(k); if (g) g.push(i); else groups.set(k, [i]); });
  const queue = [...groups.values()];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (next < queue.length) for (const i of queue[next++]) await fn(items[i], i);
  }));
}
