import { Injectable } from '@nestjs/common';
import { COMPANY_STATUS_LABEL } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/auth.types';
import { CompaniesService } from './companies.service';
import { CompanyQuery } from './companies.dto';
import { fmt } from '../../common/date.util';

@Injectable()
export class CompaniesExport {
  constructor(private prisma: PrismaService, private svc: CompaniesService) {}
  async rows(u: AuthUser, q: CompanyQuery) {
    const where = await this.svc.buildWhere(u, q);
    const ids = q.ids ? q.ids.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 5000) : null; // xuất đúng các dòng đã chọn (vẫn giao với quyền truy cập)
    const data = await this.prisma.company.findMany({ where: ids ? { AND: [where, { id: { in: ids } }] } : where, take: 50000, orderBy: { name: 'asc' }, include: { members: { include: { user: { select: { fullName: true } } } }, tags: { include: { tag: true } }, contacts: { where: { deletedAt: null }, orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }], take: 1 } } });
    const all = [
      { header: 'Mã DN', key: 'code', width: 12 }, { header: 'Tên doanh nghiệp', key: 'name', width: 40 }, { header: 'Mã số thuế', key: 'taxCode', width: 16 },
      { header: 'Loại hình', key: 'businessType' }, { header: 'Ngành nghề', key: 'industry', width: 24 }, { header: 'Địa chỉ', key: 'address', width: 40 },
      { header: 'Người đại diện', key: 'legalRepresentative', width: 22 }, { header: 'Người phụ trách', key: 'primary', width: 22 }, { header: 'Nhóm', key: 'groupName' },
      { header: 'Trạng thái', key: 'status' }, { header: 'Gói dịch vụ', key: 'servicePackage' }, { header: 'Bắt đầu DV', key: 'start' }, { header: 'Kết thúc DV', key: 'end' },
      { header: 'Mức rủi ro', key: 'riskLevel' }, { header: 'Điểm sức khỏe', key: 'healthScore' }, { header: 'Tags', key: 'tags', width: 24 }, { header: 'Ghi chú', key: 'notes', width: 30 },
      { header: 'Người liên hệ', key: 'contactName', width: 22 }, { header: 'Email liên hệ', key: 'contactEmail', width: 26 }, { header: 'SĐT liên hệ', key: 'contactPhone', width: 16 },
    ];
    const want = q.columns ? new Set(q.columns.split(',').map((x) => x.trim())) : null;
    const cols = want ? all.filter((c) => want.has(c.key)) : all;
    const rows = data.map((c) => ({
      ...c, status: COMPANY_STATUS_LABEL[c.status], primary: c.members.filter((m) => m.memberRole === 'PRIMARY').map((m) => m.user.fullName).join(', '),
      start: fmt(c.serviceStartDate), end: fmt(c.serviceEndDate), tags: c.tags.map((t) => t.tag.name).join(', '),
      contactName: c.contacts[0]?.fullName ?? '', contactEmail: c.contacts[0]?.email ?? '', contactPhone: c.contacts[0]?.phone ?? '',
    }));
    return { cols, rows };
  }
}
