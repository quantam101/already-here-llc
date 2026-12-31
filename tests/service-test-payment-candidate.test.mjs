import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'service-checkout-local-'));
Object.assign(process.env,{NODE_ENV:'test',CANONICAL_STORE_TYPE:'sqlite',CANONICAL_SQLITE_PATH:join(dir,'test.db'),OPS_PORTAL_USER:'qa',OPS_PORTAL_PASSWORD:'fixture-only',AH_SERVICE_TEST_PAYMENTS_ENABLED:'1',STRIPE_SERVICE_TEST_SECRET_KEY:'sk_test_fixture_only_no_network',STRIPE_SERVICE_TEST_WEBHOOK_SECRET:'whsec_fixture_only_no_network'});
for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','CANONICAL_STORE_URL','VERCEL','VERCEL_ENV','AH_PREVIEW_ISOLATION','RESEND_API_KEY','DISPATCH_TO_EMAIL','FORMSPREE_ENDPOINT'])delete process.env[k];
let external=0;globalThis.fetch=async()=>{external++;throw Error('Network forbidden');};
try {
 const {POST:intake}=await import('../app/api/dispatch/route.ts');
 const {POST:book}=await import('../app/api/enterprise/service-bookings/route.ts');
 const {POST:checkoutRoute}=await import('../app/api/enterprise/service-test-checkout/route.ts');
 const {POST:webhook}=await import('../app/api/enterprise/service-test-webhook/route.ts');
 const {POST:reconcile}=await import('../app/api/enterprise/service-test-reconcile/route.ts');
 const {previewAccess}=await import('../lib/preview-isolation.ts');
 const {createServiceTestCheckout,serviceTestPaymentEnabled}=await import('../lib/service-test-payment.ts');
 const {getCanonicalStore,resetCanonicalStore}=await import('../lib/canonical-store.ts');
 const store=getCanonicalStore();
 assert.equal(serviceTestPaymentEnabled({NODE_ENV:'production',AH_SERVICE_TEST_PAYMENTS_ENABLED:'1',STRIPE_SERVICE_TEST_SECRET_KEY:'sk_test_fixture',STRIPE_SERVICE_TEST_WEBHOOK_SECRET:'whsec_fixture'}),false);
 assert.equal(serviceTestPaymentEnabled({...process.env,STRIPE_SERVICE_TEST_SECRET_KEY:'sk_live_not_real'}),false);
 const preview={VERCEL_ENV:'preview',VERCEL:'1',CANONICAL_STORE_TYPE:'upstash',ENTERPRISE_STORE_TYPE:'upstash',CANONICAL_REDIS_PREFIX:'ah-preview-booking12345678',UPSTASH_REDIS_REST_URL:'https://fixture.invalid',UPSTASH_REDIS_REST_TOKEN:'fixture',AH_SERVICE_TEST_PAYMENTS_ENABLED:'1',STRIPE_SERVICE_TEST_SECRET_KEY:'rk_test_fixture'};
 assert.equal(previewAccess('/command-center/service-bookings','GET',new URLSearchParams(),preview),'allow');
 assert.equal(previewAccess('/api/analytics/events','POST',new URLSearchParams(),preview),'allow');
 assert.equal(previewAccess('/api/analytics/events','GET',new URLSearchParams(),preview),'blocked');
 assert.equal(previewAccess('/api/analytics/events','POST',new URLSearchParams(),{...preview,CANONICAL_REDIS_PREFIX:'wrong'}),'store_unavailable');
 assert.equal(previewAccess('/api/enterprise/analytics','GET',new URLSearchParams(),preview),'allow');
 assert.equal(previewAccess('/api/enterprise/analytics','POST',new URLSearchParams(),preview),'blocked');
 assert.equal(previewAccess('/command-center/analytics','GET',new URLSearchParams(),{...preview,CANONICAL_REDIS_PREFIX:'wrong'}),'store_unavailable');

 assert.equal(previewAccess('/command-center/service-bookings','GET',new URLSearchParams(),{...preview,CANONICAL_REDIS_PREFIX:'wrong'}),'store_unavailable');
 for(const path of ['/api/enterprise/service-test-checkout','/api/enterprise/service-test-reconcile']){
   assert.equal(previewAccess(path,'POST',new URLSearchParams(),preview),'allow');
   assert.equal(previewAccess(path,'GET',new URLSearchParams(),preview),'blocked');
   assert.equal(previewAccess(path,'POST',new URLSearchParams(),{...preview,STRIPE_SERVICE_TEST_SECRET_KEY:'rk_live_bad'}),'blocked');
   assert.equal(previewAccess(path,'POST',new URLSearchParams(),{...preview,CANONICAL_REDIS_PREFIX:'production'}),'store_unavailable');
 }
 const {proxy}=await import('../proxy.ts');
 const savedPreview=Object.fromEntries(Object.keys(preview).map(k=>[k,process.env[k]]));
 try {
  Object.assign(process.env,preview);
  const req=(path,headers={})=>({nextUrl:new URL('https://fixture.invalid'+path),method:'GET',headers:new Headers(headers)});
  assert.equal(proxy(req('/command-center/service-bookings')).status,401);
  const basic={authorization:'Basic '+Buffer.from('qa:fixture-only').toString('base64')};
  assert.equal(proxy(req('/command-center/service-bookings',basic)).status,200);
  assert.equal(proxy(req('/command-center/analytics')).status,401);
  assert.equal(proxy(req('/command-center/analytics',basic)).status,200);

  assert.equal(proxy(req('/command-center/other',basic)).status,403);
  process.env.CANONICAL_REDIS_PREFIX='wrong';
  assert.equal(proxy(req('/command-center/service-bookings',basic)).status,503);
 } finally {for(const [k,v] of Object.entries(savedPreview)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 assert.equal(previewAccess('/api/stripe/checkout','POST',new URLSearchParams(),preview),'blocked');
 assert.equal(previewAccess('/api/enterprise/service-test-webhook','POST',new URLSearchParams(),preview),'blocked');
 const signedPreview={...preview,STRIPE_SERVICE_TEST_WEBHOOK_SECRET:'whsec_fixture'};
 assert.equal(previewAccess('/api/enterprise/service-test-webhook','POST',new URLSearchParams(),signedPreview),'allow');
 assert.equal(previewAccess('/api/enterprise/service-test-webhook','GET',new URLSearchParams(),signedPreview),'blocked');
 assert.equal(previewAccess('/api/enterprise/service-test-webhook','POST',new URLSearchParams(),{...signedPreview,STRIPE_SERVICE_TEST_SECRET_KEY:'sk_live_bad'}),'blocked');
 assert.equal(previewAccess('/api/enterprise/service-test-webhook','POST',new URLSearchParams(),{...signedPreview,CANONICAL_REDIS_PREFIX:'production'}),'store_unavailable');
 assert.equal(previewAccess('/api/stripe/webhook','POST',new URLSearchParams(),signedPreview),'blocked');

 assert.equal((await reconcile(new Request('http://localhost/api/enterprise/service-test-reconcile',{method:'POST',body:'{}',headers:{'content-type':'application/json'}}))).status,403);

 const key='PAYMENTTEST'+'A'.repeat(15),form=new FormData();
 for(const [k,v] of Object.entries({idempotencyKey:key,fullName:'QA fixture',company:'QA',email:'qa@example.invalid',siteCity:'Phoenix',serviceType:'Smart Hands',message:'Synthetic only',utm_source:'facebook',utm_medium:'organic_social',utm_campaign:'ah-organic-pilot-v1',utm_content:'ah-organic-pilot-v1-2026-12-24-7-3'}))form.set(k,v);
 const intakeRes=await intake(new Request('http://localhost/api/dispatch',{method:'POST',body:form,headers:{'x-ah-local-proof':'true','x-real-ip':'192.0.2.1'}}));assert.equal(intakeRes.status,200);
 const headers={authorization:'Basic '+Buffer.from('qa:fixture-only').toString('base64'),origin:'http://localhost','content-type':'application/json'};
 const quote={submissionKey:key,quoteReference:'QA-quote',acceptanceReference:'QA-acceptance',acceptedScope:'Synthetic smart hands',scheduledStart:new Date(Date.now()+86400000).toISOString().replace(/\.\d+Z$/,'Z'),amountCents:30000};
 const br=await book(new Request('http://localhost/api/enterprise/service-bookings',{method:'POST',body:JSON.stringify(quote),headers}));assert.equal(br.status,200);const booked=await br.json();
 const makeReq=(payload,auth=headers)=>new Request('http://localhost/api/enterprise/service-test-checkout',{method:'POST',headers:auth,body:JSON.stringify(payload)});
 assert.equal((await checkoutRoute(makeReq({bookingId:booked.bookingId},{'content-type':'application/json'}))).status,403);
 const original=process.env.AH_SERVICE_TEST_PAYMENTS_ENABLED;delete process.env.AH_SERVICE_TEST_PAYMENTS_ENABLED;
 assert.equal((await checkoutRoute(makeReq({bookingId:booked.bookingId}))).status,403);process.env.AH_SERVICE_TEST_PAYMENTS_ENABLED=original;
 assert.equal((await checkoutRoute(makeReq({bookingId:'service_booking_0000000000000000'}))).status,409);
 const mockStripe=new Stripe(process.env.STRIPE_SERVICE_TEST_SECRET_KEY);
 let calls=0,captured,idem;
 // Stub the only outbound SDK call, not the validation or durable join.
 mockStripe.checkout.sessions.create=async(p,opts)=>{calls++;captured=p;idem=opts.idempotencyKey;return {id:'cs_test_booking_1',livemode:false,amount_total:30000,currency:'usd',url:'https://checkout.stripe.com/c/pay/cs_test_booking_1'};};
 const attempt=await createServiceTestCheckout(store,mockStripe,makeReq({bookingId:booked.bookingId,amountCents:1}),booked.bookingId,'ops_portal_operator:qa');
 assert.equal(captured.line_items[0].price_data.unit_amount,30000);assert.equal(captured.metadata.service_booking_id,booked.bookingId);assert.equal(idem,attempt.attemptId);
 assert.equal((await createServiceTestCheckout(store,mockStripe,makeReq({}),booked.bookingId,'ops_portal_operator:qa')).duplicate,true);assert.equal(calls,1);
 const session={id:attempt.sessionId,object:'checkout.session',livemode:false,mode:'payment',amount_total:30000,currency:'usd',payment_status:'paid',metadata:captured.metadata};
 const sign=new Stripe(process.env.STRIPE_SERVICE_TEST_SECRET_KEY);
 const event=async(id,s,livemode=false,validSignature=true)=>{
  const payload=JSON.stringify({id,type:'checkout.session.completed',object:'event',created:Math.floor(Date.now()/1000),livemode,data:{object:s}});
  const sig=validSignature?sign.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_SERVICE_TEST_WEBHOOK_SECRET,timestamp:Math.floor(Date.now()/1000)}):'invalid';
  return webhook(new Request('http://localhost/api/enterprise/service-test-webhook',{method:'POST',body:payload,headers:{'stripe-signature':sig}}));
 };
 assert.equal((await event('bad_signature',session,false,false)).status,400);
 assert.equal((await event('live_event',session,true)).status,409);
 assert.equal((await event('wrong_session',{...session,id:'cs_test_wrong'})).status,409);
 assert.equal((await event('wrong_amount',{...session,amount_total:1})).status,409);
 assert.equal((await event('wrong_booking',{...session,metadata:{...session.metadata,service_booking_id:'service_booking_0000000000000000'}})).status,409);
 assert.equal((await event('unrelated_sandbox',{...session,metadata:{}})).status,200);
 assert.equal((await event('unpaid',{...session,payment_status:'unpaid'})).status,200);
 assert.equal((await store.queryTable('service_test_payments',50)).length,0);
 const paid=await event('paid',session);assert.equal(paid.status,200,await paid.clone().text());const result=await paid.json();
 assert.equal((await event('duplicate_other_event',session)).status,200);
 const rows=await store.queryTable('service_test_payments',50);assert.equal(rows.length,1);assert.equal(rows[0].amount_cents,30000);assert.equal(rows[0].booking_id,booked.bookingId);
 assert.equal(rows[0].campaign_attribution.utm_content,'ah-organic-pilot-v1-2026-12-24-7-3');
 assert.equal(rows[0].payment_status,'test_paid');
 assert.equal((await store.queryTable('revenue_events',50)).length,0);
 assert.equal((await store.getRecord('service_bookings',booked.bookingId)).payment_status,'unpaid');
 resetCanonicalStore();assert.equal((await getCanonicalStore().getRecord('service_test_payments',result.paymentId)).status,'done');
 assert.equal(external,0);
 console.log('PASS: actual request and protected booking -> server quote-bound sandbox checkout adapter -> actual signed synthetic webhook, unapproved/forged/mismatched/unpaid/live events rejected or ignored; duplicate paid event one test receipt, no real revenue, payment, or external call.');
} finally{rmSync(dir,{recursive:true,force:true});}
