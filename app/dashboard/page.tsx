import type { Metadata } from 'next';
import Link from 'next/link';
import { getDashboardMetrics } from '@/lib/dashboard';

export const metadata: Metadata = {
  title: 'Executive Dashboard',
  description: 'Bounded canonical operating evidence for authorized operators.',
  robots:{index:false,follow:false},
  alternates: { canonical: '/dashboard' }
};

export const dynamic = 'force-dynamic';

const sections = [
  { title: 'Field operations forms', description: 'Branded editable work-order, intake, asset, closeout and quote-to-cash forms.', action: 'Open forms', href: '/dashboard/field-operations' },
  { title: 'Technician network', description: 'Applicants, dispatch-ready technicians, and skill matching.', action: 'View network', href: '/technician-network' },
  { title: 'Work orders', description: 'Open dispatches, assignments, and closeout queue.', action: 'View work orders', href: '/dispatch' },
  { title: 'Opportunities', description: 'Qualified leads, proposals, and revenue pipeline.', action: 'View pipeline', href: '/revenue-mesh' },
  { title: 'Outreach', description: 'Warm customers, prospects, partners, and technician recruiting.', action: 'Manage outreach', href: '/outreach' },
  { title: 'Follow-ups', description: 'Open, in-progress, and overdue follow-up queue.', action: 'Manage follow-ups', href: '/followups' },
  { title: 'Asset register', description: 'Equipment, vehicles, and lifecycle maintenance records.', action: 'View assets', href: '/dashboard/assets' },
  { title: 'GINC marketplace', description: 'Vehicles, spaces, equipment listings, rentals, and matches.', action: 'Browse GINC', href: '/ginc/network' },
  { title: 'Referrals', description: 'Referral codes, shareable links, and earned credits.', action: 'View referrals', href: '/dashboard/referrals' },
  { title: 'Campaign analytics', description: 'Bounded conversion and revenue evidence with source coverage and known gaps.', action: 'View analytics', href: '/command-center/analytics' },
  { title: 'Payments', description: 'Deposit and subscription invoices, payment methods, and payout settings.', action: 'View payments', href: '/dashboard/payments' }
];

function displayCount(n:number|null|undefined){return n===null||n===undefined?'Unknown':n;}
function sumObserved(values:(number|null|undefined)[]){return values.some(v=>v===null||v===undefined)?'Unknown':values.reduce<number>((sum,v)=>sum+(v??0),0);}

export default async function DashboardPage() {
  const metrics = await getDashboardMetrics();

  const quickStats: Array<[string, string | number]> = [
    ['Technicians (observed)', displayCount(metrics.counts.technicians)],
    ['Dispatch readiness score ≥70 (observed)', displayCount(metrics.dispatchReadyTechnicians)],
    ['Work-order-related records (not unique jobs)', sumObserved([metrics.counts.jobs,metrics.counts.dispatches,metrics.counts.hauling_jobs,metrics.counts.repair_orders])],
    ['Leads (observed)', displayCount(metrics.counts.leads)],
    ['Opportunities (observed)', displayCount(metrics.counts.opportunities)],
    ['Open follow-ups (observed)', displayCount(metrics.openFollowUps)],
    ['Overdue follow-ups (observed)', displayCount(metrics.overdueFollowUps)],
    ['Verified collected revenue', 'Unknown — not reconciled']
  ];

  return (
    <div className="container-shell py-16 lg:py-24">
      <span className="eyebrow">Executive dashboard</span>
      <h1 className="section-title mt-5">Operating metrics</h1>
      <p className="section-copy">
        Bounded observed canonical records, not complete reconciled production totals. The report never treats unavailable data as zero. Financial totals require source reconciliation.
      </p>

      <section className="mt-10 rounded-2xl border border-borderBrand bg-soft p-6">
        <h2 className="text-lg font-semibold text-navy">Quick stats</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {quickStats.map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-borderBrand bg-white p-5 text-center">
              <p className="text-xs uppercase tracking-wider text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-semibold text-action">{value}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-slate-500">Generated at {metrics.generatedAt}. Source: {metrics.sourceAvailable?'readable but not fully reconciled':'unavailable'}. Read limit: {metrics.readLimitPerTable} per table. No stable snapshot.</p>
      </section>

      <section className="mt-10 card p-6">
        <h2 className="text-lg font-semibold">Source coverage</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Table</th><th>Read status</th><th>Observed rows</th><th>Last record</th></tr></thead><tbody>{metrics.coverage.map(c=><tr key={c.table}><th scope="row">{c.table}</th><td>{c.status}</td><td>{displayCount(c.distinctRows)}</td><td>{c.lastRecordAt??'Unknown'}</td></tr>)}</tbody></table></div>
        <Link href="/command-center/analytics" className="inline-flex mt-4 rounded border px-4 py-2">Read conversion and financial evidence</Link>
      </section>

      <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {sections.map((section) => (
          <section key={section.title} className="card p-6">
            <h2 className="text-lg font-semibold text-navy">{section.title}</h2>
            <p className="mt-2 text-sm text-slate-600">{section.description}</p>
            <Link href={section.href} className="mt-4 inline-flex rounded-full border border-action px-4 py-2 text-sm font-semibold text-action hover:bg-action/5">
              {section.action}
            </Link>
          </section>
        ))}
      </div>
    </div>
  );
}
