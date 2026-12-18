import { registerDecorator, ValidationOptions } from 'class-validator';

/** Chuỗi ngày YYYY-MM-DD hợp lệ (kiểm tra cả ngày thật, vd 2026-02-30 là sai). */
export function IsIsoDate(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isIsoDate', target: object.constructor, propertyName, options: { message: 'Ngày không hợp lệ (định dạng YYYY-MM-DD).', ...options },
      validator: {
        validate(v: unknown) {
          if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
          const d = new Date(`${v}T00:00:00Z`);
          return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v;
        },
      },
    });
}
