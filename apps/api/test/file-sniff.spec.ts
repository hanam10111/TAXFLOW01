import { sniffProblem } from '../src/modules/tools/file-sniff';

const b = (...x: number[]) => Buffer.from(x);
describe('Kiểm tra nội dung file tải lên', () => {
  it('chấp nhận file đúng định dạng', () => {
    expect(sniffProblem(Buffer.from('%PDF-1.7\n...'), '.pdf')).toBeNull();
    expect(sniffProblem(Buffer.concat([Buffer.alloc(10), Buffer.from('%PDF-1.4')]), '.PDF')).toBeNull();   // có tiêu đề rác phía trước (hợp lệ theo chuẩn PDF)
    expect(sniffProblem(b(0x50, 0x4b, 0x03, 0x04, 1, 2), '.xlsx')).toBeNull();
    expect(sniffProblem(b(0x50, 0x4b, 0x03, 0x04, 1, 2), '.xlsm')).toBeNull();
    expect(sniffProblem(b(0x50, 0x4b, 0x05, 0x06, 0, 0), '.zip')).toBeNull();                              // zip rỗng
    expect(sniffProblem(b(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0), '.rar')).toBeNull();
    expect(sniffProblem(b(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0), '.7z')).toBeNull();
    expect(sniffProblem(Buffer.from('a,b\n1,2\n'), '.csv')).toBeNull();
    expect(sniffProblem(Buffer.from('Xin chào – văn bản UTF-8'), '.txt')).toBeNull();
  });
  it('từ chối file chạy được dù đuôi gì', () => {
    for (const ext of ['.pdf', '.xlsx', '.zip', '.txt', '.csv']) {
      expect(sniffProblem(b(0x4d, 0x5a, 0x90, 0), ext)).toMatch(/Windows/);
      expect(sniffProblem(b(0x7f, 0x45, 0x4c, 0x46, 2), ext)).toMatch(/Linux/);
      expect(sniffProblem(Buffer.from('#!/bin/bash\n'), ext)).toMatch(/script/);
      expect(sniffProblem(Buffer.from('  <!DOCTYPE html><title>x'), ext)).toMatch(/HTML/);
      expect(sniffProblem(Buffer.from('<?php echo 1;'), ext)).toMatch(/HTML/);
    }
  });
  it('từ chối nội dung không khớp đuôi', () => {
    expect(sniffProblem(Buffer.from('hello'), '.pdf')).toMatch(/\.pdf/);
    expect(sniffProblem(Buffer.from('%PDF-1.4'), '.xlsx')).toMatch(/\.xlsx/);
    expect(sniffProblem(b(0x50, 0x4b, 0x03, 0x04), '.rar')).toMatch(/\.rar/);
    expect(sniffProblem(b(0x41, 0x00, 0x42, 0x43, 0x44), '.csv')).toMatch(/văn bản/);
    expect(sniffProblem(Buffer.alloc(0), '.pdf')).toMatch(/rỗng/);
  });
});
