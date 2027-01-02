import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCanonicalStore, isCanonicalStoreDurable } from '@/lib/canonical-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const cap = 1000;

export async function GET(request: Request) {
  const key = process.env.GINC_ADMIN_KEY || '';
  const supplied = request.headers.get('x-admin-key') || '';
  if (!key || Buffer.byteLength(key) !== Buffer.byteLength(supplied) ||
    !timingSafeEqual(Buffer.from(key), Buffer.from(supplied))) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (!isCanonicalStoreDurable()) return NextResponse.json({ message: 'Durable store unavailable' }, { status: 503 });
  try {
    const store = getCanonicalStore();
    const [visits, leads, revenue, refunds] = await Promise.all([
      store.queryTable('media_visits', cap), store.queryTable('media_leads', cap),
      store.queryTable('revenue_events', cap), store.queryTable('refunds', cap)
    ]);
    const groups: Record<string, { visits: number; leads: number; payments: Record<string, { count: number; collected_cents: number; refunded_cents: number }> }> = {};
    const group = (id: unknown) => {
      if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null;
      return groups[id] ||= { visits: 0, leads: 0, payments: {} };
    };
    for (const visit of visits) {
      const g = group(visit.campaign);
      if (g) g.visits++;
    }
    for (const lead of leads) {
      const g = group(lead.media_campaign);
      if (g) g.leads++;
    }
    for (const row of [...revenue, ...refunds]) {
      // Never mix test fixtures and live receipts or different currencies.
      if (row.stripe_livemode !== true || !['collected', 'succeeded'].includes(String(row.status))) continue;
      if (typeof row.amount_cents !== 'number' || !Number.isSafeInteger(row.amount_cents) || row.amount_cents < 0 ||
        typeof row.currency !== 'string' || !/^[a-z]{3}$/.test(row.currency)) continue;
      const g = group(row.media_campaign);
      if (!g) continue;
      const money = g.payments[row.currency] ||= { count: 0, collected_cents: 0, refunded_cents: 0 };
      if (row.status === 'collected') { money.count++; money.collected_cents += row.amount_cents; }
      else money.refunded_cents += row.amount_cents;
    }
    return NextResponse.json({
      schema: 1, generated_at: new Date().toISOString(), campaigns: groups,
      window: 'latest records per table', per_table_limit: cap,
      truncated_or_at_limit: [visits, leads, revenue, refunds].some(rows => rows.length >= cap),
      notes: 'Observed visits, not impressions or unique humans. Lead count is captured intake. Payments are Stripe live collected records and observed refunds only; no profit claim. Unregistered campaign IDs require matching to the approved media ledger.'
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ message: 'Attribution report unavailable' }, { status: 503 });
  }
}
