'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Send, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, Card, Input, PageHeader } from '@/components/ui';

interface Msg { role: 'user' | 'bot'; text: string; items?: any[]; note?: string }
export default function AssistantPage() {
  const [msgs, setMsgs] = useState<Msg[]>([]); const [q, setQ] = useState(''); const end = useRef<HTMLDivElement>(null);
  const sug = useQuery({ queryKey: ['assistant-sug'], queryFn: () => api<string[]>('/assistant/suggestions') });
  const ask = useMutation({ mutationFn: (question: string) => api<any>('/assistant/ask', { body: { question } }), onSuccess: (r) => { setMsgs((m) => [...m, { role: 'bot', text: r.answer, items: r.items, note: r.note }]); setTimeout(() => end.current?.scrollIntoView({ behavior: 'smooth' }), 50); }, onError: (e: any) => setMsgs((m) => [...m, { role: 'bot', text: e.message }]) });
  const send = (text: string) => { if (text.trim().length < 2) return; setMsgs((m) => [...m, { role: 'user', text }]); setQ(''); ask.mutate(text); };
  return <div className="mx-auto max-w-3xl"><PageHeader title="Trợ lý" sub="Trả lời từ dữ liệu thật theo đúng quyền của bạn. Đây là bộ nhận diện câu hỏi theo quy tắc (không phải mô hình ngôn ngữ), nên chỉ trả lời các nhóm câu hỏi được hỗ trợ." />
    <Card className="flex min-h-[28rem] flex-col"><div className="flex-1 space-y-3 overflow-y-auto p-4">{!msgs.length && <div className="py-6 text-center text-sm text-muted-foreground"><Sparkles className="mx-auto mb-2 h-6 w-6" />Hãy thử một câu hỏi:<div className="mt-3 flex flex-wrap justify-center gap-2">{sug.data?.map((s) => <button key={s} onClick={() => send(s)} className="rounded-full border px-3 py-1.5 text-xs hover:bg-muted">{s}</button>)}</div></div>}
      {msgs.map((m, i) => <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}><div className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}><p className="whitespace-pre-wrap">{m.text}</p>{m.items && m.items.length > 0 && <ul className="mt-2 space-y-1">{m.items.map((it) => <li key={it.id}><Link href={it.link} className="block rounded bg-card px-2 py-1 text-foreground hover:underline"><b>{it.label}</b>{it.detail && <span className="block text-xs text-muted-foreground">{it.detail}</span>}</Link></li>)}</ul>}{m.note && <p className="mt-1 text-xs text-muted-foreground">{m.note}</p>}</div></div>)}
      {ask.isPending && <p className="text-sm text-muted-foreground">Đang tra cứu…</p>}<div ref={end} /></div>
      <form onSubmit={(e) => { e.preventDefault(); send(q); }} className="flex gap-2 border-t p-3"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ví dụ: Việc nào sắp trễ?" aria-label="Câu hỏi" maxLength={500} /><Button type="submit" disabled={ask.isPending || q.trim().length < 2}><Send className="h-4 w-4" />Gửi</Button></form></Card></div>;
}
