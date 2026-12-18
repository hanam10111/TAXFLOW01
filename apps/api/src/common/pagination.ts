import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class PageQuery {
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) page?: number = 1;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) @Max(500) pageSize?: number = 25;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsString() order?: 'asc' | 'desc';
}

export const paging = (q: PageQuery) => {
  const pageSize = Math.min(q.pageSize ?? 25, 500);
  const page = Math.max(q.page ?? 1, 1);
  return { take: pageSize, skip: (page - 1) * pageSize, page, pageSize };
};
export const pageOf = <T>(items: T[], total: number, p: { page: number; pageSize: number }) => ({ items, total, page: p.page, pageSize: p.pageSize });

/** "a,b,c" → ['a','b','c'] (dùng cho query param dạng danh sách). */
export const csv = (v?: string | string[]): string[] | undefined => {
  if (v === undefined || v === '') return undefined;
  const arr = Array.isArray(v) ? v : v.split(',');
  const out = arr.map((s) => s.trim()).filter(Boolean);
  return out.length ? out : undefined;
};
export const orderBy = (q: PageQuery, allowed: Record<string, (dir: 'asc' | 'desc') => any>, fallback: any) => {
  const dir = q.order === 'desc' ? 'desc' : 'asc';
  const f = q.sort && allowed[q.sort];
  return f ? f(dir) : fallback;
};
