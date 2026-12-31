import {NextResponse} from 'next/server';
import {OPS_PORTAL_AUTH_REALM} from '@/lib/route-policy';
import {approvalOperatorActor,approvalSameOriginJson} from '@/lib/internal-auth';
import {getCanonicalStore,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {serviceTestPaymentEnabled,getServiceTestStripe,recordServiceTestPaidEvent,ServicePaymentConflict} from '@/lib/service-test-payment';
import type Stripe from 'stripe';

export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
// Explicit operator reconciliation: fetch actual provider-sourced test event;
// not a substitute for verifying delivery of the separate signed webhook.
export async function POST(request:Request){
 const actor=approvalOperatorActor(request);
 if(!actor&&!request.headers.has('authorization')&&!request.headers.has('x-internal-api-key')&&!request.headers.has('x-api-key')&&approvalSameOriginJson(request)&&process.env.OPS_PORTAL_PASSWORD?.trim())
   return NextResponse.json({ok:false,message:'Operator authentication required'},{status:401,headers:{...headers,'WWW-Authenticate':`Basic realm="${OPS_PORTAL_AUTH_REALM}", charset="UTF-8"`}});
 if(!actor)return NextResponse.json({ok:false,message:'Authorized same-origin operator required'},{status:403,headers});
 if(!serviceTestPaymentEnabled())return NextResponse.json({ok:false,message:'Isolated Stripe test mode disabled'},{status:403,headers});
 try{
   const body=await request.json().catch(()=>null);
   if(typeof body?.bookingId!=='string'||!/^service_booking_[0-9a-f]{16}$/.test(body.bookingId)||typeof body?.eventId!=='string'||!/^evt_[A-Za-z0-9]{5,100}$/.test(body.eventId))
    return NextResponse.json({ok:false,message:'Invalid booking or test event reference'},{status:400,headers});
   const store=getCanonicalStore();if(!isCanonicalStoreInstanceDurable(store))throw new Error('Durable store unavailable');
   const event=await getServiceTestStripe().events.retrieve(body.eventId);
   const session=event.data.object as Stripe.Checkout.Session;
   if(event.id!==body.eventId||event.livemode!==false||!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)||session.metadata?.service_booking_id!==body.bookingId)
    throw new ServicePaymentConflict('Actual Stripe test event does not match this booking');
   const result=await recordServiceTestPaidEvent(store,event,'authenticated_stripe_event');
   return NextResponse.json({ok:true,...result,verification:'actual_stripe_test_api_event',webhookDeliveryVerified:false},{headers});
 }catch(e){return NextResponse.json({ok:false,message:e instanceof ServicePaymentConflict?e.message:'Stripe test event reconciliation unavailable'},{status:e instanceof ServicePaymentConflict?409:503,headers});}
}
