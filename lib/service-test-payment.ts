// Dedicated isolated service-payment verification. Never use live Stripe keys,
// never create live revenue, never use product checkout metadata as booking proof.
import Stripe from 'stripe';
import { canonicalId } from './canonical-ids';
import type { CanonicalStore } from './canonical-store';
import { isPreviewIsolation,hasIsolatedPreviewStore,hasServiceSandboxCredentials } from './preview-isolation';

export function serviceTestPaymentEnabled(env:Record<string,string|undefined>=process.env) {
  const isolated = (env.NODE_ENV==='test'&&!env.VERCEL&&!env.VERCEL_ENV&&!env.AH_PREVIEW_ISOLATION) || (isPreviewIsolation(env)&&hasIsolatedPreviewStore(env));
  return isolated && hasServiceSandboxCredentials(env);
}
export function serviceTestWebhookEnabled(env:Record<string,string|undefined>=process.env){
  return serviceTestPaymentEnabled(env)&&/^whsec_\S+$/.test(env.STRIPE_SERVICE_TEST_WEBHOOK_SECRET??'');
}

export function getServiceTestStripe(){
  if(!serviceTestPaymentEnabled())throw new Error('Isolated Stripe test mode is not enabled');
  return new Stripe(process.env.STRIPE_SERVICE_TEST_SECRET_KEY!,{apiVersion:'2026-09-30.endive'});
}

export class ServicePaymentConflict extends Error {}
export class ServicePaymentUnavailable extends Error {}

export async function readEligibleServiceTestBooking(store:CanonicalStore,bookingId:string){
  const b=await store.getRecord('service_bookings',bookingId);
  if(!b || b.status!=='done'||b.booking_status!=='booked'||b.evidence_status!=='synthetic_operator_fixture'
    || !Number.isSafeInteger(b.accepted_amount_cents)||Number(b.accepted_amount_cents)<1||b.currency!=='usd')throw new ServicePaymentConflict('No confirmed synthetic booking');
  const [job,quote,dispatch,opp]=await Promise.all([store.getRecord('jobs',String(b.job_id??'')),store.getRecord('service_quotes',String(b.quote_id??'')),store.getRecord('dispatches',String(b.dispatch_id??'')),store.getRecord('opportunities',String(b.opportunity_id??''))]);
  if(job?.booking_id!==bookingId||job.status!=='booked'||quote?.booking_id!==bookingId||quote.accepted_amount_cents!==b.accepted_amount_cents
    ||dispatch?.booking_id!==bookingId||dispatch.dispatch_status!=='booked'||opp?.booking_id!==bookingId||opp.status!=='booked')
    throw new ServicePaymentConflict('Booking, quote and job reconciliation required');
  return b;
}

function confirmedCheckoutOrigin(request:Request):string{
  const raw=request.headers.get('origin');
  if(!raw)throw new ServicePaymentConflict('Same-origin operator required');
  const u=new URL(raw);
  if(u.protocol!=='https:'&&!(process.env.NODE_ENV==='test'&&u.protocol==='http:'&&u.hostname==='localhost'))throw new ServicePaymentConflict('HTTPS staging origin required');
  return u.origin;
}

function validTestCheckoutUrl(value:unknown):value is string {
  if(typeof value!=='string')return false;
  try{const parsed=new URL(value);return parsed.protocol==='https:'&&parsed.hostname==='checkout.stripe.com'&&!parsed.username&&!parsed.password;}catch{return false;}
}
export async function createServiceTestCheckout(store:CanonicalStore,stripe:Stripe,request:Request,bookingId:string,actor:string){
  const b=await readEligibleServiceTestBooking(store,bookingId);
  const origin=confirmedCheckoutOrigin(request);
  const attemptId=canonicalId('service_test_attempt',bookingId);
  const existing=await store.getRecord('service_test_payment_attempts',attemptId);
  if(existing){
    if(existing.status==='done'&&existing.mode==='test'&&existing.booking_id===bookingId&&existing.quote_id===b.quote_id&&existing.amount_cents===b.accepted_amount_cents&&typeof existing.session_id==='string'&&existing.session_id.startsWith('cs_test_')&&validTestCheckoutUrl(existing.checkout_url))
      return {attemptId,sessionId:existing.session_id,url:existing.checkout_url,duplicate:true,testMode:true};
    throw new ServicePaymentUnavailable('Checkout attempt unresolved; reconcile before retry');
  }
  if(await store.claimEvent('service_test_payment_attempts',attemptId,{source:'isolated_stripe_test',promotion_fingerprint:bookingId+':'+String(b.accepted_amount_cents)},{leaseMs:Number.MAX_SAFE_INTEGER})!=='claimed')
    throw new ServicePaymentUnavailable('Checkout attempt processing');
  const session=await stripe.checkout.sessions.create({
    mode:'payment',allowed_payment_method_types:['card'],
    line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:Number(b.accepted_amount_cents),product_data:{name:'Already Here LLC — TEST service booking (not billable)'}}}],
    metadata:{service_test:'true',service_booking_id:bookingId,service_test_attempt_id:attemptId},
    success_url:origin+'/thank-you?service_test=complete',
    cancel_url:origin+'/thank-you?service_test=cancelled'
  },{idempotencyKey:attemptId});
  if(session.livemode!==false||!session.id.startsWith('cs_test_')||!validTestCheckoutUrl(session.url)
    ||session.amount_total!==b.accepted_amount_cents||session.currency!=='usd')throw new ServicePaymentUnavailable('Unconfirmed Stripe test checkout response');
  const record={status:'done',source:'isolated_stripe_test',booking_id:bookingId,quote_id:b.quote_id,amount_cents:b.accepted_amount_cents,currency:'usd',session_id:session.id,checkout_url:session.url,actor,mode:'test'};
  if(!(await store.executeWrites([{table:'service_test_payment_attempts',id:attemptId,action:'upsert',record}])).ok)
    throw new ServicePaymentUnavailable('Checkout reference not persisted; reconcile');
  const r=await store.getRecord('service_test_payment_attempts',attemptId);
  if(r?.status!=='done'||r.session_id!==session.id||r.booking_id!==bookingId||r.amount_cents!==b.accepted_amount_cents)throw new ServicePaymentUnavailable('Checkout receipt not confirmed');
  return {attemptId,sessionId:session.id,url:session.url,duplicate:false,testMode:true};
}

export async function recordServiceTestPaidEvent(store:CanonicalStore,event:Stripe.Event,evidenceSource:'signed_sandbox_webhook'|'authenticated_stripe_event'='signed_sandbox_webhook'){
  if(event.livemode!==false)throw new ServicePaymentConflict('Live events not permitted in test ledger');
  if(event.type!=='checkout.session.completed'&&event.type!=='checkout.session.async_payment_succeeded')return {ignored:true,testMode:true};
  const session=event.data.object as Stripe.Checkout.Session;
  if(session.livemode!==false||!session.id.startsWith('cs_test_')||session.metadata?.service_test!=='true')throw new ServicePaymentConflict('Not an isolated service test session');
  const bookingId=session.metadata.service_booking_id,attemptId=session.metadata.service_test_attempt_id;
  if(!bookingId||!attemptId||attemptId!==canonicalId('service_test_attempt',bookingId))throw new ServicePaymentConflict('Invalid test booking metadata');
  const b=await readEligibleServiceTestBooking(store,bookingId);
  const a=await store.getRecord('service_test_payment_attempts',attemptId);
  if(!a||a.status!=='done'||a.mode!=='test'||a.session_id!==session.id||a.booking_id!==bookingId||a.quote_id!==b.quote_id
    ||a.amount_cents!==b.accepted_amount_cents||session.amount_total!==b.accepted_amount_cents||session.currency!=='usd')throw new ServicePaymentConflict('Provider session, booking and accepted quote do not match');
  if(session.payment_status!=='paid')return {ignored:true,testMode:true};
  const paymentId=canonicalId('service_test_payment',session.id);
  const existing=await store.getRecord('service_test_payments',paymentId);
  if(existing){
    if(existing.status==='done'&&existing.booking_id===bookingId&&existing.session_id===session.id&&existing.amount_cents===b.accepted_amount_cents)
      return {paymentId,bookingId,duplicate:true,testMode:true,amountCents:Number(existing.amount_cents),evidenceSource:existing.evidence_source};
    throw new ServicePaymentUnavailable('Test payment reconciliation required');
  }
  if(await store.claimEvent('service_test_payments',paymentId,{source:'isolated_stripe_test',promotion_fingerprint:bookingId+':'+session.id},{leaseMs:Number.MAX_SAFE_INTEGER})!=='claimed')throw new ServicePaymentUnavailable('Test receipt in progress');
  // This is an actual/synthetic sandbox payment receipt, never revenue or a
  // real collected payment. No writes to production revenue_events.
  const record={status:'done',source:'isolated_stripe_test',mode:'test',booking_id:bookingId,session_id:session.id,attempt_id:attemptId,event_id:event.id,evidence_source:evidenceSource,quote_id:b.quote_id,amount_cents:b.accepted_amount_cents,currency:'usd',payment_status:'test_paid',campaign_attribution:b.campaign_attribution??null};
  if(!(await store.executeWrites([{table:'service_test_payments',id:paymentId,action:'upsert',record}])).ok)throw new ServicePaymentUnavailable('Test payment receipt not persisted');
  const r=await store.getRecord('service_test_payments',paymentId);
  if(r?.status!=='done'||r.booking_id!==bookingId||r.session_id!==session.id||r.amount_cents!==b.accepted_amount_cents)throw new ServicePaymentUnavailable('Test payment receipt not confirmed');
  return {paymentId,bookingId,duplicate:false,testMode:true,amountCents:Number(b.accepted_amount_cents),evidenceSource};
}
