import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const dir=mkdtempSync(join(tmpdir(),'booking-candidate-'));
process.env.NODE_ENV='test';
process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(dir,'test.db');
process.env.OPS_PORTAL_USER='qa';process.env.OPS_PORTAL_PASSWORD='fixture-only-not-secret';
process.env.AHFOS_INTERNAL_API_KEY='fixture-internal-only';
for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','CANONICAL_STORE_URL','VERCEL','VERCEL_ENV','AH_PREVIEW_ISOLATION','RESEND_API_KEY','DISPATCH_TO_EMAIL','FORMSPREE_ENDPOINT'])delete process.env[k];
let external=0;globalThis.fetch=async()=>{external++;throw Error('No external calls permitted');};
try {
 const {POST:intake}=await import('../app/api/dispatch/route.ts');
 const {POST:book}=await import('../app/api/enterprise/service-bookings/route.ts');
 const {getCanonicalStore,resetCanonicalStore}=await import('../lib/canonical-store.ts');
 const {previewAccess}=await import('../lib/preview-isolation.ts');
 const key='BOOKINGTEST'+'A'.repeat(15), uncertain='BOOKINGTEST'+'B'.repeat(15), second='BOOKINGTEST'+'C'.repeat(15);
 let ip=0;
 async function submit(submissionKey,serviceType){
  const body=new FormData();
  for(const [k,v] of Object.entries({idempotencyKey:submissionKey,fullName:'QA fixture',company:'QA isolated',email:'qa@example.invalid',siteCity:'Phoenix',serviceType,message:'Synthetic scope; no customers or actual work.',utm_source:'facebook',utm_medium:'organic_social',utm_campaign:'ah-organic-pilot-v1',utm_content:'ah-organic-pilot-v1-2026-12-24-7-3'}))body.set(k,v);
  const r=await intake(new Request('http://localhost/api/dispatch',{method:'POST',body,headers:{'x-ah-local-proof':'true','x-real-ip':'192.0.2.'+(++ip)}}));assert.equal(r.status,200,await r.clone().text());return r.json();
 }
 await submit(key,'Onsite smart hands / break-fix'); await submit(uncertain,'Not sure — route for me'); await submit(second,'Onsite smart hands / break-fix');
 const accepted={submissionKey:key,quoteReference:'QA-quote-1',acceptanceReference:'QA-customer-confirmation',acceptedScope:'Synthetic 2-hour smart-hands scope',scheduledStart:new Date(Date.now()+86400000).toISOString().replace(/\.\d{3}Z$/,'Z'),amountCents:30000};
 const auth='Basic '+Buffer.from('qa:fixture-only-not-secret').toString('base64');
 const invoke=(input,headers={authorization:auth,origin:'http://localhost','content-type':'application/json'})=>book(new Request('http://localhost/api/enterprise/service-bookings',{method:'POST',body:JSON.stringify(input),headers}));
 assert.equal((await invoke(accepted,{'content-type':'application/json'})).status,403);
 assert.equal((await invoke(accepted,{'x-internal-api-key':'fixture-internal-only',origin:'http://localhost','content-type':'application/json'})).status,403);
 assert.equal((await invoke(accepted,{authorization:auth,origin:'https://evil.invalid','content-type':'application/json'})).status,403);
 assert.equal((await invoke({...accepted,submissionKey:uncertain})).status,409);
 assert.equal((await invoke({...accepted,submissionKey:'D'.repeat(26)})).status,409);
 assert.equal((await invoke({...accepted,amountCents:-1})).status,409);
 assert.equal((await invoke({...accepted,acceptanceReference:''})).status,409);
 assert.equal((await invoke({...accepted,scheduledStart:'2026-01-01T09:00'})).status,409);
 assert.equal((await invoke({...accepted,scheduledStart:'2027-02-30T09:00:00Z'})).status,409);
 const result=await invoke(accepted);assert.equal(result.status,200,await result.clone().text());const booked=await result.json();
 assert.equal(booked.bookingStatus,'booked');assert.equal(booked.paymentStatus,'unpaid');assert.equal(booked.externalActions,false);
 const s=getCanonicalStore();const b=await s.getRecord('service_bookings',booked.bookingId);
 assert.equal(b.status,'done');assert.equal(b.accepted_amount_cents,30000);assert.equal(b.evidence_status,'synthetic_operator_fixture');
 assert.equal(b.campaign_attribution.utm_content,'ah-organic-pilot-v1-2026-12-24-7-3');
 assert.equal((await s.getRecord('jobs',booked.jobId)).booking_id,booked.bookingId);
 assert.equal((await s.getRecord('service_quotes',booked.quoteId)).accepted_amount_cents,30000);
 assert.equal((await s.getRecord('dispatches',b.dispatch_id)).dispatch_status,'booked');
 assert.equal((await s.queryTable('audit_logs',100)).filter(a=>a.action==='record_accepted_service_booking').length,1);
 const repeated=await invoke(accepted);assert.equal(repeated.status,200);assert.equal((await repeated.json()).duplicate,true);
 assert.equal((await invoke({...accepted,amountCents:40000})).status,409);
 const competing={...accepted,submissionKey:second};
 const competingResults=await Promise.all([invoke(competing),invoke({...competing,amountCents:41000})]);
 assert.equal(competingResults.filter(r=>r.status===200).length,1);
 assert.equal(competingResults.filter(r=>r.status===409||r.status===503).length,1);
 assert.equal((await s.queryTable('service_bookings',100)).filter(x=>x.status==='done').length,2);
 assert.equal((await s.queryTable('jobs',100)).length,2);
 // Failure before authority: no projected booked status; held lock prevents blind retry.
 const interrupted='BOOKINGTEST'+'E'.repeat(15);
 await submit(interrupted,'Smart Hands');
 const before=await s.getRecord('dispatch_submission',interrupted);
 const original=s.guardedWrites.bind(s);
 s.guardedWrites=async (conditions,writes)=>writes.some(w=>w.table==='service_bookings'&&w.record.status==='done')?false:original(conditions,writes);
 assert.equal((await invoke({...accepted,submissionKey:interrupted})).status,503);
 const interruptedDispatch=await s.getRecord('dispatches',before.canonical_dispatch_id);
 assert.equal(interruptedDispatch.dispatch_status,'queued_for_review');
 assert.equal((await s.getRecord('jobs',interruptedDispatch.job_id)).status,'booking_pending_confirmation');
 s.guardedWrites=original;
 assert.equal((await invoke({...accepted,submissionKey:interrupted})).status,503);
 // Failure after authoritative confirmation: deterministic projections are safely repaired on identical retry.
 const projection='BOOKINGTEST'+'F'.repeat(15);
 await submit(projection,'Smart Hands');
 const projectionReceipt=await s.getRecord('dispatch_submission',projection);
 s.guardedWrites=async (conditions,writes)=>writes.some(w=>w.table==='dispatches'&&w.record.dispatch_status==='booked')?false:original(conditions,writes);
 assert.equal((await invoke({...accepted,submissionKey:projection})).status,503);
 assert.equal((await s.getRecord('dispatches',projectionReceipt.canonical_dispatch_id)).dispatch_status,'queued_for_review');
 s.guardedWrites=original;
 const repair=await invoke({...accepted,submissionKey:projection});assert.equal(repair.status,200);assert.equal((await repair.json()).duplicate,true);
 assert.equal((await s.getRecord('dispatches',projectionReceipt.canonical_dispatch_id)).dispatch_status,'booked');
 // Deterministic two-connection race: a worker advances dispatch after
 // the booking reads its prior state but before its guarded transition.
 const race='BOOKINGTEST'+'G'.repeat(15);
 await submit(race,'Smart Hands');
 const raceReceipt=await s.getRecord('dispatch_submission',race);
 const other=new DatabaseSync(join(dir,'test.db'));
 let advanced=false;
 try {
  s.guardedWrites=async (conditions,writes)=>{
   if(!advanced&&writes.some(w=>w.table==='dispatches'&&w.record.dispatch_status==='booked')){
    const row=other.prepare("SELECT payload FROM canonical_records WHERE table_name='dispatches' AND id=?").get(raceReceipt.canonical_dispatch_id);
    const dispatch=JSON.parse(row.payload);dispatch.dispatch_status='dispatched';dispatch.updated_at='2026-12-31T05:00:00.000Z';
    other.prepare("UPDATE canonical_records SET payload=?,updated_at=? WHERE id=?").run(JSON.stringify(dispatch),dispatch.updated_at,raceReceipt.canonical_dispatch_id);
    advanced=true;
   }
   return original(conditions,writes);
  };
  assert.equal((await invoke({...accepted,submissionKey:race})).status,503);
  assert.equal(advanced,true);
  const currentDispatch=await s.getRecord('dispatches',raceReceipt.canonical_dispatch_id);
  assert.equal(currentDispatch.dispatch_status,'dispatched');
  // The multi-row transaction does not project job/opportunity partially.
  assert.equal((await s.getRecord('jobs',currentDispatch.job_id)).status,'booking_pending_confirmation');
  assert.equal((await s.getRecord('opportunities',raceReceipt.opportunity_id)).status,'queued_for_review');
 } finally{other.close();s.guardedWrites=original;}
 assert.equal((await invoke({...accepted,submissionKey:race})).status,503);
 const {recordAcceptedBooking}=await import('../lib/service-booking.ts');
 await assert.rejects(recordAcceptedBooking({getRecord(){throw Error('must not read/write unsupported adapter');}},accepted,'qa',{preview:false,localProof:false}),/Atomic booking transitions unavailable/);

 resetCanonicalStore();
 assert.equal((await getCanonicalStore().getRecord('service_bookings',booked.bookingId)).status,'done');
 assert.equal(previewAccess('/api/enterprise/service-bookings','POST',new URLSearchParams(),{VERCEL_ENV:'preview'}),'store_unavailable');
 assert.equal(previewAccess('/api/stripe/checkout','POST',new URLSearchParams(),{VERCEL_ENV:'preview'}),'blocked');
 assert.equal(external,0);
 console.log('PASS: actual protected booking handler persisted linked quote/job/receipt/dispatch, invalid and unauthorized cases rejected, same-key repeat idempotent, concurrent conflict blocked, partial-write containment, atomic projection recovery and concurrent progression fencing, durable restart, no external or payment actions');
}finally{rmSync(dir,{recursive:true,force:true});}
