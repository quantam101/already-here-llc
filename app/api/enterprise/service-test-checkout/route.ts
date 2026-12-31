import {OPS_PORTAL_AUTH_REALM} from '@/lib/route-policy';
import {NextResponse} from 'next/server';
import {approvalOperatorActor,approvalSameOriginJson} from '@/lib/internal-auth';
import {getCanonicalStore,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {serviceTestPaymentEnabled,getServiceTestStripe,createServiceTestCheckout,ServicePaymentConflict} from '@/lib/service-test-payment';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
export async function POST(request:Request){
 const actor=approvalOperatorActor(request);
 if(!actor&&!request.headers.has('authorization')&&!request.headers.has('x-internal-api-key')&&!request.headers.has('x-api-key')&&approvalSameOriginJson(request)&&process.env.OPS_PORTAL_PASSWORD?.trim())
    return NextResponse.json({ok:false,message:'Operator authentication required'},{status:401,headers:{...headers,'WWW-Authenticate':`Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"`}});
 if(!actor)return NextResponse.json({ok:false,message:'Authorized same-origin operator required'},{status:403,headers});
 if(!serviceTestPaymentEnabled())return NextResponse.json({ok:false,message:'Isolated Stripe test mode disabled'},{status:403,headers});
 try{
 const body=await request.json().catch(()=>null);const id=body?.bookingId;
 if(typeof id!=='string'||!/^service_booking_[0-9a-f]{16}$/.test(id))return NextResponse.json({ok:false,message:'Invalid booking ID'},{status:400,headers});
 const store=getCanonicalStore(); if(!isCanonicalStoreInstanceDurable(store))throw new Error('Durable store unavailable');
 const result=await createServiceTestCheckout(store,getServiceTestStripe(),request,id,actor);
 return NextResponse.json({ok:true,...result},{headers});
 }catch(e){return NextResponse.json({ok:false,message:e instanceof ServicePaymentConflict?e.message:'Test checkout unconfirmed; reconcile before retry'},{status:e instanceof ServicePaymentConflict?409:503,headers});}
}
