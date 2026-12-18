'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Toaster } from 'sonner';
import { useState } from 'react';
import { AuthProvider } from '@/lib/auth';
import { GlobalFilterProvider } from '@/lib/filters';
import { ApiError } from '@/lib/api';

export default function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 } } }));
  return <ThemeProvider attribute="class" defaultTheme="system" enableSystem><QueryClientProvider client={qc}><AuthProvider><GlobalFilterProvider>{children}<Toaster position="bottom-right" richColors closeButton /></GlobalFilterProvider></AuthProvider></QueryClientProvider></ThemeProvider>;
}
