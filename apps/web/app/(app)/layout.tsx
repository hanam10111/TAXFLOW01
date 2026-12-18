'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { AppShell } from '@/components/shell';
import { Spinner } from '@/components/ui';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth(); const router = useRouter();
  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [loading, me, router]);
  if (loading || !me) return <div className="grid min-h-screen place-items-center"><Spinner label="Đang xác thực…" /></div>;
  return <AppShell>{children}</AppShell>;
}
