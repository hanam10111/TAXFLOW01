import * as ExcelJS from 'exceljs';
import type { Response } from 'express';

export interface Col { header: string; key: string; width?: number }

export async function toXlsx(sheetName: string, cols: Col[], rows: Record<string, any>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  rows.forEach((r) => ws.addRow(Object.fromEntries(cols.map((c) => [c.key, safeCell(r[c.key])]))));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Chống CSV/Excel formula injection: ô bắt đầu bằng = + - @ được thêm dấu nháy. */
export function safeCell(v: any) {
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v ?? '';
}

export function toCsv(cols: Col[], rows: Record<string, any>[]): Buffer {
  const esc = (v: any) => { const s = String(safeCell(v)); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [cols.map((c) => esc(c.header)).join(','), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))];
  return Buffer.from('﻿' + lines.join('\r\n'), 'utf8');
}

export async function sendTable(res: Response, format: string | undefined, name: string, cols: Col[], rows: Record<string, any>[]) {
  const f = format === 'csv' ? 'csv' : 'xlsx';
  const buf = f === 'csv' ? toCsv(cols, rows) : await toXlsx(name, cols, rows);
  res.setHeader('Content-Type', f === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.${f}"`);
  res.send(buf);
}
