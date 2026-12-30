import { NextResponse } from 'next/server';
import { getLevel4Events, getLevel4RuntimeSnapshot } from '@/lib/level4-resiliency';

export const runtime = 'nodejs';

export async function GET() {
  const snapshot = getLevel4RuntimeSnapshot();
  const recentEvents = getLevel4Events()
    .slice(-10)
    .reverse()
    .map((event) => ({
      id: event.id,
      type: event.type,
      source: event.source,
      status: event.status,
      attempts: event.attempts,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
      committedAt: event.committedAt,
      deterministicFallback: event.deterministicFallback,
    }));

  return NextResponse.json({
    ok: true,
    service: 'runtime-status',
    status: snapshot.mode === 'normal' ? 'ready' : 'degraded',
    level: snapshot.level,
    mode: snapshot.mode,
    queueDepth: snapshot.queueDepth,
    deadLetterDepth: snapshot.deadLetterDepth,
    degradedQueuedCount: snapshot.degradedQueuedCount,
    processingCount: snapshot.processingCount,
    committedCount: snapshot.committedCount,
    lastEventAt: snapshot.lastEventAt,
    providers: snapshot.providers,
    recentEvents,
    timestamp: snapshot.timestamp
  });
}
