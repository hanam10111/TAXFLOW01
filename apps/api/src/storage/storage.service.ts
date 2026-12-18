import { Injectable, Logger } from '@nestjs/common';
import { promises as fs, createReadStream } from 'fs';
import * as path from 'path';
import { Readable } from 'stream';

export interface StorageDriver {
  put(key: string, data: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  stream(key: string): Promise<Readable>;
  remove(key: string): Promise<void>;
}

class LocalDriver implements StorageDriver {
  constructor(private root: string) {}
  private full(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Đường dẫn lưu trữ không hợp lệ');
    return p;
  }
  async put(key: string, data: Buffer) { const p = this.full(key); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, data, { mode: 0o640 }); }
  get(key: string) { return fs.readFile(this.full(key)); }
  async stream(key: string) { await fs.access(this.full(key)); return createReadStream(this.full(key)); }
  async remove(key: string) { await fs.rm(this.full(key), { force: true }); }
}

class S3Driver implements StorageDriver {
  private client: any; private cmd: any; private bucket = process.env.S3_BUCKET!;
  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const s3 = require('@aws-sdk/client-s3');
    this.cmd = s3;
    this.client = new s3.S3Client({
      region: process.env.S3_REGION ?? 'us-east-1', endpoint: process.env.S3_ENDPOINT || undefined, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
      // docker-compose / .env.example dùng S3_ACCESS_KEY_ID + S3_SECRET_ACCESS_KEY; vẫn nhận tên cũ S3_ACCESS_KEY + S3_SECRET_KEY.
      credentials: (process.env.S3_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY) ? { accessKeyId: (process.env.S3_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY)!, secretAccessKey: (process.env.S3_SECRET_ACCESS_KEY || process.env.S3_SECRET_KEY)! } : undefined,
    });
  }
  async put(key: string, data: Buffer, mime: string) { await this.client.send(new this.cmd.PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: mime, ServerSideEncryption: process.env.S3_SSE || undefined })); }
  async stream(key: string) { const r = await this.client.send(new this.cmd.GetObjectCommand({ Bucket: this.bucket, Key: key })); return r.Body as Readable; }
  async get(key: string) { const s = await this.stream(key); const chunks: Buffer[] = []; for await (const c of s) chunks.push(Buffer.from(c)); return Buffer.concat(chunks); }
  async remove(key: string) { await this.client.send(new this.cmd.DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
}

@Injectable()
export class StorageService {
  private log = new Logger('Storage');
  private driver: StorageDriver;
  constructor() {
    if ((process.env.STORAGE_DRIVER ?? 'local') === 's3') { this.driver = new S3Driver(); this.log.log('Storage: S3'); }
    else { this.driver = new LocalDriver(process.env.STORAGE_LOCAL_DIR ?? './storage'); this.log.log('Storage: local disk'); }
  }
  /** Thông tin cấu hình để hiển thị cho quản trị (không gồm khóa/mật khẩu, không gồm đường dẫn máy chủ). */
  info() {
    const s3 = (process.env.STORAGE_DRIVER ?? 'local') === 's3';
    let endpointHost: string | null = null;
    try { if (process.env.S3_ENDPOINT) endpointHost = new URL(process.env.S3_ENDPOINT).host; } catch { endpointHost = null; }
    return { driver: s3 ? 's3' : 'local', bucket: s3 ? process.env.S3_BUCKET ?? null : null, endpointHost: s3 ? endpointHost : null, region: s3 ? process.env.S3_REGION ?? 'us-east-1' : null, encryption: s3 ? !!process.env.S3_SSE : false };
  }
  put(key: string, data: Buffer, mime = 'application/octet-stream') { return this.driver.put(key, data, mime); }
  get(key: string) { return this.driver.get(key); }
  stream(key: string) { return this.driver.stream(key); }
  remove(key: string) { return this.driver.remove(key); }
}
