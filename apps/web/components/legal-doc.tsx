'use client';
import Link from 'next/link';
import { Fragment, ReactNode, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Card } from '@/components/ui';

type Doc = { key: string; title: string; version: string; text: string; reviewed: boolean; complete: boolean; missing: string[] };
const NAV = [['terms', 'Điều khoản sử dụng'], ['privacy', 'Chính sách bảo mật'], ['sla', 'Cam kết dịch vụ & hỗ trợ']] as const;

/** **đậm** trong văn bản mẫu → <strong>; không dùng innerHTML nên không có XSS. */
const inline = (s: string): ReactNode => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>);

/** Trang văn bản pháp lý công khai: lấy từ API, hiển thị phiên bản và cảnh báo khi còn là bản mẫu. */
export function LegalDoc({ docKey }: { docKey: 'terms' | 'privacy' | 'sla' }) {
  const [d, setD] = useState<Doc | null>(null); const [err, setErr] = useState('');
  useEffect(() => { api<Doc>(`/legal/${docKey}`).then(setD).catch(() => setErr('Không tải được văn bản. Vui lòng thử lại sau.')); }, [docKey]);
  const blocks: ReactNode[] = []; let items: string[] = [];
  const flush = () => { if (items.length) { blocks.push(<ul key={`u${blocks.length}`} className="list-disc space-y-1 pl-5">{items.map((x, i) => <li key={i}>{inline(x)}</li>)}</ul>); items = []; } };
  for (const line of (d?.text ?? '').split('\n')) {
    if (line.startsWith('- ')) { items.push(line.slice(2)); continue; }
    flush();
    if (line.startsWith('## ')) blocks.push(<h2 key={blocks.length} className="mt-5 text-base font-semibold">{line.slice(3)}</h2>);
    else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <main className="mx-auto min-h-screen max-w-3xl p-4"><Card className="p-6">
    <nav aria-label="Văn bản pháp lý" className="mb-4 flex flex-wrap gap-3 border-b pb-3 text-sm">
      {NAV.map(([k, t]) => <Link key={k} href={`/${k}`} aria-current={k === docKey ? 'page' : undefined} className={k === docKey ? 'font-semibold' : 'text-primary underline-offset-2 hover:underline'}>{t}</Link>)}
      <Link href="/login" className="ml-auto text-primary underline-offset-2 hover:underline">← Đăng nhập</Link>
    </nav>
    {err ? <p role="alert" className="text-sm text-danger">{err}</p> : !d ? <p className="text-sm text-muted-foreground">Đang tải…</p> : <article className="space-y-3 text-sm leading-relaxed">
      <h1 className="text-xl font-semibold">{d.title}</h1>
      <p className="text-xs text-muted-foreground">Phiên bản {d.version}</p>
      {!d.reviewed && <p role="note" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-xs">Văn bản này là <strong>bản mẫu chưa được luật sư rà soát</strong>. Đơn vị vận hành cần rà soát và xác nhận trước khi dùng cho khách hàng.</p>}
      {blocks}
    </article>}
  </Card></main>;
}
