'use client';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
/** Global Filter Context: doanh nghiệp + kỳ đang làm việc, dùng chung cho mọi màn hình và được nhớ giữa các lần mở. */
interface F { companyId: string; companyName: string; periodId: string; periodLabel: string; setCompany: (id: string, name?: string) => void; setPeriod: (id: string, label?: string) => void; clear: () => void }
const C = createContext<F>(null as any);
export const useGlobalFilter = () => useContext(C);
export function GlobalFilterProvider({ children }: { children: React.ReactNode }) {
  const [s, setS] = useState({ companyId: '', companyName: '', periodId: '', periodLabel: '' });
  useEffect(() => { try { const v = localStorage.getItem('tf.global'); if (v) setS(JSON.parse(v)); } catch { /* ignore */ } }, []);
  useEffect(() => { try { localStorage.setItem('tf.global', JSON.stringify(s)); } catch { /* ignore */ } }, [s]);
  const v = useMemo<F>(() => ({ ...s, setCompany: (id, name = '') => setS((x) => ({ ...x, companyId: id, companyName: name })), setPeriod: (id, label = '') => setS((x) => ({ ...x, periodId: id, periodLabel: label })), clear: () => setS({ companyId: '', companyName: '', periodId: '', periodLabel: '' }) }), [s]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
