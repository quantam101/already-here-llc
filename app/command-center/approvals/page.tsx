import Link from 'next/link';
import { getEnterpriseStore } from '@/lib/enterprise-store';
import { listPendingServiceReviews } from '@/lib/intake-review-queue';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const [enterprise, serviceReviews] = await Promise.all([
    Promise.resolve().then(async () => {
      const store = getEnterpriseStore();
      const stats = await store.getStats();
      const queue = (await store.getQueueByPriority()).filter(item => item.status === 'new' || item.status === 'ranked').slice(0,20);
      return {stats, queue};
    }).catch(() => null),
    listPendingServiceReviews().catch(() => null)
  ]);

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Approvals</h1>
      <p className="muted">Enterprise approval records and service intake awaiting review. Suggestions never authorize dispatch, paid SMS or external actions.</p>
      <section className="grid gap-4 md:grid-cols-4">
        <article className="card p-4"><p className="text-sm text-slate-500">Queue</p><p className="text-2xl font-semibold">{enterprise?.stats.queueCount ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P0</p><p className="text-2xl font-semibold">{enterprise?.stats.p0 ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P1</p><p className="text-2xl font-semibold">{enterprise?.stats.p1 ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">P2</p><p className="text-2xl font-semibold">{enterprise?.stats.p2 ?? 'Unavailable'}</p></article>
      </section>
      <section className="mt-6 card p-5">
        <h2 className="text-lg font-semibold">Highest-priority items</h2>
        {enterprise === null ? (
          <p role="alert" className="mt-3 text-sm text-amber-700">Approval queue unavailable. Counts cannot be confirmed.</p>
        ) : enterprise.queue.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No pending approval items found in the shared queue.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {enterprise.queue.map((item) => (
              <li key={item.itemId} className="rounded-xl border border-borderBrand p-3 text-sm">
                <div className="flex flex-wrap gap-2 font-semibold text-navy"><span>{item.priority}</span><span>{item.title}</span><span className="text-slate-500">{item.status}</span></div>
                <p className="mt-1 text-slate-600">{item.body}</p>
                <p className="mt-1 text-xs text-slate-500">{item.process} · {item.lane} · estimated value ${item.estimatedValue}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="mt-6 card p-5" aria-labelledby="service-review-heading">
        <h2 id="service-review-heading" className="text-lg font-semibold">Service intake review</h2>
        <p className="mt-2 text-sm text-slate-600">Up to 20 requests from the latest 200 canonical review records. This is not the full queue count. Confirm scope and service separately before dispatch.</p>
        {serviceReviews === null ? <p role="alert" className="mt-3 text-sm text-amber-700">Durable service review queue unavailable; no count is confirmed.</p>
          : serviceReviews.length === 0 ? <p className="mt-3 text-sm text-slate-600">No pending service reviews in this bounded view.</p>
          : <ul className="mt-4 space-y-3">{serviceReviews.map(item => (
            <li key={item.reviewId} className="rounded-xl border border-borderBrand p-3 text-sm">
              <p className="font-semibold text-navy">{item.title}</p>
              <p className="mt-1 text-slate-600 whitespace-pre-wrap">{item.description}</p>
              <p className="mt-1 text-xs text-slate-500">Suggested lane (not confirmed): {item.suggestion} · {item.submittedAt}</p>
              <p className="mt-1 text-xs text-slate-500">Review ID: {item.reviewId} · No technician dispatched</p>
            </li>
          ))}</ul>}
      </section>
    </main>
  );
}
