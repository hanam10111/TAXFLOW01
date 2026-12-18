'use client';
import Link from 'next/link';
import { ReactNode } from 'react';
import { GitBranch } from 'lucide-react';
import { Card } from '@/components/ui';

/** Khung chung cho các trang công khai (đăng nhập, quên mật khẩu, mời, đăng ký…). */
export function AuthShell({ title, sub, children, back = true }: { title: string; sub?: string; children: ReactNode; back?: boolean }) {
  return <main className="grid min-h-screen place-items-center p-4"><Card className="w-full max-w-sm p-6">
    <div className="mb-5 flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground"><GitBranch className="h-5 w-5" /></div><div><h1 className="text-lg font-semibold">{title}</h1>{sub && <p className="text-xs text-muted-foreground">{sub}</p>}</div></div>
    {children}
    {back && <p className="mt-4 text-center text-sm"><Link href="/login" className="text-primary underline-offset-2 hover:underline">← Quay lại đăng nhập</Link></p>}
  </Card></main>;
}

/** Lấy tham số từ địa chỉ (không dùng useSearchParams để trang không cần Suspense khi build). */
export const readParam = (k: string) => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get(k) ?? '');
export const PASSWORD_HINT = 'Tối thiểu 10 ký tự, gồm cả chữ và số.';
export const errBox = (msg: string) => msg ? <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{msg}</p> : null;
export const okBox = (msg: string) => <p role="status" className="rounded-md border border-success/40 bg-success/10 p-3 text-sm">{msg}</p>;
