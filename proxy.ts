import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isPreviewIsolation, previewAccess } from './lib/preview-isolation';
import { decideRoute, isAuthorizedBasic, OPS_PORTAL_AUTH_REALM } from './lib/route-policy';

function applySecurityHeaders(response: NextResponse) {
  // Keep the default policy restrictive while explicitly allowing the two
  // analytics providers used by the production site. GA4 remains inert unless
  // NEXT_PUBLIC_GA4_MEASUREMENT_ID contains an authorized G-... stream ID.
  const preview = isPreviewIsolation();
  const csp = [
    "default-src 'self'",
    preview ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cloud.umami.is https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline'",
    preview ? "img-src 'self' data: blob:" : "img-src 'self' data: blob: https://www.google-analytics.com https://*.google-analytics.com",
    "font-src 'self'",
    preview ? "connect-src 'self'" : "connect-src 'self' https://cloud.umami.is https://www.google-analytics.com https://*.google-analytics.com https://region1.google-analytics.com",
    "media-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; ');

  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('X-DNS-Prefetch-Control', 'off');
  response.headers.set('X-Request-Id', crypto.randomUUID());
  return response;
}

function markPrivate(response: NextResponse) {
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export function proxy(request: NextRequest) {
  const access = previewAccess(request.nextUrl.pathname, request.method, request.nextUrl.searchParams);
  if (access !== 'allow') return applySecurityHeaders(markPrivate(NextResponse.json({ok:false,error:access==='blocked'?'External or unreviewed action disabled in isolated preview':'Isolated preview store unavailable'}, {status:access==='blocked'?403:503})));
  const decision = decideRoute(request.nextUrl.pathname);
  if (isPreviewIsolation() && decision.kind==='protected' && !['/command-center/approvals','/command-center/service-bookings','/command-center/analytics'].includes(request.nextUrl.pathname.toLowerCase().replace(/\/+$/, ''))) {
    return applySecurityHeaders(markPrivate(new NextResponse('Unreviewed operator route disabled in isolated preview', {status:403})));
  }

  if (decision.kind === 'retired') {
    const target = request.nextUrl.clone();
    target.pathname = decision.to;
    target.search = '';
    return applySecurityHeaders(NextResponse.redirect(target, 308));
  }

  if (decision.kind === 'protected') {
    const password = process.env.OPS_PORTAL_PASSWORD?.trim() ?? '';
    const user = process.env.OPS_PORTAL_USER?.trim() || 'ops';

    // Fail closed: with no password configured, internal views do not exist.
    if (!password) {
      return applySecurityHeaders(markPrivate(new NextResponse('Not found', { status: 404 })));
    }

    if (!isAuthorizedBasic(request.headers.get('authorization'), user, password)) {
      const challenge = new NextResponse('Authentication required', {
        status: 401,
        headers: { 'WWW-Authenticate': `Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"` }
      });
      return applySecurityHeaders(markPrivate(challenge));
    }

    return applySecurityHeaders(markPrivate(NextResponse.next()));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)']
};
