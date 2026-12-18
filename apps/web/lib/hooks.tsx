'use client';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TASK_STATUS_LABEL, PRIORITY_LABEL } from '@taxflow/shared';
import { api } from './api';
import { useAuth } from './auth';
import { Badge } from '@/components/ui';
import { STATUS_TONE, cn, fmtDate } from './utils';

export function useDebounced<T>(v: T, ms = 300) { const [x, setX] = useState(v); useEffect(() => { const t = setTimeout(() => setX(v), ms); return () => clearTimeout(t); }, [v, ms]); return x; }

export const StatusBadge = ({ status }: { status: string }) => <Badge className={STATUS_TONE[status]}>{(TASK_STATUS_LABEL as any)[status] ?? status}</Badge>;
export const priorityLabel = (p: string) => (PRIORITY_LABEL as any)[p] ?? p;

export function DeadlineText({ deadline, daysLeft, overdue, done }: { deadline: string; daysLeft?: number; overdue?: boolean; done?: boolean }) {
  return <span className={cn('whitespace-nowrap', !done && overdue && 'font-semibold text-danger', !done && !overdue && daysLeft !== undefined && daysLeft <= 3 && 'font-medium text-warn')}>{fmtDate(deadline)}{!done && daysLeft !== undefined && <small className="ml-1 text-xs text-muted-foreground">{overdue ? `trễ ${-daysLeft}n` : daysLeft === 0 ? 'hôm nay' : `còn ${daysLeft}n`}</small>}</span>;
}

/** Danh sách nhân viên cho các ô chọn (chỉ khi có quyền xem nhân viên). */
export function useEmployees() {
  const { can } = useAuth();
  return useQuery({ queryKey: ['employees-options'], enabled: can('employee:view'), staleTime: 60_000, queryFn: async () => (await api<any>('/employees?pageSize=500&status=ACTIVE')).items as { id: string; fullName: string; role: { name: string } }[] });
}
export const usePeriods = (extra = '') => { const { can } = useAuth(); return useQuery({ queryKey: ['periods', extra], enabled: can('period:view'), staleTime: 60_000, queryFn: () => api<any[]>(`/tax-periods${extra}`) }); };
export const useTaskTypes = () => useQuery({ queryKey: ['task-types'], staleTime: 60_000, queryFn: () => api<any[]>('/task-types') });
export const useTags = () => useQuery({ queryKey: ['tags'], staleTime: 60_000, queryFn: () => api<any[]>('/tags') });
