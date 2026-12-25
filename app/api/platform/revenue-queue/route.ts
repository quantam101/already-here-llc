import { NextResponse } from 'next/server';
import { buildRevenueActionQueue } from '@/lib/revenue-action-queue';
import { isOperatorAuthorized } from '@/lib/internal-auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isOperatorAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }
  return NextResponse.json({ ok: true, queue: await buildRevenueActionQueue() });
}
