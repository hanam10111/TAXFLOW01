import type { Metadata, Viewport } from 'next';
import './globals.css';
import Providers from './providers';
export const metadata: Metadata = { title: { default: 'TaxFlow', template: '%s · TaxFlow' }, description: 'Quản lý công việc kế toán – thuế đa doanh nghiệp' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="vi" suppressHydrationWarning><body><Providers>{children}</Providers></body></html>;
}
