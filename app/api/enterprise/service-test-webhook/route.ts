import {NextResponse} from 'next/server';
import {getCanonicalStore,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {serviceTestPaymentEnabled,getServiceTestStripe,recordServiceTestPaidEvent,ServicePaymentConflict} from '@/lib/service-test-payment';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
export async function POST(request:Request){
 if(!serviceTestPaymentEnabled())return NextResponse.json({ok:false,message:'Isolated Stripe test mode disabled'},{status:403,headers});
 let event;try{event=getServiceTestStripe().webhooks.constructEvent(await request.text(),request.headers.get('stripe-signature')??'',process.env.STRIPE_SERVICE_TEST_WEBHOOK_SECRET!);}
 catch{return NextResponse.json({ok:false,message:'Invalid test signature'},{status:400,headers});}
 try{const s=getCanonicalStore();if(!isCanonicalStoreInstanceDurable(s))throw new Error('Durable store unavailable');
 const result=await recordServiceTestPaidEvent(s,event);return NextResponse.json({ok:true,...result},{headers});}
 catch(e){return NextResponse.json({ok:false,message:e instanceof ServicePaymentConflict?e.message:'Test payment unconfirmed; reconcile'},{status:e instanceof ServicePaymentConflict?409:503,headers});}
}
