import { NextRequest, NextResponse } from 'next/server';

const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/terms', '/privacy', '/403', '/server-error', '/health'];

// Files that must be reachable without a session. Web Push service workers and
// PWA manifests are fetched by the browser with no cookies from the origin root.
// robots.txt/sitemap.xml: crawlers and scanners probe them; a 404 beats a bodied
// 307-to-login with no Content-Type (ZAP "Content-Type Header Missing").
const PUBLIC_FILES = ['/sw.js', '/manifest.webmanifest', '/manifest.json', '/robots.txt', '/sitemap.xml'];

// ─── Content Security Policy (security audit F-07 follow-up) ─────────────────
// A per-request nonce lets Next's own inline bootstrap scripts run while any
// injected script does not; 'strict-dynamic' extends trust only to scripts those
// load. Next reads the nonce from the REQUEST's CSP header and stamps it on its
// scripts, which is why the policy is set on the request as well as the response.
//
// Enforced by default: UAT ran report-only with 0 violations on every page.
// CSP_MODE=report-only is the escape hatch (logs violations, blocks nothing) if a
// new page trips it. BUILD-TIME: Next inlines this middleware's env when building,
// so it must be set for `npm run build` (the image build), not at runtime.
function contentSecurityPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // <style>/<link> need the nonce; only style="" attributes stay inline — React
    // style props, framer-motion and recharts set them, and they cannot run script.
    // Dev keeps 'unsafe-inline' for elements: hot reload injects <style> tags.
    `style-src 'self' 'nonce-${nonce}'`,
    `style-src-elem 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function withCsp(req: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  const header = process.env.CSP_MODE === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
  res.headers.set(header, policy);
  return res;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    PUBLIC_FILES.includes(pathname) ||
    PUBLIC_PATHS.some((p) => pathname.startsWith(p)) ||
    pathname.match(/\.(png|jpg|jpeg|gif|svg|ico)$/i)
  ) {
    return withCsp(req);
  }

  // accessToken lives 15 minutes; the session behind it lives 7 days and the axios
  // interceptor renews it transparently on the first 401. Gating on accessToken ALONE
  // therefore bounced anyone idle for a quarter of an hour to /login mid-session — and
  // because refreshToken is path-scoped to /api/auth, browsers never send it here, so
  // there is nothing else for this to see. `hasSession` (server/src/modules/auth/
  // auth.controller.ts) is a value-less marker set at path '/' for exactly that reason:
  // it says a refreshable session should exist, and nothing more.
  //
  // This is a UX gate, never the security boundary. Every /api route is independently
  // gated by authMiddleware, and RoleGuard redirects client-side once /users/me
  // resolves — so the worst a stale marker buys is an app shell that bounces itself.
  if (!req.cookies.has('accessToken') && !req.cookies.has('hasSession')) {
    return NextResponse.redirect(new URL('/login', req.url));
  }

  return withCsp(req);
}

export const config = {
  // Exclude /api/* — those are proxied to the backend (next.config rewrites) and
  // authenticate via their own httpOnly cookie / 401s. If the page-auth middleware
  // ran on them it would 307-redirect the login POST itself to /login, breaking
  // sign-in (the client then shows a bogus "undefined" verification screen).
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
