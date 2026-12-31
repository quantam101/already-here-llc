import {NextResponse} from 'next/server';
import type Stripe from 'stripe';
import {getCanonicalStore,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {serviceTestWebhookEnabled,getServiceTestStripe,recordServiceTestPaidEvent,ServicePaymentConflict} from '@/lib/service-test-payment';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
export async function POST(request:Request){
 if(!serviceTestWebhookEnabled())return NextResponse.json({ok:false,message:'Isolated Stripe test mode disabled'},{status:403,headers});
 let event;try{event=getServiceTestStripe().webhooks.constructEvent(await request.text(),request.headers.get('stripe-signature')??'',process.env.STRIPE_SERVICE_TEST_WEBHOOK_SECRET!);}
 catch{return NextResponse.json({ok:false,message:'Invalid test signature'},{status:400,headers});}
 // A sandbox account can also host unrelated product checkouts. A valid
 // signature authenticates the event, but must not enroll unrelated sessions.
 if(event.livemode===false&&['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)
 && (event.data.object as Stripe.Checkout.Session).metadata?.service_test!=='true')
   return NextResponse.json({ok:true,ignored:true,testMode:true},{headers});
 try{const s=getCanonicalStore();if(!isCanonicalStoreInstanceDurable(s))throw new Error('Durable store unavailable');
 const result=await recordServiceTestPaidEvent(s,event);return NextResponse.json({ok:true,...result},{headers});}
 catch(e){return NextResponse.json({ok:false,message:e instanceof ServicePaymentConflict?e.message:'Test payment unconfirmed; reconcile'},{status:e instanceof ServicePaymentConflict?409:503,headers});}
}
