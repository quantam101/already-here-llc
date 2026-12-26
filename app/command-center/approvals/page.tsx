import Link from 'next/link';
import { getEnterpriseStore } from '@/lib/enterprise-store';

export const dynamic = 'force-dynamic';

export default function Page() {
  const store = getEnterpriseStore();
  const stats = store.getStats();
  const queue = store.getQueueByPriority().filter((item) => item.status === 'new').slice(0, 20);

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Approvals</h1>
      <p className="muted">Owner approval queue from the enterprise store. Counts are live in this runtime; empty means no queued work is present.</p>
      <section className="grid gap-4 md:grid-cols-4">
        <article className="card p-4"><p className="text-sm text-slate-500">Queue</p><p className="text-2xl font-semibold">{stats.queueCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P0</p><p className="text-2xl font-semibold">{stats.p0}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P1</p><p className="text-2xl font-semibold">{stats.p1}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P2</p><p className="text-2xl font-semibold">{stats.p2}</p></article>
      </section>
      <section className="mt-6 card p-5">
        <h2 className="text-lg font-semibold">Highest-priority items</h2>
        {queue.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No approval items are currently queued in this runtime.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {queue.map((item) => (
              <li key={item.itemId} className="rounded-xl border border-borderBrand p-3 text-sm">
                <div className="flex flex-wrap gap-2 font-semibold text-navy"><span>{item.priority}</span><span>{item.title}</span><span className="text-slate-500">{item.status}</span></div>
                <p className="mt-1 text-slate-600">{item.body}</p>
                <p className="mt-1 text-xs text-slate-500">{item.process} · {item.lane} · estimated value ${item.estimatedValue}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
