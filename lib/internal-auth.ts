import { timingSafeEqual } from 'crypto';
import { isAuthorizedBasic } from '@/lib/route-policy';

export function isInternalApiKeyValid(provided: string | null): boolean {
  const expectedValue = process.env.AHFOS_INTERNAL_API_KEY?.trim();
  if (!expectedValue) {
    return process.env.NODE_ENV === 'development' && process.env.ALLOW_UNAUTHENTICATED_INTERNAL_API === 'true';
  }
  if (!provided) return false;
  const expected = Buffer.from(expectedValue);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function extractInternalApiKey(headers: Headers): string | null {
  return headers.get('x-internal-api-key') || headers.get('x-api-key') || headers.get('authorization')?.replace(/^Bearer\s+/i, '') || null;
}

/**
 * Internal-bearer check for private API routes (canonical business records:
 * customers, technicians, work orders, revenue). Accepts
 * AHFOS_INTERNAL_API_KEY or GINC_ADMIN_KEY; constant-time compare.
 */
export function isInternalAuthorized(request: Request): boolean {
  const token = extractInternalApiKey(request.headers)?.trim() ?? '';
  if (!token) return false;
  const keys = [process.env.AHFOS_INTERNAL_API_KEY, process.env.GINC_ADMIN_KEY]
    .map((k) => k?.trim())
    .filter((k): k is string => !!k);
  return keys.some((key) => {
    if (key.length !== token.length) return false;
    try {
      return timingSafeEqual(Buffer.from(key), Buffer.from(token));
    } catch {
      return false;
    }
  });
}

export function isOpsPortalAuthorized(request: Request): boolean {
  const password = process.env.OPS_PORTAL_PASSWORD?.trim() ?? '';
  if (!password) return false;
  const user = process.env.OPS_PORTAL_USER?.trim() || 'ops';
  return isAuthorizedBasic(request.headers.get('authorization'), user, password);
}

/**
 * Operator authorization for browser-accessed control planes and machine
 * integrations. Browser sessions use the same Basic credentials required by
 * protected operator pages; automation uses the internal/admin Bearer or API
 * key. No operator route is implicitly public when secrets are missing.
 */
function isUnsafeBrowserBasicWrite(request: Request): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method.toUpperCase())) return false;

  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite === 'cross-site') return true;

  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return true;
    } catch {
      return true;
    }
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  return !contentType.startsWith('application/json');
}

export function isOperatorAuthorized(request: Request): boolean {
  if (isInternalAuthorized(request)) return true;
  if (!isOpsPortalAuthorized(request)) return false;
  return !isUnsafeBrowserBasicWrite(request);
}

/** Require the browser's actual origin (Next can normalize the request URL
 * hostname to localhost). The browser cannot set Host or Origin arbitrarily.
 * Never trust forwarded-host provided by a client.
 */
export function approvalSameOriginJson(request: Request): boolean {
  if (request.method.toUpperCase() !== 'POST' || request.headers.get('sec-fetch-site')?.toLowerCase() === 'cross-site') return false;
  const origin=request.headers.get('origin');
  const contentType=request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase();
  if(!origin || contentType !== 'application/json') return false;
  try {
    const url=new URL(request.url);
    const host=request.headers.get('host');
    if(host && !/^[a-z0-9.:[\]-]+$/i.test(host)) return false;
    const expected=host ? new URL(url.protocol+'//'+host).origin : url.origin;
    return origin===expected;
  } catch { return false; }
}

/** Portal credential is a capability, not proof of personal identity. */
export function approvalOperatorActor(request: Request): string | null {
  if (!isOpsPortalAuthorized(request) || !approvalSameOriginJson(request)) return null;
  const user=process.env.OPS_PORTAL_USER?.trim() || 'ops';
  return `ops_portal_operator:${user}`;
}
