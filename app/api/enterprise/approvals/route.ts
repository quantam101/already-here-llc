import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { getEnterpriseStore } from '@/lib/enterprise-store';
import { approvalOperatorActor, approvalSameOriginJson, isOpsPortalAuthorized } from '@/lib/internal-auth';
import { OPS_PORTAL_AUTH_REALM } from '@/lib/route-policy';

const statusSchema = z.object({
  itemId: z.string().min(1),
  status: z.enum(['approved', 'blocked', 'ranked']),
});

const INTERNAL_API_KEY = process.env.AHFOS_INTERNAL_API_KEY;

function isValidKey(provided: string | null): boolean {
  if (!INTERNAL_API_KEY || !provided) return false;
  const expected = Buffer.from(INTERNAL_API_KEY);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export async function GET(request: Request) {
  if (!isValidKey(request.headers.get('x-internal-api-key')) && !isOpsPortalAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401,headers:{'Cache-Control':'private, no-store'} });
  }

  try {
    const pending = (await getEnterpriseStore().getQueueByPriority()).filter(item => item.status === 'new' || item.status === 'ranked');
    return NextResponse.json({ ok:true,count:pending.length,pending }, {headers:{'Cache-Control':'private, no-store'}});
  } catch { return NextResponse.json({ok:false,error:'Durable enterprise store unavailable'}, {status:503,headers:{'Cache-Control':'private, no-store'}}); }
}

export async function POST(request: Request) {
  const actor=approvalOperatorActor(request);
  // Basic credentials are cached per URL directory. The portal page and
  // approval API have different paths, so an initial same-origin browser
  // request may need the same realm challenge before it can authenticate.
  if(!actor && !request.headers.has('authorization') && !request.headers.has('x-internal-api-key') && !request.headers.has('x-api-key')) {
    if(approvalSameOriginJson(request) && process.env.OPS_PORTAL_PASSWORD?.trim()) {
      return NextResponse.json({ok:false,error:'Operator authentication required'}, {status:401,headers:{'WWW-Authenticate':`Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"`,'Cache-Control':'private, no-store'}});
    }
  }
  if (!actor) return NextResponse.json({ok:false,error:'Operator portal approval capability and same-origin JSON required'},{status:403,headers:{'Cache-Control':'private, no-store'}});

  const rawBody = await request.json().catch(() => ({}));
  const parseResult = statusSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return NextResponse.json({ error: 'Invalid input', issues: parseResult.error.issues }, { status: 400,headers:{'Cache-Control':'private, no-store'} });
  }

  try {
    const updated = await getEnterpriseStore().updateQueueItem(parseResult.data.itemId,{status:parseResult.data.status},actor);
    if (!updated) return NextResponse.json({ok:false,error:'Item not found'},{status:404,headers:{'Cache-Control':'private, no-store'}});
    return NextResponse.json({ok:true,item:updated},{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    const conflict = error instanceof Error && error.message === 'Approval already decided';
    return NextResponse.json({ok:false,error:conflict?'Approval already decided':'Durable enterprise store unavailable'},
      {status: conflict ? 409 : 503, headers:{'Cache-Control':'private, no-store'}});
  }
}
