/** @type {import('next').NextConfig} */
const API = process.env.API_URL ?? 'http://localhost:4000';
const TAXAI = process.env.TAXAI_URL ?? 'http://localhost:5000';
export default {
  output: 'standalone',
  reactStrictMode: true,
  transpilePackages: ['@taxflow/shared'],
  poweredByHeader: false,
  // Tải lên công cụ đi qua rewrite /api → API. Mặc định Next chỉ giữ 10 MB đầu của nội dung và ngắt sau 30 giây,
  // nên file lớn (vd. file .zip hàng chục MB) báo "Không tải lên được". Nâng lên cho khớp giới hạn của API (500 MB/file).
  experimental: { middlewareClientMaxBodySize: '600mb', proxyTimeout: 30 * 60 * 1000 },
  // Cùng origin với web → cookie refresh (httpOnly, SameSite=Strict) hoạt động mà không cần CORS rộng.
  // TaxAI (mục Công cụ) chạy ở dịch vụ riêng, truy cập qua cùng origin để cookie đăng nhập một lần hoạt động.
  async rewrites() { return [{ source: '/api/:path*', destination: `${API}/api/:path*` }, { source: '/taxai/:path*', destination: `${TAXAI}/taxai/:path*` }]; },
  // Chống nhúng khung (clickjacking) mọi nơi, trừ /taxai được nhúng vào chính trang Công cụ (cùng origin).
  async headers() {
    const common = [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'same-origin' }];
    return [
      { source: '/:path((?!taxai(?:/|$)).*)', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, ...common] },
      { source: '/taxai/:path*', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, ...common] },
    ];
  },
};
