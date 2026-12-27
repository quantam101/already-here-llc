import { NextResponse } from 'next/server.js';
import { isOperatorAuthorized } from '@/lib/internal-auth';

export const runtime = 'nodejs';

// Authentication alone does not authorize a paid outbound message. Keep this
// legacy transport closed until an owner-approved, recipient-and-body-bound,
// one-use durable authorization can be consumed atomically before execution.
// General enterprise queue status is not sufficient proof of SMS approval.
export async function POST(request: Request) {
  if (!isOperatorAuthorized(request)) {
    return NextResponse.json({ ok: false, message: 'Unauthorized.' }, { status: 401 });
  }

  return NextResponse.json(
    {
      ok: false,
      code: 'sms_action_approval_required',
      message: 'Paid SMS sending is disabled until specific one-time approval is available.'
    },
    { status: 403, headers: { 'Cache-Control': 'no-store' } }
  );
}
