'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button, Card, CardHeader, ErrorBox, Field, Input, Select, Spinner } from '@/components/ui';

type Mode = 'role' | 'grant' | 'deny';

/** Quyền riêng của một tài khoản: mặc định theo vai trò, có thể cấp thêm hoặc chặn từng quyền. */
export function UserPermissionsTab({ userId, canEdit, self }: { userId: string; canEdit: boolean; self: boolean }) {
  const qc = useQueryClient();
  const cur = useQuery({ queryKey: ['user-perms', userId], queryFn: () => api<any>(`/employees/${userId}/permissions`) });
  const cat = useQuery({ queryKey: ['permissions'], queryFn: () => api<{ key: string; module: string; description: string }[]>('/permissions') });
  const [modes, setModes] = useState<Record<string, Mode>>({}); const [note, setNote] = useState('');
  useEffect(() => {
    if (!cur.data) return;
    const m: Record<string, Mode> = {}; cur.data.grant.forEach((k: string) => { m[k] = 'grant'; }); cur.data.deny.forEach((k: string) => { m[k] = 'deny'; });
    setModes(m); setNote(cur.data.note ?? '');
  }, [cur.data]);
  const save = useMutation({
    mutationFn: () => api(`/employees/${userId}/permissions`, { method: 'PUT', body: { grant: Object.keys(modes).filter((k) => modes[k] === 'grant'), deny: Object.keys(modes).filter((k) => modes[k] === 'deny'), note: note.trim() || undefined } }),
    onSuccess: () => { toast.success('Đã lưu quyền riêng của tài khoản.'); qc.invalidateQueries({ queryKey: ['user-perms', userId] }); qc.invalidateQueries({ queryKey: ['employee-ws'] }); },
    onError: (e: any) => toast.error(e.message),
  });
  if (cur.isLoading || cat.isLoading) return <Spinner />;
  if (cur.error || cat.error) return <ErrorBox error={cur.error ?? cat.error} retry={() => cur.refetch()} />;
  const roleSet = new Set<string>(cur.data.rolePermissions); const modules = [...new Set(cat.data!.map((p) => p.module))];
  const dirty = JSON.stringify(Object.entries(modes).filter(([, v]) => v !== 'role').sort()) !== JSON.stringify([...cur.data.grant.map((k: string) => [k, 'grant']), ...cur.data.deny.map((k: string) => [k, 'deny'])].sort());
  const nGrant = Object.values(modes).filter((v) => v === 'grant').length, nDeny = Object.values(modes).filter((v) => v === 'deny').length;
  const readOnly = !canEdit || self || cur.data.role.key === 'SUPER_ADMIN';
  return <Card><CardHeader title="Quyền riêng của tài khoản" sub={`Vai trò “${cur.data.role.name}” là nền; ở đây chỉ cấp thêm hoặc chặn từng quyền cho riêng tài khoản này. Chặn luôn thắng. Đang thêm ${nGrant}, chặn ${nDeny}.`}
    actions={!readOnly && <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Lưu quyền riêng</Button>} />
    <div className="space-y-3 p-4">
      {self && <p className="text-sm text-muted-foreground">Bạn không thể tự thay đổi quyền riêng của chính mình.</p>}
      {cur.data.role.key === 'SUPER_ADMIN' && <p className="text-sm text-muted-foreground">Super Admin luôn có đầy đủ quyền.</p>}
      {!readOnly && <Field label="Lý do / ghi chú (không bắt buộc)">{(i) => <Input id={i} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}</Field>}
      <div className="max-h-[28rem] space-y-3 overflow-y-auto rounded-md border p-3" tabIndex={0} role="region" aria-label="Danh sách quyền">
        {modules.map((mod) => <div key={mod}><p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{mod}</p>
          <ul className="divide-y">{cat.data!.filter((p) => p.module === mod).map((p) => { const has = roleSet.has(p.key); const m = modes[p.key] ?? 'role';
            const eff = m === 'grant' ? true : m === 'deny' ? false : has;
            return <li key={p.key} className="flex flex-wrap items-center gap-2 py-1.5 text-sm"><span className="min-w-0 flex-1">{p.description}<span className="block text-[11px] text-muted-foreground">{p.key}</span></span>
              <span className={eff ? 'text-success' : 'text-muted-foreground'}>{eff ? 'Có quyền' : 'Không có'}</span>
              <Select aria-label={`Quyền riêng: ${p.description}`} className="w-44" disabled={readOnly} value={m} onChange={(e) => setModes({ ...modes, [p.key]: e.target.value as Mode })}>
                <option value="role">Theo vai trò ({has ? 'có' : 'không'})</option>
                {!has && <option value="grant">Cấp thêm</option>}
                {has && <option value="deny">Chặn</option>}
                {!has && m === 'deny' && <option value="deny">Chặn</option>}
              </Select></li>; })}</ul></div>)}
      </div>
    </div></Card>;
}
