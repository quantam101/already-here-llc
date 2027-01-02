import { getCanonicalStore, isCanonicalStoreDurable } from '@/lib/canonical-store';
import { MEDIA_COOKIE, MEDIA_TTL_SECONDS, mediaDestination, recordMediaVisit, trackingOptOut } from '@/lib/media-attribution';
import { getRedis } from '@/lib/redis';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const target = mediaDestination(new URL(request.url));
  if (!target) return new Response('Invalid campaign link.', { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const headers = new Headers({ Location: target.destination.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (trackingOptOut(request)) {
    headers.append('Set-Cookie', MEDIA_COOKIE + '=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax');
    // Respect browser privacy preferences, including downstream UTM tracking.
    headers.set('Location', target.destination.origin + target.destination.pathname);
  } else if (isCanonicalStoreDurable()) {
    try {
      const redis = getRedis();
      // Protect durable storage against public endpoint abuse. If production
      // shared protection fails, users still reach the real landing page.
      if (process.env.NODE_ENV === 'production' && !redis) throw new Error('Shared rate limit unavailable');
      if (redis) {
        const ip = (request.headers.get(process.env.TRUSTED_IP_HEADER || 'x-real-ip') || 'unknown').slice(0, 100);
        const bucket = Math.floor(Date.now() / 60_000);
        const key = 'media:rate:' + bucket + ':' + ip;
        const [count] = await redis.multi().incr(key).expire(key, 120).exec<[number, number]>();
        if (count > 30) throw new Error('Rate limit');
      }
      const visit = await recordMediaVisit(getCanonicalStore(), request, target);
      if (visit) headers.append('Set-Cookie', MEDIA_COOKIE + '=' + visit.id + '; Max-Age=' + MEDIA_TTL_SECONDS + '; Path=/; HttpOnly; Secure; SameSite=Lax');
    } catch {
      // A destination outage must not block the customer or fabricate a visit.
    }
  }
  return new Response(null, { status: 302, headers });
}
