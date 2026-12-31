// Server-owned deployment metadata, never a request header or query parameter.
// Vercel previews must never inherit production outbound capabilities.
type Env = Record<string, string | undefined>;

export function isPreviewIsolation(env: Env = process.env): boolean {
  return env.AH_PREVIEW_ISOLATION === '1' || env.VERCEL_ENV === 'preview' ||
    (env.VERCEL === '1' && env.VERCEL_ENV !== 'production');
}

export function hasIsolatedPreviewStore(env: Env = process.env): boolean {
  return env.CANONICAL_STORE_TYPE === 'upstash' &&
    env.ENTERPRISE_STORE_TYPE === 'upstash' &&
    /^ah-preview-[a-z0-9_-]{8,96}$/i.test(env.CANONICAL_REDIS_PREFIX ?? '') &&
    Boolean(env.UPSTASH_REDIS_REST_URL?.trim() && env.UPSTASH_REDIS_REST_TOKEN?.trim());
}

export function isPreviewFixtureEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.invalid$/i.test(email);
}

// Only dedicated sandbox API routes can call Stripe in an isolated preview.
export function hasServiceSandboxCredentials(env:Env=process.env):boolean {
  return env.AH_SERVICE_TEST_PAYMENTS_ENABLED==='1' && /^(?:sk|rk)_test_[A-Za-z0-9_]+$/.test(env.STRIPE_SERVICE_TEST_SECRET_KEY??'');
}
const serviceSandboxRoutes=new Set(['/api/enterprise/service-test-checkout','/api/enterprise/service-test-reconcile']);
const serviceSandboxWebhook='/api/enterprise/service-test-webhook';

const previewDataRoutes = new Set([
  '/api/dispatch',
  '/api/revenue-command-spine/intake',
  '/api/enterprise/orchestrator',
  '/api/enterprise/approvals',
  '/api/enterprise/service-bookings'
]);
const previewProbeRoutes = new Set(['/api/dispatch','/api/phoenix-cabling-lead','/api/phoenix-cabling-guide']);

export function previewAccess(path: string, method: string, query: URLSearchParams, env: Env = process.env): 'allow'|'blocked'|'store_unavailable' {
  if (!isPreviewIsolation(env)) return 'allow';
  const normalized=path.toLowerCase().replace(/\/+$/, '') || '/';
  const read = method === 'GET' || method === 'HEAD';
  if (normalized === '/api' || normalized.startsWith('/api/')) {
    if(normalized==='/api/analytics/events')return method==='POST'?(hasIsolatedPreviewStore(env)?'allow':'store_unavailable'):'blocked';
    if(normalized==='/api/enterprise/analytics')return read?(hasIsolatedPreviewStore(env)?'allow':'store_unavailable'):'blocked';
    if(normalized===serviceSandboxWebhook){
      if(method!=='POST'||!hasServiceSandboxCredentials(env)||!/^whsec_\S+$/.test(env.STRIPE_SERVICE_TEST_WEBHOOK_SECRET??''))return 'blocked';
      return hasIsolatedPreviewStore(env)?'allow':'store_unavailable';
    }
    if(serviceSandboxRoutes.has(normalized)){
      if(method!=='POST'||!hasServiceSandboxCredentials(env))return 'blocked';
      return hasIsolatedPreviewStore(env)?'allow':'store_unavailable';
    }

    // A small reviewed allowlist; all other API routes (even GETs) may perform
    // provider calls or mutations. No preview payments, SMS, email or AI calls.
    if (read && (previewProbeRoutes.has(normalized) ||
        (normalized === '/api/enterprise/orchestrator' && query.get('operation') === 'healthcheck_backend' && query.get('readiness') !== '1'))) return 'allow';
    if (!previewDataRoutes.has(normalized) || (!read && method !== 'POST')) return 'blocked';
    return hasIsolatedPreviewStore(env) ? 'allow' : 'store_unavailable';
  }
  // Never permit unreviewed server actions in this preview.
  if (!read) return 'blocked';
  return ['/command-center/approvals','/command-center/service-bookings','/command-center/analytics'].includes(normalized) && !hasIsolatedPreviewStore(env) ? 'store_unavailable' : 'allow';
}
