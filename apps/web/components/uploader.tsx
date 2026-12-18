'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, AlertTriangle, Upload, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { cn, fmtBytes } from '@/lib/utils';
import { Button } from './ui';

export interface UploadCtx { companyId?: string; periodId?: string; categoryId?: string; taskId?: string; checklistItemId?: string }

/** Vùng kéo-thả / chọn nhiều file. Ngữ cảnh (DN, kỳ, loại, việc) được cố định tại thời điểm bấm tải lên để không bị lẫn khi người dùng đổi bộ lọc. */
export function Uploader({ ctx, compact, onDone, hint }: { ctx: UploadCtx; compact?: boolean; onDone?: () => void; hint?: string }) {
  const qc = useQueryClient(); const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false); const [busy, setBusy] = useState(false); const [results, setResults] = useState<any[] | null>(null);
  const send = async (files: File[]) => {
    if (!files.length) return;
    const snapshot = { ...ctx }; setBusy(true); setResults(null);
    try {
      // Chia lượt: tối đa 50 file và ~250 MB mỗi yêu cầu (máy chủ giới hạn tổng dung lượng một lượt) – kết quả gộp lại.
      const groups: File[][] = []; let cur: File[] = []; let size = 0;
      for (const f of files) { if (cur.length && (cur.length >= 50 || size + f.size > 250 * 1024 * 1024)) { groups.push(cur); cur = []; size = 0; } cur.push(f); size += f.size; }
      if (cur.length) groups.push(cur);
      const all: any[] = []; const s = { total: 0, confirmed: 0, needsConfirmation: 0, failed: 0 };
      for (const g of groups) {
        try {
          const fd = new FormData(); Object.entries(snapshot).forEach(([k, v]) => v && fd.append(k, v)); g.forEach((f) => fd.append('files', f));
          const r = await api<any>('/documents/upload', { form: fd }); all.push(...r.results);
          s.total += r.summary.total; s.confirmed += r.summary.confirmed; s.needsConfirmation += r.summary.needsConfirmation; s.failed += r.summary.failed;
        } catch (e: any) { g.forEach((f) => all.push({ fileName: f.name, ok: false, error: e.message })); s.total += g.length; s.failed += g.length; }
        setResults([...all]);
      }
      toast[s.failed ? 'warning' : 'success'](`Đã xử lý ${s.total} file: ${s.confirmed} đã xếp, ${s.needsConfirmation} cần xác nhận${s.failed ? `, ${s.failed} lỗi` : ''}.`);
      ['documents', 'vault', 'task', 'doc-required', 'company-overview', 'dash-summary'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onDone?.();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return <div>
    <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); send([...e.dataTransfer.files]); }}
      className={cn('flex flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition', compact ? 'gap-1 p-3' : 'gap-2 p-8', drag ? 'border-primary bg-primary/5' : 'border-border')}>
      <Upload className={cn('text-muted-foreground', compact ? 'h-4 w-4' : 'h-7 w-7')} />
      <p className="text-sm">{busy ? 'Đang tải lên…' : 'Kéo thả file vào đây hoặc'}</p>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => input.current?.click()}>Chọn file</Button>
      <input ref={input} type="file" multiple hidden onChange={(e) => send([...(e.target.files ?? [])])} aria-label="Chọn file tải lên" />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
    {results && <ul className="mt-2 space-y-1 text-sm">{results.map((r, i) => <li key={i} className="flex items-start gap-2">{!r.ok ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" /> : r.status === 'NEEDS_CONFIRMATION' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />}<span className="min-w-0"><span className="break-all">{r.fileName}</span> <span className="text-xs text-muted-foreground">{!r.ok ? r.error : r.action === 'SKIPPED_DUPLICATE' ? 'Trùng file đã có — bỏ qua' : r.action === 'NEW_VERSION' ? 'Đã tạo phiên bản mới' : r.status === 'NEEDS_CONFIRMATION' ? `CẦN XÁC NHẬN${r.confidence != null ? ` (độ tin cậy ${Math.round(r.confidence * 100)}%)` : ''}` : 'Đã xếp đúng thư mục'}</span></span></li>)}</ul>}
  </div>;
}
export { fmtBytes };
