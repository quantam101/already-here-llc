import {OPS_PORTAL_AUTH_REALM} from '@/lib/route-policy';
import { NextResponse } from 'next/server';
import { approvalOperatorActor,approvalSameOriginJson } from '@/lib/internal-auth';
import { getCanonicalStore,isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import { isPreviewIsolation,hasIsolatedPreviewStore } from '@/lib/preview-isolation';
import { validateAcceptedBooking,recordAcceptedBooking,BookingConflict } from '@/lib/service-booking';

export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};

export async function POST(request:Request){
  const actor=approvalOperatorActor(request);
 if(!actor&&!request.headers.has('authorization')&&!request.headers.has('x-internal-api-key')&&!request.headers.has('x-api-key')&&approvalSameOriginJson(request)&&process.env.OPS_PORTAL_PASSWORD?.trim())
    return NextResponse.json({ok:false,message:'Operator authentication required'},{status:401,headers:{...headers,'WWW-Authenticate':`Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"`}});
  if(!actor)return NextResponse.json({ok:false,message:'Authorized same-origin operator required'},{status:403,headers});
  const preview=isPreviewIsolation();
  if(preview&&!hasIsolatedPreviewStore())return NextResponse.json({ok:false,message:'Isolated preview store unavailable'},{status:503,headers});
  try{
    const input=validateAcceptedBooking(await request.json().catch(()=>null));
    const store=getCanonicalStore();
    if(!isCanonicalStoreInstanceDurable(store))return NextResponse.json({ok:false,message:'Durable booking store unavailable'},{status:503,headers});
    // Local proof is server-selected, never a caller-controlled preview or live override.
    const localProof=!preview&&process.env.NODE_ENV==='test'&&!process.env.VERCEL&&!process.env.VERCEL_ENV;
    const result=await recordAcceptedBooking(store,input,actor,{preview,localProof});
    return NextResponse.json({ok:true,...result},{headers});
  }catch(error){
    if(error instanceof BookingConflict)return NextResponse.json({ok:false,message:error.message},{status:409,headers});
    return NextResponse.json({ok:false,message:'Booking confirmation unavailable; retain the original request and reconcile before retrying'},{status:503,headers});
  }
}
