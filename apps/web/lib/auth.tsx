'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { api, refreshToken, setToken } from './api';

export interface Me { id: string; email: string; fullName: string; role: { key: string; name: string; dataScope: string }; organization: { id: string; name: string }; permissions: string[]; preferences: Record<string, any>; mustChangePassword: boolean; mustSetup2fa?: boolean; totpEnabled?: boolean }
interface Ctx { me: Me | null; loading: boolean; can: (p: string) => boolean; login: (email: string, password: string, otp?: string, organizationId?: string) => Promise<{ needsOrganization: true; organizations: { id: string; name: string }[] } | void>; logout: () => Promise<void>; reload: () => Promise<void> }
const C = createContext<Ctx>(null as any);
export const useAuth = () => useContext(C);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null); const [loading, setLoading] = useState(true); const qc = useQueryClient(); const router = useRouter();
  const reload = useCallback(async () => { setMe(await api<Me>('/auth/me')); }, []);
  useEffect(() => { (async () => { try { if (await refreshToken()) await reload(); } catch { setMe(null); } finally { setLoading(false); } })(); }, [reload]);
  const login = useCallback(async (email: string, password: string, otp?: string, organizationId?: string) => {
    const r = await api<{ accessToken?: string; needsOrganization?: boolean; organizations?: { id: string; name: string }[] }>('/auth/login', { body: { email, password, ...(otp ? { otp } : {}), ...(organizationId ? { organizationId } : {}) } });
    if (r.needsOrganization) return { needsOrganization: true as const, organizations: r.organizations ?? [] };
    setToken(r.accessToken!); await reload();
  }, [reload]);
  const logout = useCallback(async () => { try { await api('/auth/logout', { method: 'POST' }); } catch { /* bỏ qua */ } setToken(null); setMe(null); qc.clear(); router.replace('/login'); }, [qc, router]);
  const perms = useMemo(() => new Set(me?.permissions ?? []), [me]);
  const value = useMemo(() => ({ me, loading, can: (p: string) => perms.has(p), login, logout, reload }), [me, loading, perms, login, logout, reload]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
