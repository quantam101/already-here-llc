import Link from 'next/link';
import { isCanonicalStoreDurable, getCanonicalStoreMode } from '@/lib/canonical-store';
import { PROTECTED_PREFIXES } from '@/lib/route-policy';

export const dynamic = 'force-dynamic';

function yesNo(value: boolean): string {
  return value ? 'yes' : 'no';
}

export default function Page() {
  const internalKeyConfigured = Boolean(process.env.AHFOS_INTERNAL_API_KEY || process.env.GINC_ADMIN_KEY);
  const opsPortalConfigured = Boolean(process.env.OPS_PORTAL_PASSWORD);
  const upstashConfigured = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
  const durableStore = isCanonicalStoreDurable();
  const storeMode = getCanonicalStoreMode();

  const checks = [
    ['Operator portal password configured', opsPortalConfigured, 'Protected operator pages fail closed when unset.'],
    ['Internal API key configured', internalKeyConfigured, 'Sensitive operational APIs require an internal key or valid operator Basic auth.'],
    ['Durable canonical store', durableStore, `Current store mode: ${storeMode}. Volatile memory is not treated as production persistence.`],
    ['Shared Upstash rate-limit backend', upstashConfigured, 'Production dispatch protection requires shared rate limiting rather than per-instance memory.']
  ] as const;

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Security</h1>
      <p className="muted">Runtime authentication, persistence, and edge-policy posture. Secret values are never displayed.</p>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Runtime controls</h2>
        <ul className="mt-4 space-y-3">
          {checks.map(([label, ok, detail]) => (
            <li key={label} className="rounded-xl border border-borderBrand p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold text-navy">{label}</p>
                <span className={ok ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>{yesNo(ok)}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600">{detail}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Protected operator surfaces</h2>
        <p className="mt-2 text-sm text-slate-600">These page prefixes require Basic authentication through the edge proxy. API routes enforce their own operator/internal authorization.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {PROTECTED_PREFIXES.map((prefix) => <span key={prefix} className="rounded-full border px-3 py-1 font-mono text-xs font-semibold" style={{ backgroundColor: '#101f34', borderColor: '#31527a', color: '#f8fafc' }}>{prefix}</span>)}
        </div>
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Edge headers</h2>
        <p className="mt-2 text-sm text-slate-600">Responses are issued with a restrictive content-security policy, frame denial, MIME sniffing protection, strict transport security, referrer minimization, permissions policy, DNS prefetch control, and per-request IDs. Protected responses are private, no-store, and noindex.</p>
      </section>
    </main>
  );
}
