import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ALERT_DAYS_DEFAULT } from '@taxflow/shared';

export const SETTING_DEFAULTS = {
  general: { timezone: 'Asia/Ho_Chi_Minh', language: 'vi', dateFormat: 'DD/MM/YYYY', weekStart: 1 },
  alerts: { days: ALERT_DAYS_DEFAULT, overdueDaily: true },
  upload: {
    maxFileMb: 50,
    allowedExtensions: ['xlsx', 'xls', 'docx', 'doc', 'pdf', 'xml', 'csv', 'zip', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'txt'],
    autoAssignThreshold: 0.85,
  },
  risk: {
    weights: { overdue: 15, missingDocs: 10, nearDeadline: 5, revisions: 4, staleReview: 3, unassigned: 20, noReviewer: 5 },
    thresholds: { medium: 25, high: 50, critical: 75 },
  },
  capacity: { maxTasksPerUser: 60, maxCompaniesPerUser: 60, maxDeadlines7dPerUser: 25, maxOverduePerUser: 5 },
  briefing: { enabled: true, hour: 7, minute: 30 },
  email: { enabled: true, fromName: 'TaxFlow' },
  workload: { overloadOpenTasks: 40 },
  // Nghĩa vụ thuế: ngày nghỉ/lễ do tổ chức tự nhập (hệ thống không điền sẵn), dời hạn sang ngày làm việc kế tiếp, nguyên tắc 4 mắt.
  obligations: { rollToBusinessDay: false, holidays: [] as string[], weekendDays: [0, 6] as number[], requireDifferentConfirmer: false },
  // Bảo mật tài khoản: 0 = mật khẩu không hết hạn; require2fa = bắt buộc mọi nhân viên bật xác thực 2 bước.
  security: { passwordMaxAgeDays: 0, require2fa: false },
  // AI/OCR (V5 Phase 4–5): MẶC ĐỊNH TẮT; tổ chức tự bật. allowExternal chỉ là cờ đồng ý — hiện chưa có nhà cung cấp bên ngoài nào được kết nối.
  ai: { enabled: false, allowExternal: false, monthlyJobLimit: 500, maxFileMb: 25 },
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

@Injectable()
export class SettingsService {
  private cache = new Map<string, { v: any; exp: number }>();
  constructor(private prisma: PrismaService) {}

  async get<K extends SettingKey>(orgId: string, key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
    const ck = `${orgId}:${key}`;
    const hit = this.cache.get(ck);
    if (hit && hit.exp > Date.now()) return hit.v;
    const row = await this.prisma.setting.findUnique({ where: { organizationId_key: { organizationId: orgId, key } } });
    const base: any = SETTING_DEFAULTS[key];
    const v = row ? this.merge(base, row.value) : base;
    this.cache.set(ck, { v, exp: Date.now() + 30_000 });
    return v;
  }
  async set(orgId: string, key: SettingKey, value: unknown) {
    await this.prisma.setting.upsert({
      where: { organizationId_key: { organizationId: orgId, key } },
      create: { organizationId: orgId, key, value: value as any }, update: { value: value as any },
    });
    this.cache.delete(`${orgId}:${key}`);
  }
  async all(orgId: string) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(SETTING_DEFAULTS) as SettingKey[]) out[k] = await this.get(orgId, k);
    return out;
  }
  async tz(orgId: string) { return (await this.get(orgId, 'general')).timezone; }
  private merge(base: any, over: any): any {
    if (Array.isArray(base) || typeof base !== 'object' || base === null || typeof over !== 'object' || over === null || Array.isArray(over)) return over ?? base;
    const o: any = { ...base };
    for (const k of Object.keys(over)) o[k] = this.merge(base[k], over[k]);
    return o;
  }
}
