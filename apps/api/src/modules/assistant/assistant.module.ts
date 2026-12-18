import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { OPEN_STATUSES, TASK_STATUS_LABEL, addDays, diffDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { SettingsService } from '../../common/settings.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { fmt, toDate } from '../../common/date.util';
import { searchCompanyIds, normQ } from '../../common/search.util';
import { DashboardModule } from '../dashboard/dashboard.module';
import { RiskService } from '../dashboard/risk.service';

class AskBody { @IsString() @MinLength(2) @MaxLength(500) question: string; }
interface Item { type: 'task' | 'company'; id: string; label: string; detail?: string; link: string }
interface Answer { intent: string; answer: string; items: Item[]; source: 'rules'; note?: string }

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
const OPEN = OPEN_STATUSES as any;

/**
 * Trợ lý hỏi đáp: định tuyến câu hỏi tiếng Việt → truy vấn dữ liệu THẬT theo quyền của người hỏi.
 * Không dùng mô hình sinh văn bản nên không thể "bịa" số liệu; câu hỏi ngoài phạm vi được từ chối rõ ràng.
 */
@Controller('assistant') @ApiTags('assistant') @ApiBearerAuth()
export class AssistantController {
  constructor(private prisma: PrismaService, private access: AccessService, private settings: SettingsService, private risk: RiskService, private docs: RequiredDocsService) {}

  @Get('suggestions') @RequirePerms('ai:use')
  suggestions() { return ['Hôm nay tôi cần làm gì?', 'Việc nào đang quá hạn?', 'Việc nào sắp đến hạn trong 3 ngày?', 'Doanh nghiệp nào đang rủi ro?', 'Hồ sơ nào đang thiếu?', 'Ai đang quá tải?', 'Tổng quan công việc']; }

  private taskItem(t: any, today: string): Item {
    const left = diffDays(fmt(t.deadline)!, today);
    return { type: 'task', id: t.id, label: `${t.code} – ${t.title}`, detail: `${t.company.name} · ${TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL]} · ${left < 0 ? `quá hạn ${-left} ngày` : left === 0 ? 'hạn hôm nay' : `còn ${left} ngày`}${t.assignee ? ` · ${t.assignee.fullName}` : ' · chưa giao'}`, link: `/tasks/${t.id}` };
  }
  private sel = { id: true, code: true, title: true, status: true, deadline: true, company: { select: { name: true } }, assignee: { select: { fullName: true } } } as const;

  @Post('ask') @RequirePerms('ai:use')
  async ask(@CurrentUser() u: AuthUser, @Body() b: AskBody): Promise<Answer> {
    const q = fold(normQ(b.question)); const today = todayIn(await this.settings.tz(u.orgId)); const T = toDate(today);
    const scope = await this.access.taskWhere(u); const open: Prisma.TaskWhereInput = { AND: [scope, { status: { in: OPEN } }] };
    const has = (...w: string[]) => w.some((x) => q.includes(x));
    const tasks = (extra: Prisma.TaskWhereInput, take = 10) => this.prisma.task.findMany({ where: { AND: [open, extra] }, orderBy: { deadline: 'asc' }, take, select: this.sel });
    const cnt = (extra: Prisma.TaskWhereInput) => this.prisma.task.count({ where: { AND: [open, extra] } });
    const out = (intent: string, answer: string, items: Item[] = [], note?: string): Answer => ({ intent, answer, items, source: 'rules', note });

    if (has('thieu ho so', 'thieu chung tu', 'thieu tai lieu') || (has('ho so', 'chung tu', 'tai lieu') && has('thieu'))) {
      const ids = await this.docs.missingTaskIds(u.orgId, { limit: 2000 });
      const rows = ids.length ? await this.prisma.task.findMany({ where: { AND: [open, { id: { in: ids } }] }, orderBy: { deadline: 'asc' }, take: 10, select: this.sel }) : [];
      const st = await this.docs.statusFor(u.orgId, rows.map((r) => r.id)); const total = ids.length ? await this.prisma.task.count({ where: { AND: [open, { id: { in: ids } }] } }) : 0;
      return out('missing_docs', total ? `Có ${total} công việc đang thiếu hồ sơ bắt buộc.` : 'Không có công việc nào đang thiếu hồ sơ bắt buộc.', rows.map((r) => ({ ...this.taskItem(r, today), detail: `${this.taskItem(r, today).detail} · thiếu: ${st.get(r.id)?.missing.map((m) => m.label).join(', ')}` })));
    }
    if (has('qua han', 'tre han', 'tre deadline')) { const n = await cnt({ deadline: { lt: T } }); const r = await tasks({ deadline: { lt: T } }); return out('overdue', n ? `Có ${n} công việc quá hạn${n > r.length ? ` (hiển thị ${r.length} việc trễ lâu nhất)` : ''}.` : 'Không có công việc nào quá hạn. 🎉', r.map((t) => this.taskItem(t, today))); }
    const days = /(\d+)\s*ngay/.exec(q)?.[1];
    if (has('sap den han', 'sap tre', 'sap het han', 'den han') && !has('hom nay')) { const d = Math.min(Number(days ?? 7), 90); const w = { deadline: { gte: T, lte: toDate(addDays(today, d)) } }; const n = await cnt(w); const r = await tasks(w); return out('due_soon', n ? `Có ${n} công việc đến hạn trong ${d} ngày tới.` : `Không có công việc nào đến hạn trong ${d} ngày tới.`, r.map((t) => this.taskItem(t, today))); }
    if (has('hom nay', 'can lam', 'uu tien')) {
      const mine: Prisma.TaskWhereInput = { OR: [{ assigneeId: u.id }, { reviewerId: u.id, status: 'WAITING_REVIEW' }, { approverId: u.id, status: 'WAITING_APPROVAL' }] }; const w = { AND: [mine, { deadline: { lte: T } }] };
      const n = await cnt(w); const r = await tasks(w, 15); return out('today', n ? `Bạn có ${n} việc cần xử lý hôm nay (gồm việc đã quá hạn).` : 'Hôm nay bạn không có việc đến hạn hay quá hạn.', r.map((t) => this.taskItem(t, today)));
    }
    if (has('rui ro', 'nguy co', 'suc khoe')) {
      const r = (await this.risk.companies(u)).filter((x) => x.level !== 'LOW').slice(0, 8);
      return out('risk', r.length ? `${r.length} doanh nghiệp có mức rủi ro từ trung bình trở lên (cao nhất: ${r[0].name}, ${r[0].score}/100).` : 'Hiện không có doanh nghiệp nào ở mức rủi ro đáng chú ý.', r.map((c) => ({ type: 'company', id: c.companyId, label: `${c.code} – ${c.name}`, detail: `Rủi ro ${c.score}/100 (${c.level}): ${c.reasons.join('; ')}`, link: `/companies/${c.companyId}` })));
    }
    if (has('qua tai', 'workload', 'khoi luong')) {
      if (!u.permissions.has('report:view_all')) return out('forbidden', 'Bạn không có quyền xem khối lượng công việc của nhân viên khác.');
      const cap = await this.settings.get(u.orgId, 'workload'); const g = await this.prisma.task.groupBy({ by: ['assigneeId'], where: { AND: [open, { assigneeId: { not: null } }] }, _count: { _all: true }, orderBy: { _count: { assigneeId: 'desc' } }, take: 5 });
      const users = await this.prisma.user.findMany({ where: { id: { in: g.map((x) => x.assigneeId!) } }, select: { id: true, fullName: true } }); const nm = new Map(users.map((x) => [x.id, x.fullName]));
      const over = g.filter((x) => x._count._all > cap.overloadOpenTasks);
      return out('workload', over.length ? `${over.length} nhân viên vượt ngưỡng ${cap.overloadOpenTasks} việc đang mở.` : `Không ai vượt ngưỡng ${cap.overloadOpenTasks} việc đang mở. Nhiều việc nhất: ${g[0] ? `${nm.get(g[0].assigneeId!)} (${g[0]._count._all})` : 'không có dữ liệu'}.`, []);
    }
    if (has('tong quan', 'thong ke', 'tinh hinh') && !has('cong ty', 'doanh nghiep') && !/\d{10}/.test(q)) {
      const [o, od, tdy, rv, un] = await Promise.all([cnt({}), cnt({ deadline: { lt: T } }), cnt({ deadline: T }), cnt({ status: 'WAITING_REVIEW' }), cnt({ assigneeId: null })]);
      return out('summary', `Đang mở ${o} việc: ${od} quá hạn, ${tdy} đến hạn hôm nay, ${rv} chờ kiểm tra, ${un} chưa có người thực hiện.`);
    }
    // Tra cứu doanh nghiệp theo tên / MST có trong câu hỏi
    const m = /(\d{10}(?:-\d{3})?)/.exec(q); const text = m?.[1] ?? q.replace(/(doanh nghiep|cong ty|cho biet|tinh hinh|thong tin|cua|the nao|ra sao|\?)/g, '').trim();
    if (text.length >= 3) {
      const ids = await searchCompanyIds(this.prisma, u.orgId, text, 20); const cs = ids.length ? await this.prisma.company.findMany({ where: { AND: [await this.access.companyWhere(u), { id: { in: ids } }] }, take: 3, select: { id: true, code: true, name: true } }) : [];
      if (cs.length) {
        const items: Item[] = []; const lines: string[] = [];
        for (const c of cs) { const [o, od] = await Promise.all([cnt({ companyId: c.id }), cnt({ companyId: c.id, deadline: { lt: T } })]); lines.push(`${c.name}: ${o} việc đang mở, ${od} quá hạn`); items.push({ type: 'company', id: c.id, label: `${c.code} – ${c.name}`, detail: `${o} việc mở · ${od} quá hạn`, link: `/companies/${c.id}` }); }
        return out('company', lines.join('. ') + '.', items);
      }
    }
    return out('unknown', 'Tôi chưa hiểu câu hỏi này. Bạn có thể hỏi về: việc quá hạn, việc hôm nay, việc sắp đến hạn, hồ sơ đang thiếu, doanh nghiệp rủi ro, khối lượng công việc, hoặc tên/MST một doanh nghiệp.', [], 'Trợ lý chỉ trả lời dựa trên dữ liệu trong hệ thống theo quyền của bạn.');
  }
}

@Module({ imports: [DashboardModule], controllers: [AssistantController] })
export class AssistantModule {}
