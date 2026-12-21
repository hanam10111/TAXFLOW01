import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { reportError } from './metrics';

const FIELD_LABEL: Record<string, string> = { taxCode: 'Mã số thuế', code: 'Mã', email: 'Email', name: 'Tên', key: 'Khóa' };

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private log = new Logger('Exception');
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    const requestId = randomUUID();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Không thể thực hiện thao tác. Vui lòng thử lại hoặc liên hệ quản trị viên.';
    let errors: string[] | undefined;
    let code: string | undefined;

    if (e instanceof HttpException) {
      status = e.getStatus();
      const r: any = e.getResponse();
      const m = typeof r === 'string' ? r : r?.message;
      if (typeof r === 'object' && typeof r?.code === 'string') code = r.code;
      if (Array.isArray(m)) { errors = m; message = 'Dữ liệu không hợp lệ.'; } else if (m) message = m;
      if (status >= 500) this.log.error(`[${requestId}] ${req.method} ${req.url} → ${e.message}`, e.stack);
    } else if (e instanceof Prisma.PrismaClientKnownRequestError) {
      switch (e.code) {
        case 'P2002': {
          status = 409;
          const t = ((e.meta?.target as string[]) ?? []).map((f) => FIELD_LABEL[f] ?? f).filter((f) => f !== 'organizationId');
          message = `Dữ liệu đã tồn tại${t.length ? ` (${t.join(', ')})` : ''}.`;
          break;
        }
        case 'P2003': status = 400; message = 'Dữ liệu tham chiếu không hợp lệ hoặc đang được sử dụng.'; break;
        case 'P2025': status = 404; message = 'Không tìm thấy dữ liệu.'; break;
        case 'P2023': status = 400; message = 'Tham số không hợp lệ.'; break; // ví dụ mã không đúng định dạng UUID
        case 'P2010': // truy vấn thô: lỗi nhập liệu của Postgres (22P02 sai định dạng, 22007/22008 ngày giờ sai, 22021 byte không hợp lệ)
          if (/\b(22P02|22007|22008|22021|22003)\b|invalid input syntax|invalid byte sequence|out of range/i.test(e.message)) { status = 400; message = 'Tham số không hợp lệ.'; break; }
          this.log.error(`[${requestId}] Prisma ${e.code}: ${e.message}`); break;
        default:
          this.log.error(`[${requestId}] Prisma ${e.code}: ${e.message}`);
      }
    } else if (e instanceof Prisma.PrismaClientValidationError) {
      // Tham số truy vấn sai kiểu/giá trị (ngày không hợp lệ, trạng thái lạ, v.v.) là lỗi của người gọi, không phải lỗi máy chủ.
      status = 400; message = 'Tham số không hợp lệ.';
      this.log.warn(`[${requestId}] ${req.method} ${req.url} → tham số không hợp lệ`);
    } else if (e && typeof e.status === 'number' && e.status >= 400 && e.status < 500 && typeof e.type === 'string') {
      // Lỗi của body-parser (JSON hỏng, body quá lớn, mã hóa sai) — trả mã 4xx thay vì 500.
      status = e.status; message = e.type === 'entity.too.large' ? 'Dữ liệu gửi lên quá lớn.' : 'Yêu cầu không hợp lệ.';
    } else if (e?.message && /invalid byte sequence for encoding|\\u0000|0x00\b|22021/.test(String(e.message))) {
      status = 400; message = 'Dữ liệu chứa ký tự không hợp lệ.'; // ký tự NUL (\0) không lưu được trong Postgres
    } else if (e?.message && /check_violation|violates check constraint|audit_logs là bảng|Tài liệu thuộc loại/.test(e.message)) {
      status = 400;
      message = /audit_logs/.test(e.message) ? 'Nhật ký hoạt động không thể bị sửa hoặc xóa.' : /Tài liệu thuộc loại/.test(e.message) ? 'Tài liệu thuộc loại này bắt buộc phải có kỳ kê khai.' : 'Dữ liệu không thỏa ràng buộc của hệ thống.';
    } else {
      this.log.error(`[${requestId}] ${req.method} ${req.url} → ${e?.message}`, e?.stack);
    }
    if (status >= 500) reportError({ requestId, method: req.method, url: req.originalUrl ?? req.url, message: String(e?.message ?? 'lỗi').slice(0, 200), stack: e?.stack });
    res.status(status).json({ statusCode: status, message, ...(code ? { code } : {}), ...(errors ? { errors } : {}), requestId });
  }
}
