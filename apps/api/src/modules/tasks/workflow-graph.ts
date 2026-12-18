import { TASK_STATUS_LABEL } from '@taxflow/shared';

export interface EdgeLike { fromStatus: string; toStatus: string; conditions?: string[] }
export interface FlagsLike { requireReview: boolean; requireApproval: boolean }

/** Điều kiện của cạnh có đúng với cấu hình workflow không (cần kiểm tra / cần duyệt). */
export function conditionOk(c: string, f: FlagsLike) {
  switch (c) {
    case 'REQUIRES_REVIEW': return f.requireReview;
    case 'NO_REVIEW': return !f.requireReview;
    case 'REQUIRES_APPROVAL': return f.requireApproval;
    case 'NO_APPROVAL': return !f.requireApproval;
    default: return true;
  }
}
export const effectiveEdges = <E extends EdgeLike>(steps: E[], f: FlagsLike): E[] => steps.filter((s) => (s.conditions ?? []).every((c) => conditionOk(c, f)));

const FINAL = ['COMPLETED', 'CANCELLED'];
export const label = (s: string) => TASK_STATUS_LABEL[s as keyof typeof TASK_STATUS_LABEL] ?? s;

/**
 * Phân tích đồ thị trạng thái (đã áp điều kiện theo cờ của workflow):
 *  - `reachable`: trạng thái tới được từ "Chưa bắt đầu" / "Đã giao"
 *  - `canFinish`: trạng thái có đường đi tới Hoàn thành hoặc Hủy
 *  - `deadEnds`: trạng thái tới được nhưng KHÔNG có đường ra Hoàn thành/Hủy (việc rơi vào đó sẽ kẹt vĩnh viễn)
 */
export function analyseGraph(steps: EdgeLike[], f: FlagsLike) {
  const edges = effectiveEdges(steps, f);
  const fwd = new Map<string, string[]>(); const rev = new Map<string, string[]>();
  for (const e of edges) { fwd.set(e.fromStatus, [...(fwd.get(e.fromStatus) ?? []), e.toStatus]); rev.set(e.toStatus, [...(rev.get(e.toStatus) ?? []), e.fromStatus]); }
  const bfs = (seeds: string[], adj: Map<string, string[]>) => { const seen = new Set(seeds); const q = [...seeds]; while (q.length) for (const n of adj.get(q.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); } return seen; };
  const reachable = bfs(['NOT_STARTED', 'ASSIGNED'], fwd);
  const canFinish = bfs(FINAL, rev);
  const deadEnds = [...reachable].filter((s) => !canFinish.has(s));
  return { reachable, canFinish, deadEnds, edges };
}
