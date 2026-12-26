'use client';
import dynamic from 'next/dynamic';

/**
 * Thư viện vẽ biểu đồ (recharts, khoảng 110 kB) chỉ tải khi thật sự cần vẽ, để số liệu và bảng ở Tổng quan / Báo cáo hiện ra trước.
 * Khung chờ cao bằng biểu đồ (256 px) để trang không bị nhảy.
 */
const Placeholder = () => <div role="status" aria-label="Đang tải biểu đồ" className="m-2 animate-pulse rounded bg-muted motion-reduce:animate-none" style={{ height: 240 }} />;
export const HBarChart = dynamic(() => import('./charts').then((m) => m.HBarChart), { ssr: false, loading: Placeholder });
export const VBarChart = dynamic(() => import('./charts').then((m) => m.VBarChart), { ssr: false, loading: Placeholder });
export const DonutChart = dynamic(() => import('./charts').then((m) => m.DonutChart), { ssr: false, loading: Placeholder });
export const TrendChart = dynamic(() => import('./charts').then((m) => m.TrendChart), { ssr: false, loading: Placeholder });
