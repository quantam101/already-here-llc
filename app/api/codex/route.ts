import { NextResponse } from 'next/server';
import { z } from 'zod';
import { queryCatchCorrectEvents, queryCodexEvents, recordCatchCorrectEvent, recordCodexEvent } from '@/lib/codex';
import { isOperatorAuthorized } from '@/lib/internal-auth';
import { OPS_PORTAL_AUTH_REALM } from '@/lib/route-policy';

const codexSchema = z.object({
  source: z.string().min(1).max(200),
  module: z.string().min(1).max(100),
  changeType: z.string().min(1).max(100),
  description: z.string().min(1).max(5000),
  status: z.enum(['open', 'in_progress', 'verified', 'closed']).optional(),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

const catchCorrectSchema = z.object({
  source: z.string().min(1).max(200),
  failureType: z.string().min(1).max(100),
  evidence: z.string().min(1).max(5000),
  proposedCorrection: z.string().min(1).max(5000),
  verificationStatus: z.enum(['pending', 'verified', 'rejected']).optional(),
  relatedCodexId: z.string().max(100).optional(),
});

function unauthorized() {
  return NextResponse.json(
    { error: 'Unauthorized' },
    { status: 401, headers: { 'WWW-Authenticate': `Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"` } }
  );
}

const postSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('codex') }).merge(codexSchema),
  z.object({ type: z.literal('catch-correct') }).merge(catchCorrectSchema),
]);

export async function GET(request: Request) {
  if (!isOperatorAuthorized(request)) {
    return unauthorized();
  }
  const { searchParams } = new URL(request.url);
  const limit = Math.min(parseInt(searchParams.get('limit') ?? '100', 10) || 100, 1000);
  const [codexEvents, catchCorrectEvents] = await Promise.all([
    queryCodexEvents(limit),
    queryCatchCorrectEvents(limit)
  ]);
  return NextResponse.json({
    ok: true,
    codexEvents,
    catchCorrectEvents,
  });
}

export async function POST(request: Request) {
  if (!isOperatorAuthorized(request)) {
    return unauthorized();
  }

  const rawBody = await request.json().catch(() => ({}));
  const parseResult = postSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return NextResponse.json({ error: 'Invalid input', issues: parseResult.error.issues }, { status: 400 });
  }

  const data = parseResult.data;
  let id: string;
  if (data.type === 'codex') {
    id = await recordCodexEvent(data);
  } else {
    id = await recordCatchCorrectEvent(data);
  }

  return NextResponse.json({ ok: true, id });
}
