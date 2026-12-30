import { NextResponse } from 'next/server';
import { getLevel4RuntimeSnapshot } from '@/lib/level4-resiliency';

export const runtime = 'nodejs';

export async function GET() {
  const level4 = getLevel4RuntimeSnapshot();
  return NextResponse.json({
    ok: true,
    service: 'already-here-health',
    status: level4.mode === 'normal' ? 'ready' : 'degraded',
    uptime: process.uptime?.() ?? 0,
    timestamp: new Date().toISOString(),
    level4
  });
}
