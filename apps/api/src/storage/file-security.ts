import { BadRequestException } from '@nestjs/common';
import AdmZip = require('adm-zip');

/** Phần mở rộng bị cấm tuyệt đối (kể cả bên trong file ZIP). */
export const BLOCKED_EXT = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'msp', 'js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh', 'ps1', 'psm1', 'sh', 'bash', 'jar', 'apk', 'app', 'php', 'phtml',
  'py', 'pl', 'rb', 'lnk', 'hta', 'cpl', 'reg', 'inf', 'pif', 'gadget', 'sys', 'bin', 'so', 'dylib', 'html', 'htm', 'svg', 'xhtml', 'iso', 'dmg', 'docm', 'xlsm', 'pptm',
]);

const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', pdf: 'application/pdf', xml: 'application/xml',
  csv: 'text/csv', zip: 'application/zip', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff', txt: 'text/plain',
};

const starts = (b: Buffer, ...sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);
const ascii = (b: Buffer, from: number, s: string) => b.subarray(from, from + s.length).toString('latin1') === s;

const isExecutable = (b: Buffer) =>
  starts(b, 0x4d, 0x5a) || starts(b, 0x7f, 0x45, 0x4c, 0x46) || starts(b, 0x23, 0x21) || starts(b, 0xca, 0xfe, 0xba, 0xbe) || starts(b, 0xcf, 0xfa, 0xed, 0xfe) || starts(b, 0xfe, 0xed, 0xfa, 0xce);

export interface CheckedFile { fileName: string; ext: string; mime: string; size: number }

export function sanitizeFileName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'file';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.normalize('NFC').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  return (cleaned || 'file').slice(-200);
}
export const extOf = (n: string) => (n.includes('.') ? n.split('.').pop()!.toLowerCase() : '');

export function checkUpload(file: { originalname: string; mimetype?: string; buffer: Buffer; size: number }, opts: { maxBytes: number; allowedExt: string[] }): CheckedFile {
  const fileName = sanitizeFileName(file.originalname);
  const ext = extOf(fileName);
  const fail = (m: string): never => { throw new BadRequestException(`${fileName}: ${m}`); };
  if (!file.size || !file.buffer?.length) fail('File rỗng.');
  if (file.size > opts.maxBytes) fail(`Vượt dung lượng cho phép (${Math.round(opts.maxBytes / 1048576)} MB).`);
  if (!ext) fail('Thiếu phần mở rộng tên file.');
  // Chặn mọi tên có đuôi nguy hiểm ở bất kỳ vị trí nào (vd: invoice.exe.pdf)
  if (fileName.toLowerCase().split('.').slice(1).some((e) => BLOCKED_EXT.has(e))) fail('Loại file không được phép (có thể thực thi).');
  if (!opts.allowedExt.includes(ext)) fail(`Định dạng .${ext} không được phép.`);
  const b = file.buffer;
  if (isExecutable(b)) fail('File thực thi không được phép.');
  if (file.mimetype && /x-msdownload|x-dosexec|x-sh|x-executable|javascript|x-msdos-program/i.test(file.mimetype)) fail('MIME type không được phép.');

  switch (ext) {
    case 'pdf': if (!b.subarray(0, 1024).includes('%PDF-')) fail('Nội dung không phải PDF hợp lệ.'); break;
    case 'xlsx': case 'docx': case 'zip': {
      if (!starts(b, 0x50, 0x4b, 0x03, 0x04) && !starts(b, 0x50, 0x4b, 0x05, 0x06)) fail(`Nội dung không phải file .${ext} hợp lệ.`);
      inspectZip(b, ext !== 'zip', fail);
      break;
    }
    case 'xls': case 'doc': if (!starts(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) fail(`Nội dung không phải file .${ext} hợp lệ.`); break;
    case 'png': if (!starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) fail('Nội dung không phải PNG hợp lệ.'); break;
    case 'jpg': case 'jpeg': if (!starts(b, 0xff, 0xd8, 0xff)) fail('Nội dung không phải JPEG hợp lệ.'); break;
    case 'gif': if (!ascii(b, 0, 'GIF8')) fail('Nội dung không phải GIF hợp lệ.'); break;
    case 'webp': if (!(ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'))) fail('Nội dung không phải WebP hợp lệ.'); break;
    case 'tif': case 'tiff': if (!(starts(b, 0x49, 0x49, 0x2a, 0x00) || starts(b, 0x4d, 0x4d, 0x00, 0x2a))) fail('Nội dung không phải TIFF hợp lệ.'); break;
    case 'xml': {
      const head = b.subarray(0, 4096).toString('utf8').replace(/^﻿/, '').trimStart();
      if (!head.startsWith('<')) fail('Nội dung không phải XML hợp lệ.');
      if (/<!ENTITY/i.test(b.subarray(0, 65536).toString('utf8'))) fail('XML chứa khai báo ENTITY – không được phép.');
      break;
    }
    case 'csv': case 'txt': if (b.subarray(0, 8192).includes(0)) fail('Nội dung không phải văn bản.'); break;
  }
  return { fileName, ext, mime: MIME[ext] ?? 'application/octet-stream', size: file.size };
}

function inspectZip(b: Buffer, isOffice: boolean, fail: (m: string) => never) {
  let zip: AdmZip;
  try { zip = new AdmZip(b); } catch { return fail('File nén bị hỏng.'); }
  const entries = zip.getEntries();
  if (entries.length > 5000) fail('File nén có quá nhiều tập tin.');
  let total = 0;
  for (const e of entries) {
    const n = e.entryName.replace(/\\/g, '/');
    if (n.startsWith('/') || n.split('/').includes('..')) fail('File nén chứa đường dẫn không hợp lệ.');
    total += e.header.size;
    if (isOffice) continue;
    if (e.isDirectory) continue;
    const parts = n.toLowerCase().split('/').pop()!.split('.').slice(1);
    if (parts.some((x) => BLOCKED_EXT.has(x))) fail(`File nén chứa tập tin không được phép: ${n}`);
  }
  if (total > 1024 * 1024 * 1024 || (b.length > 0 && total / b.length > 200 && total > 50 * 1024 * 1024)) fail('File nén có dấu hiệu zip-bomb.');
  if (isOffice && !entries.some((e) => e.entryName === '[Content_Types].xml')) fail('File Office không hợp lệ.');
  if (isOffice && entries.some((e) => /vbaProject\.bin$/i.test(e.entryName))) fail('File Office chứa macro không được phép.');
}
