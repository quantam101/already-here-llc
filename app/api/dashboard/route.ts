import { NextResponse } from 'next/server';
import { getDashboardMetrics } from '@/lib/dashboard';
import { isOperatorAuthorized } from '@/lib/internal-auth';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'};
export async function GET(request:Request) {
  if(!isOperatorAuthorized(request))return NextResponse.json({ok:false,error:'Unauthorized'},{status:401,headers});
  const metrics=await getDashboardMetrics();
  return NextResponse.json({ok:metrics.sourceAvailable,...metrics},{status:metrics.sourceAvailable?200:503,headers});
}
