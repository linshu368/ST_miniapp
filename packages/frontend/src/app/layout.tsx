import type { Metadata, Viewport } from 'next';
import './globals.css';
import './desktop.css';
import { Providers } from './providers';
import { SIDE_NAV_SCRIPT } from '@/lib/appearance/side-nav';
import { THEME_SCRIPT } from '@/lib/appearance/theme';
import { EARLY_STARTUP_SCRIPT } from '@/lib/perf/early-startup';

export const metadata: Metadata = {
  title: 'MiniApp',
  description: 'AI Role-playing MiniApp',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  let apiOrigin: string | undefined;
  let storageOrigin: string | undefined;
  try {
    // next.config resolves this public URL for production, preview and local builds.
    const apiUrl = new URL(process.env.NEXT_PUBLIC_API_URL ?? '');
    if (apiUrl.protocol === 'https:' || apiUrl.protocol === 'http:') apiOrigin = apiUrl.origin;
  } catch {
    // A relative API URL already uses this page's connection; it needs no hint.
  }
  try {
    const supabaseUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    if (supabaseUrl.protocol === 'https:' || supabaseUrl.protocol === 'http:') {
      storageOrigin = supabaseUrl.origin;
    }
  } catch {
    // Optional image CDN origin hint.
  }
  return (
    // 首帧脚本会按本机选择去掉 .dark，与服务端输出不同是预期内的。
    <html lang="zh" className="dark" suppressHydrationWarning>
      <head>
        <script
          id="miniapp-theme"
          dangerouslySetInnerHTML={{ __html: `${THEME_SCRIPT};${SIDE_NAV_SCRIPT}` }}
        />
        {apiOrigin ? <link rel="preconnect" href={apiOrigin} crossOrigin="anonymous" /> : null}
        {storageOrigin && storageOrigin !== apiOrigin ? (
          <link rel="preconnect" href={storageOrigin} crossOrigin="anonymous" />
        ) : null}
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <Providers>{children}</Providers>
        <script id="miniapp-startup" dangerouslySetInnerHTML={{ __html: EARLY_STARTUP_SCRIPT }} />
      </body>
    </html>
  );
}
