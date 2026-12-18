import * as fs from 'fs';

/**
 * Kiểm tra NỘI DUNG file khớp với đuôi file khai báo (không tin vào đuôi/tên do người dùng gửi).
 * Chặn việc đổi tên file chạy (.exe, .sh, .html…) thành .pdf/.xlsx/.zip để lọt vào hệ thống.
 * Trả về null nếu hợp lệ, hoặc câu giải thích bằng tiếng Việt.
 */
const SIG: Record<string, (b: Buffer) => boolean> = {
  '.pdf': (b) => b.subarray(0, 1024).includes('%PDF-'),
  '.zip': (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])),
  '.rar': (b) => b.subarray(0, 6).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])),
  '.7z': (b) => b.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])),
};
SIG['.xlsx'] = SIG['.zip']; SIG['.xlsm'] = SIG['.zip'];

/** Chữ ký của file chạy được / script — không bao giờ chấp nhận, bất kể đuôi. */
const EXEC: Array<[string, (b: Buffer) => boolean]> = [
  ['chương trình Windows (.exe/.dll)', (b) => b[0] === 0x4d && b[1] === 0x5a],
  ['chương trình Linux (ELF)', (b) => b.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))],
  ['chương trình macOS', (b) => [0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcffaedfe, 0xcefaedfe].includes(b.readUInt32BE(0)) && b.length >= 4],
  ['script (#!)', (b) => b[0] === 0x23 && b[1] === 0x21],
  ['trang HTML/script', (b) => /^\s*<(!doctype html|html|script|\?php)/i.test(b.subarray(0, 64).toString('latin1'))],
];

export function sniffProblem(head: Buffer, ext: string): string | null {
  ext = ext.toLowerCase();
  if (head.length === 0) return 'file rỗng';
  for (const [label, test] of EXEC) {
    if (head.length >= 4 && test(head)) return `đây là ${label}, không phải tài liệu`;
  }
  const check = SIG[ext];
  if (check) return check(head) ? null : `nội dung không phải định dạng ${ext} thật (có thể đã bị đổi đuôi)`;
  if (ext === '.csv' || ext === '.txt') return head.subarray(0, 4096).includes(0) ? 'nội dung không phải văn bản' : null;
  return null;
}

export function sniffFile(filePath: string, ext: string): string | null {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, 4096, 0);
    return sniffProblem(buf.subarray(0, n), ext);
  } finally {
    fs.closeSync(fd);
  }
}
