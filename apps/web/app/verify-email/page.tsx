'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { AuthShell, errBox, okBox, readParam } from '@/components/auth-shell';

export default function VerifyEmailPage() {
  const [state, setState] = useState<'loading' | 'ok' | 'bad'>('loading'); const [msg, setMsg] = useState('');
  useEffect(() => {
    const token = readParam('token');
    if (!token) { setState('bad'); setMsg('Liên kết không hợp lệ.'); return; }
    api('/auth/verify-email', { body: { token } }).then(() => setState('ok')).catch((x: any) => { setState('bad'); setMsg(x.message ?? 'Liên kết không hợp lệ hoặc đã hết hạn.'); });
  }, []);
  return <AuthShell title="Xác thực email" back={false}>
    {state === 'loading' ? <p role="status" className="text-sm text-muted-foreground">Đang xác thực…</p> : state === 'ok' ? <div className="space-y-3">{okBox('Email đã được xác thực. Bạn có thể đăng nhập.')}<Link href="/login" className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground">Đăng nhập</Link></div> : <div className="space-y-3">{errBox(msg)}<p className="text-sm">Đăng nhập để được hướng dẫn gửi lại liên kết xác thực.</p><Link href="/login" className="text-sm text-primary">← Quay lại đăng nhập</Link></div>}
  </AuthShell>;
}
