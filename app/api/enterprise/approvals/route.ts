import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { getEnterpriseStore } from '@/lib/enterprise-store';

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
  if (!isValidKey(request.headers.get('x-internal-api-key'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const pending = (await getEnterpriseStore().getQueueByPriority()).filter(item => item.status === 'new' || item.status === 'ranked');
    return NextResponse.json({ ok:true,count:pending.length,pending }, {headers:{'Cache-Control':'private, no-store'}});
  } catch { return NextResponse.json({ok:false,error:'Durable enterprise store unavailable'}, {status:503,headers:{'Cache-Control':'private, no-store'}}); }
}

export async function POST(request: Request) {
  if (!isValidKey(request.headers.get('x-internal-api-key'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rawBody = await request.json().catch(() => ({}));
  const parseResult = statusSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return NextResponse.json({ error: 'Invalid input', issues: parseResult.error.issues }, { status: 400 });
  }

  try {
    const updated = await getEnterpriseStore().updateQueueItem(parseResult.data.itemId,{status:parseResult.data.status});
    if (!updated) return NextResponse.json({ok:false,error:'Item not found'},{status:404,headers:{'Cache-Control':'private, no-store'}});
    return NextResponse.json({ok:true,item:updated},{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    const conflict = error instanceof Error && error.message === 'Approval already decided';
    return NextResponse.json({ok:false,error:conflict?'Approval already decided':'Durable enterprise store unavailable'},
      {status: conflict ? 409 : 503, headers:{'Cache-Control':'private, no-store'}});
  }
}
