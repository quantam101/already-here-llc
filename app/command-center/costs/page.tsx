import Link from 'next/link';
import { getFleetSummary } from '@/lib/agent-fleet';
import { getEnterpriseStore } from '@/lib/enterprise-store';
import { getLevel4RuntimeSnapshot } from '@/lib/level4-resiliency';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const fleet = getFleetSummary();
  const enterprise = await Promise.resolve().then(() => getEnterpriseStore().getStats()).catch(() => null);
  const runtime = getLevel4RuntimeSnapshot();
  const missingProviders = Object.entries(runtime.providers).filter(([, status]) => status === 'missing').map(([name]) => name);

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Costs</h1>
      <p className="muted">Live zero-spend budget and provider posture. These are configured caps and runtime facts, not accounting estimates.</p>
      <section className="grid gap-4 md:grid-cols-3">
        <article className="card p-4"><p className="text-sm text-slate-500">Fleet max cost cap</p><p className="text-2xl font-semibold">${fleet.maxCostUsd}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Max runs/day cap</p><p className="text-2xl font-semibold">{fleet.maxRunsPerDay}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Enterprise events</p><p className="text-2xl font-semibold">{enterprise?.eventCount ?? 'Unavailable'}</p></article>
      </section>
      <section className="card mt-6 p-5">
        <h2 className="text-lg font-semibold">Provider availability</h2>
        <p className="mt-2 text-sm text-slate-600">Missing providers are not mocked or billed. Current missing providers: <strong>{missingProviders.length ? missingProviders.join(', ') : 'none'}</strong>.</p>
        <div className="mt-4 grid gap-2 md:grid-cols-2">
          {Object.entries(runtime.providers).map(([provider, status]) => (
            <div key={provider} className="flex items-center justify-between rounded-xl border border-borderBrand px-3 py-2 text-sm">
              <span className="font-medium text-navy">{provider}</span>
              <span className={status === 'missing' ? 'text-amber-700' : 'text-emerald-700'}>{status}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Zero-spend enforcement</h2>
        <p className="mt-2 text-sm text-slate-600">Every registered fleet agent carries a $0 maximum-cost budget. Paid API calls, paid ad launches, credential changes, money movement, external submissions, and production deploys remain approval-blocked or forbidden by policy.</p>
      </section>
    </main>
  );
}
