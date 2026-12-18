'use client';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { qs, cn } from '@/lib/utils';
import { useDebounced } from '@/lib/hooks';

/** Ô chọn doanh nghiệp có tìm kiếm (dùng /companies/lookup). */
export function CompanyPicker({ value, label, onChange, placeholder = 'Chọn doanh nghiệp…', className }: { value?: string; label?: string; onChange: (id: string, name: string) => void; placeholder?: string; className?: string }) {
  const [o, setO] = useState(false); const [q, setQ] = useState(''); const dq = useDebounced(q); const r = useRef<HTMLDivElement>(null);
  const res = useQuery({ queryKey: ['lookup', dq], queryFn: () => api<any[]>(`/companies/lookup${qs({ q: dq })}`), enabled: o });
  useEffect(() => { const c = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node)) setO(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, []);
  return <div className={cn('relative', className)} ref={r}>
    <button type="button" onClick={() => setO(!o)} className="flex h-9 w-full items-center rounded-md border bg-card px-3 text-left text-sm" aria-haspopup="listbox"><span className={cn('truncate', !value && 'text-muted-foreground')}>{value ? label || 'Đã chọn' : placeholder}</span></button>
    {o && <div className="absolute z-50 mt-1 w-full min-w-64 rounded-lg border bg-card p-2 shadow-lg"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tên / MST / mã…" className="mb-1 h-8 w-full rounded border bg-background px-2 text-sm" /><div className="max-h-56 overflow-y-auto" role="listbox">{res.isLoading && <p className="p-2 text-xs text-muted-foreground">Đang tìm…</p>}{res.data?.length === 0 && <p className="p-2 text-xs text-muted-foreground">Không tìm thấy.</p>}{res.data?.map((c) => <button type="button" role="option" aria-selected={c.id === value} key={c.id} className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => { onChange(c.id, c.name); setO(false); }}><span className="block truncate">{c.name}</span><span className="text-xs text-muted-foreground">{c.code} · {c.taxCode}</span></button>)}</div></div>}
  </div>;
}
