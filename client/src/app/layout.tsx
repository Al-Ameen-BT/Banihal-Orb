import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import localFont from 'next/font/local';
import './globals.css';
import Providers from './providers';
import CookieBanner from '@/components/CookieBanner';

// Self-hosted (OFL, see src/fonts) so the container build needs no network.
const jakarta = localFont({
  src: '../fonts/PlusJakartaSans-latin-var.woff2',
  weight: '400 800',
  variable: '--font-jakarta',
  display: 'swap',
});

const mono = localFont({
  src: '../fonts/JetBrainsMono-latin-var.woff2',
  weight: '400 600',
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0f172a',
};

export const metadata: Metadata = {
  title: 'BanihalOrb',
  description: 'Multi-tenant security operations & client management for managed security service providers.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'BanihalOrb',
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request makes every page render per request, which is what lets
  // Next stamp the middleware's CSP nonce onto its scripts (a prerendered page
  // would carry no nonce and be blocked once CSP_MODE=enforce).
  await headers();
  return (
    <html lang="en" className={`${jakarta.variable} ${mono.variable}`}>
      <body className="font-sans antialiased bg-[var(--canvas)] text-[var(--ink)]">
        <Providers>
          {children}
        </Providers>
        <CookieBanner />
      </body>
    </html>
  );
}
