import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { designLanguageCss } from '@/lib/design-language';
import { environmentLabel, resolveEnvironment } from '@/lib/environment';
import './globals.css';

const label = environmentLabel(process.env.NEXT_PUBLIC_ADMIN_TARGET);

export const metadata: Metadata = {
  title: label ? `${label} | NestScout Admin` : 'NestScout Admin',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const environment = resolveEnvironment(
    process.env.NEXT_PUBLIC_ADMIN_TARGET,
    process.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL,
    process.env.NEXT_PUBLIC_ADMIN_SUPABASE_KEY,
  );
  const policy = ["connect-src 'self'" + (environment ? ' ' + environment.url : ''), "object-src 'none'", "base-uri 'none'", "form-action 'self'"].join('; ');
  return <html lang="vi">
    <head>
      {process.env.NODE_ENV === 'production' && <meta httpEquiv="Content-Security-Policy" content={policy} />}
      <style>{designLanguageCss}</style>
    </head>
    <body>{children}</body>
  </html>;
}
