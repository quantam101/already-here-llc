import { NextResponse } from 'next/server';
import { getDashboardMetrics } from '@/lib/dashboard';
import { isOperatorAuthorized } from '@/lib/internal-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isOperatorAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }
  const metrics = await getDashboardMetrics();
  return NextResponse.json({ ok: true, ...metrics });
}
