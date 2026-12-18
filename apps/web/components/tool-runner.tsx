'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FolderOpen, Play, Square, Trash2, Upload, X } from 'lucide-react';
import { ApiError, api, download, getToken, refreshToken } from '@/lib/api';
import { cn, fmtBytes, fmtDateTime } from '@/lib/utils';
import { Badge, Button, Card, CardHeader, Confirm, Empty, Field, Input, Select, Spinner, TableWrap, Td, Th } from './ui';

export interface ToolDef {
  key: string;            // khóa tab
  mode: string;           // chế độ gửi lên API (có thể đổi theo tuỳ chọn)
  title: string;
  intro: string;
  steps: string[];
  accept: string[];       // đuôi file nhận
  acceptLabel: string;
  note?: string;
}

const BANKS = ['VietinBank', 'Vietcombank', 'BIDV', 'Agribank', 'Techcombank', 'MB Bank', 'ACB', 'Sacombank', 'VPBank', 'TPBank', 'HDBank', 'OCB', 'MSB', 'Eximbank', 'SeABank', 'SHB', 'VIB', 'HSBC', 'Shinhan Bank', 'Standard Chartered', 'Citibank'];
const STATUS: Record<string, [string, string]> = {
  QUEUED: ['Đang xếp hàng', 'bg-muted'], RUNNING: ['Đang xử lý', 'bg-primary/15 text-primary'], DONE: ['Hoàn tất', 'bg-success/15 text-success'],
  ERROR: ['Lỗi', 'bg-danger/15 text-danger'], CANCELLED: ['Đã dừng', 'bg-muted'], EXPIRED: ['Hết hạn lưu', 'bg-muted'],
};
const ACTIVE = ['QUEUED', 'RUNNING'];
type Picked = { file: File; path: string };

/** Tải lên bằng XHR để có thanh tiến độ (fetch không báo tiến độ tải lên). Tự làm mới token khi hết hạn. */
async function uploadJob(fd: FormData, onProgress: (p: number) => void) {
  const send = () => new Promise<{ status: number; body: any }>((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('POST', '/api/tools/jobs');
    const t = getToken(); if (t) x.setRequestHeader('Authorization', `Bearer ${t}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { let body: any = null; try { body = JSON.parse(x.responseText); } catch { /* không phải JSON */ } resolve({ status: x.status, body }); };
    x.onerror = () => reject(new Error('Mất kết nối khi tải lên. Kiểm tra mạng rồi thử lại.'));
    x.send(fd);
  });
  let r = await send();
  if (r.status === 401 && (await refreshToken())) r = await send();
  if (r.status >= 200 && r.status < 300) return r.body;
  const m = r.body?.message;
  throw new ApiError(r.status, r.status === 413 ? 'Dung lượng tải lên quá lớn.' : Array.isArray(m) ? m.join('; ') : m ?? (r.status >= 500 ? `Máy chủ không nhận được file (mã lỗi ${r.status}). Hãy thử lại; nếu vẫn lỗi, báo quản trị viên kèm mã lỗi này.` : 'Không tải lên được. Thử lại sau.'));
}

/** Duyệt thư mục kéo-thả (webkitGetAsEntry) → danh sách file kèm đường dẫn tương đối. */
async function readEntry(entry: any, prefix = ''): Promise<Picked[]> {
  if (entry.isFile) return [await new Promise<Picked>((res, rej) => entry.file((f: File) => res({ file: f, path: prefix + f.name }), rej))];
  const reader = entry.createReader(); const out: Picked[] = [];
  for (;;) {
    const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) out.push(...(await readEntry(e, `${prefix}${entry.name}/`)));
  }
  return out;
}

export function ToolRunner({ def, optionsUi }: { def: ToolDef; optionsUi?: (o: Record<string, string>, set: (k: string, v: string) => void) => React.ReactNode }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Picked[]>([]); const [skipped, setSkipped] = useState(0);
  const [opts, setOpts] = useState<Record<string, string>>({}); const setOpt = (k: string, v: string) => setOpts((o) => ({ ...o, [k]: v }));
  const [drag, setDrag] = useState(false); const [up, setUp] = useState<number | null>(null);
  const [jobId, setJobId] = useState<string | null>(null); const [del, setDel] = useState<any>(null);
  const fileIn = useRef<HTMLInputElement>(null); const dirIn = useRef<HTMLInputElement>(null);
  const modeOf = opts.mode || def.mode;

  const add = (list: Picked[]) => {
    const ok = list.filter((p) => !p.path.split('/').pop()!.startsWith('~$') && def.accept.includes('.' + (p.path.split('.').pop() ?? '').toLowerCase()));
    setSkipped((s) => s + list.length - ok.length);
    setPicked((cur) => { const seen = new Set(cur.map((c) => c.path + c.file.size)); return [...cur, ...ok.filter((p) => !seen.has(p.path + p.file.size))]; });
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDrag(false);
    const items = Array.from(e.dataTransfer.items ?? []).map((i) => (i as any).webkitGetAsEntry?.()).filter(Boolean);
    try {
      if (items.length) add((await Promise.all(items.map((en) => readEntry(en)))).flat());
      else add(Array.from(e.dataTransfer.files).map((f) => ({ file: f, path: f.name })));
    } catch { toast.error('Không đọc được thư mục vừa thả. Hãy dùng nút "Chọn thư mục".'); }
  };
  const fromInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    add(Array.from(e.target.files ?? []).map((f) => ({ file: f, path: (f as any).webkitRelativePath || f.name }))); e.target.value = '';
  };
  const totalBytes = useMemo(() => picked.reduce((a, p) => a + p.file.size, 0), [picked]);

  const jobs = useQuery({ queryKey: ['tool-jobs', def.key], queryFn: () => api<any[]>(`/tools/jobs?mode=${def.mode}`).then(async (l) => (def.key === 'meta' ? [...l, ...(await api<any[]>('/tools/jobs?mode=tax'))].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)) : l)),
    refetchInterval: (q) => (q.state.data?.some((j: any) => ACTIVE.includes(j.status)) ? 2500 : false) });
  const cur = useQuery({ queryKey: ['tool-job', jobId], enabled: !!jobId, queryFn: () => api<any>(`/tools/jobs/${jobId}`),
    refetchInterval: (q) => (!q.state.data || ACTIVE.includes(q.state.data.status) ? 1500 : false) });
  const job = cur.data;
  useEffect(() => { if (job && !ACTIVE.includes(job.status)) qc.invalidateQueries({ queryKey: ['tool-jobs'] }); }, [job?.status, qc]);   // eslint-disable-line react-hooks/exhaustive-deps
  const logRef = useRef<HTMLPreElement>(null);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [job?.log?.length]);

  const fxJobs = useQuery({ queryKey: ['tool-fx'], enabled: def.key === 'fct', queryFn: () => api<any[]>('/tools/jobs?mode=tygia').then((l) => l.filter((j) => j.status === 'DONE')) });
  const run = useMutation({
    mutationFn: async () => {
      const fd = new FormData(); fd.append('mode', modeOf);
      for (const k of ['mst', 'kind', 'fxBank', 'fxJobId']) if (opts[k]) fd.append(k, opts[k]);
      fd.append('paths', JSON.stringify(picked.map((p) => p.path)));
      picked.forEach((p) => fd.append('files', p.file, p.file.name));
      setUp(0);
      try { return await uploadJob(fd, setUp); } finally { setUp(null); }
    },
    onSuccess: (j) => { setJobId(j.id); setPicked([]); setSkipped(0); qc.invalidateQueries({ queryKey: ['tool-jobs'] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const cancel = useMutation({ mutationFn: () => api(`/tools/jobs/${jobId}/cancel`, { method: 'POST' }), onSuccess: () => toast.info('Đang dừng… có thể mất vài giây.'), onError: (e: any) => toast.error(e.message) });
  const rm = useMutation({ mutationFn: (id: string) => api(`/tools/jobs/${id}`, { method: 'DELETE' }), onSuccess: (_d, id) => { toast.success('Đã xóa.'); setDel(null); if (jobId === id) setJobId(null); qc.invalidateQueries({ queryKey: ['tool-jobs'] }); }, onError: (e: any) => toast.error(e.message) });
  const busy = run.isPending || (!!job && ACTIVE.includes(job.status));
  const pct = job?.progress?.total ? Math.round((job.progress.done / job.progress.total) * 100) : 0;
  const dl = (id: string, name?: string) => download(`/tools/jobs/${id}/download`, name ?? 'ket-qua.xlsx').catch((e) => toast.error(e.message));

  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
    <div className="space-y-4 lg:col-span-2">
      <Card className="p-4">
        <h2 className="text-base font-semibold">{def.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{def.intro}</p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">{def.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        {def.note && <p className="mt-3 rounded-md bg-warning/10 p-2 text-xs text-warning-foreground">{def.note}</p>}
      </Card>
      <Card className="p-4">
        <div role="button" tabIndex={0} onClick={() => fileIn.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileIn.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}
          className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center text-sm transition-colors', drag ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
          <Upload className="h-6 w-6 text-muted-foreground" />
          <div><b>Kéo thả file hoặc thư mục vào đây</b><div className="text-xs text-muted-foreground">Chấp nhận: {def.acceptLabel}. Có thể chọn nhiều file, kể cả file nén lồng nhau.</div></div>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => fileIn.current?.click()}><Upload className="h-4 w-4" />Chọn file</Button>
          <Button size="sm" variant="secondary" onClick={() => dirIn.current?.click()}><FolderOpen className="h-4 w-4" />Chọn thư mục</Button>
        </div>
        <input ref={fileIn} type="file" multiple hidden accept={def.accept.join(',')} onChange={fromInput} />
        <input ref={dirIn} type="file" hidden multiple onChange={fromInput} {...({ webkitdirectory: '', directory: '' } as any)} />
        {picked.length > 0 && <div className="mt-3 rounded-md border p-2 text-sm">
          <div className="flex items-center justify-between gap-2"><span><b>{picked.length}</b> file · {fmtBytes(totalBytes)}</span><Button size="sm" variant="ghost" onClick={() => { setPicked([]); setSkipped(0); }}><X className="h-4 w-4" />Bỏ chọn</Button></div>
          <ul className="mt-1 max-h-28 space-y-0.5 overflow-auto text-xs text-muted-foreground">{picked.slice(0, 50).map((p) => <li key={p.path + p.file.size} className="truncate">{p.path}</li>)}{picked.length > 50 && <li>… và {picked.length - 50} file khác</li>}</ul>
        </div>}
        {skipped > 0 && <p className="mt-2 text-xs text-muted-foreground">Đã bỏ qua {skipped} file không đúng loại (ví dụ ảnh, file hệ thống).</p>}
        {optionsUi && <div className="mt-3 space-y-3">{optionsUi(opts, setOpt)}</div>}
        {def.key === 'fct' && <div className="mt-3 space-y-3">
          <Field label="Bảng tỷ giá (tuỳ chọn)" hint="Chọn kết quả đã chạy ở tab Tỷ giá ngân hàng để tự điền tỷ giá mua chuyển khoản gần nhất không sau ngày hóa đơn.">{(i) => <Select id={i} value={opts.fxJobId ?? ''} onChange={(e) => setOpt('fxJobId', e.target.value)}><option value="">Không dùng — tự nhập tỷ giá trong Excel</option>{fxJobs.data?.map((j) => <option key={j.id} value={j.id}>Bảng tỷ giá {fmtDateTime(j.createdAt)} ({j.fileCount} file)</option>)}</Select>}</Field>
          {opts.fxJobId && <Field label="Ngân hàng lấy tỷ giá">{(i) => <Select id={i} value={opts.fxBank ?? ''} onChange={(e) => setOpt('fxBank', e.target.value)}><option value="">Tự chọn (ngân hàng đầu tiên trong bảng)</option>{BANKS.map((b) => <option key={b}>{b}</option>)}</Select>}</Field>}
        </div>}
        {up !== null && <div className="mt-3"><div className="mb-1 text-xs text-muted-foreground">Đang tải lên… {Math.round(up * 100)}%</div><div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${up * 100}%` }} /></div></div>}
        <Button className="mt-3 w-full" disabled={!picked.length || busy || (modeOf === 'vat' && !!opts.mst && !/^\d{10}(-?\d{3})?$/.test(opts.mst.replace(/\s/g, '')))} loading={run.isPending} onClick={() => run.mutate()}><Play className="h-4 w-4" />Xử lý và tạo file Excel</Button>
        {busy && !run.isPending && <p className="mt-2 text-xs text-muted-foreground">Đang có một tác vụ chạy. Đợi xong để chạy tiếp.</p>}
      </Card>
    </div>

    <div className="space-y-4 lg:col-span-3">
      {job && <Card>
        <CardHeader title={<span className="flex items-center gap-2">Kết quả xử lý <Badge className={STATUS[job.status]?.[1]}>{STATUS[job.status]?.[0] ?? job.status}</Badge></span>}
          actions={<>{ACTIVE.includes(job.status) && <Button size="sm" variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate()}><Square className="h-4 w-4" />Dừng</Button>}{job.status === 'DONE' && <Button size="sm" onClick={() => dl(job.id, job.resultName)}><Download className="h-4 w-4" />Tải file Excel</Button>}</>} />
        <div className="space-y-3 p-4">
          {ACTIVE.includes(job.status) && <div><div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>{job.status === 'QUEUED' ? 'Đang xếp hàng…' : `Đã xử lý ${job.progress?.done ?? 0}/${job.progress?.total ?? '?'} file`}</span><span>{pct}%</span></div><div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div></div>}
          {job.message && <p className="whitespace-pre-line rounded-md bg-success/10 p-3 text-sm">{job.message}</p>}
          {job.error && <p role="alert" className="rounded-md bg-danger/10 p-3 text-sm text-danger">{job.error}</p>}
          {job.status === 'DONE' && <p className="text-xs text-muted-foreground">Kết quả được lưu đến {job.expiresAt ? fmtDateTime(job.expiresAt) : 'khi hết hạn'}; file nguồn đã được xóa khỏi máy chủ. <b>Hãy rà soát kết quả trước khi dùng để kê khai.</b></p>}
          {!!job.log?.length && <pre ref={logRef} className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs leading-relaxed" aria-label="Nhật ký xử lý">{job.log.join('\n')}</pre>}
        </div>
      </Card>}
      <Card>
        <CardHeader title="Lịch sử gần đây" sub={`Kết quả được giữ có thời hạn rồi tự xóa.`} />
        {jobs.isLoading ? <Spinner /> : !jobs.data?.length ? <Empty title="Chưa chạy lần nào" hint="Chọn file ở bên trái rồi bấm Xử lý." /> :
          <TableWrap><thead><tr><Th>Thời gian</Th><Th>File</Th><Th>Trạng thái</Th><Th>Kết quả</Th><Th /></tr></thead><tbody>{jobs.data.map((j) => <tr key={j.id} className="border-t hover:bg-muted/40 cursor-pointer" onClick={() => setJobId(j.id)}>
            <Td className="whitespace-nowrap">{fmtDateTime(j.createdAt)}{j.userName && <div className="text-xs text-muted-foreground">{j.userName}</div>}</Td>
            <Td>{j.fileCount} <span className="text-xs text-muted-foreground">({fmtBytes(j.inputBytes)})</span></Td>
            <Td><Badge className={STATUS[j.status]?.[1]}>{STATUS[j.status]?.[0] ?? j.status}</Badge></Td>
            <Td className="max-w-[16rem] truncate text-xs text-muted-foreground" title={j.message ?? j.error ?? ''}>{(j.message ?? j.error ?? '').split('\n')[0]}</Td>
            <Td className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
              {j.status === 'DONE' && <Button size="sm" variant="ghost" aria-label="Tải kết quả" title="Tải kết quả" onClick={() => dl(j.id, j.resultName)}><Download className="h-4 w-4" /></Button>}
              {!ACTIVE.includes(j.status) && <Button size="sm" variant="ghost" aria-label="Xóa" title="Xóa" onClick={() => setDel(j)}><Trash2 className="h-4 w-4" /></Button>}
            </Td></tr>)}</tbody></TableWrap>}
      </Card>
    </div>
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa tác vụ" message="Xóa tác vụ này và file kết quả khỏi máy chủ? Việc này không thể hoàn tác." loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} />
  </div>;
}
