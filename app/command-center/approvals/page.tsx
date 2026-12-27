import Link from 'next/link';
import { EnterpriseApprovalControls } from '@/components/EnterpriseApprovalControls';
import { getEnterpriseStore } from '@/lib/enterprise-store';
import { listServiceReviewPage, REVIEW_PAGE_SIZE } from '@/lib/intake-review-queue';

export const dynamic = 'force-dynamic';

export default async function Page({searchParams}:{searchParams:Promise<{reviewOffset?:string|string[]}>}) {
  const params=await searchParams;
  const raw=typeof params.reviewOffset==='string'?params.reviewOffset:'0';
  const parsed=/^\d+$/.test(raw)?Number(raw):0;
  const offset=Number.isSafeInteger(parsed)&&parsed>=0&&parsed%REVIEW_PAGE_SIZE===0?parsed:0;
  const [enterprise, serviceReviews] = await Promise.all([
    Promise.resolve().then(async () => {
      const store = getEnterpriseStore();
      const stats = await store.getStats();
      const queue = (await store.getQueueByPriority()).filter(item => item.status === 'new' || item.status === 'ranked').slice(0,20);
      return {stats, queue};
    }).catch(() => null),
    listServiceReviewPage(offset).catch(() => null)
  ]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 [overflow-wrap:anywhere]">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1 className="mb-2 mt-3 text-3xl font-semibold">Approvals</h1>
      <p className="muted mb-5">Enterprise approval records and service intake awaiting review. Suggestions never authorize dispatch, paid SMS or external actions.</p>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <article className="card p-4"><p className="text-sm text-slate-500">All records</p><p className="text-2xl font-semibold">{enterprise?.stats.queueCount ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">All P0</p><p className="text-2xl font-semibold">{enterprise?.stats.p0 ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">All P1</p><p className="text-2xl font-semibold">{enterprise?.stats.p1 ?? 'Unavailable'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">All P2</p><p className="text-2xl font-semibold">{enterprise?.stats.p2 ?? 'Unavailable'}</p></article>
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
                <EnterpriseApprovalControls itemId={item.itemId} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="mt-6 card p-5" aria-labelledby="service-review-heading">
        <h2 id="service-review-heading" className="text-lg font-semibold">Service intake review</h2>
        <p className="mt-2 text-sm text-slate-600">Review records {offset+1}–{offset+REVIEW_PAGE_SIZE} (newest first; only pending service requests shown). This live listing is not a total; use Older records to continue even if this page has no pending requests.</p>
        {serviceReviews === null ? <p role="alert" className="mt-3 text-sm text-amber-700">Durable service review queue unavailable; no count is confirmed.</p>
          : serviceReviews.items.length === 0 ? <p className="mt-3 text-sm text-slate-600">No pending service reviews on this page.</p>
          : <ul className="mt-4 space-y-3">{serviceReviews.items.map(item => (
            <li key={item.reviewId} className="rounded-xl border border-borderBrand p-3 text-sm">
              <p className="font-semibold text-navy">{item.title}</p>
              <p className="mt-1 text-slate-600 whitespace-pre-wrap">{item.description}</p>
              <p className="mt-1 text-xs text-slate-500">Suggested lane (not confirmed): {item.suggestion} · {item.submittedAt}</p>
              <p className="mt-1 text-xs text-slate-500">Review ID: {item.reviewId} · No technician dispatched</p>
            </li>
          ))}</ul>}
        <nav className="mt-4 flex gap-4" aria-label="Service review pages">
          {offset>0 && <Link className="badge" href={`?reviewOffset=${offset-REVIEW_PAGE_SIZE}#service-review-heading`}>Newer records</Link>}
          {serviceReviews?.hasMore && <Link className="badge" href={`?reviewOffset=${offset+REVIEW_PAGE_SIZE}#service-review-heading`}>Older records</Link>}
        </nav>
      </section>
    </main>
  );
}
