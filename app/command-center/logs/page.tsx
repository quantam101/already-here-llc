import Link from 'next/link';
import { getRecentAudit } from '@/lib/audit';
import { getLevel4Events } from '@/lib/level4-resiliency';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const auditEvents = await getRecentAudit(20).catch(() => []);
  const runtimeEvents = getLevel4Events().slice(-20).reverse();

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Logs</h1>
      <p className="muted">Recent operator audit events and Level 4 runtime events. Empty sections mean no matching events exist in this runtime.</p>
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-lg font-semibold">Audit events</h2>
          {auditEvents.length === 0 ? <p className="mt-3 text-sm text-slate-600">No audit events are currently available.</p> : (
            <ul className="mt-4 space-y-3">
              {auditEvents.map((event, index) => (
                <li key={`${event.timestamp}-${index}`} className="rounded-xl border border-borderBrand p-3 text-sm">
                  <p className="font-semibold text-navy">{event.action}</p>
                  <p className="mt-1 text-slate-600">{event.actor ?? 'unknown actor'} · {event.resource ?? 'unspecified resource'}</p>
                  <p className="mt-1 text-xs text-slate-500">{event.timestamp}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-5">
          <h2 className="text-lg font-semibold">Runtime events</h2>
          {runtimeEvents.length === 0 ? <p className="mt-3 text-sm text-slate-600">No Level 4 runtime events have been recorded in this process.</p> : (
            <ul className="mt-4 space-y-3">
              {runtimeEvents.map((event) => (
                <li key={event.id} className="rounded-xl border border-borderBrand p-3 text-sm">
                  <p className="font-semibold text-navy">{event.type} · {event.status}</p>
                  <p className="mt-1 text-slate-600">{event.source} · attempts {event.attempts}{event.deterministicFallback ? ' · deterministic fallback' : ''}</p>
                  <p className="mt-1 text-xs text-slate-500">created {event.createdAt}{event.committedAt ? ` · committed ${event.committedAt}` : ''}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
