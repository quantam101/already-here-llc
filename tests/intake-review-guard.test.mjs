import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const temp = mkdtempSync(join(tmpdir(), 'intake-review-'));
process.env.CANONICAL_STORE_TYPE='sqlite';
process.env.CANONICAL_SQLITE_PATH=join(temp,'review.sqlite');
delete process.env.VERCEL;
delete process.env.OCI_CANONICAL_URL;
delete process.env.OCI_CANONICAL_API_KEY;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
process.env.NODE_ENV='test';
process.env.RESEND_API_KEY='mock-do-not-send';
process.env.DISPATCH_TO_EMAIL='dispatch@example.invalid';
process.env.FORMSPREE_ENDPOINT='https://example.invalid/do-not-send';
const { buildRevenueIntakeProof, validatedServiceLane } = await import('../lib/revenue-command-intake.ts');
const { getCanonicalStore } = await import('../lib/canonical-store.ts');
const { POST } = await import('../app/api/dispatch/route.ts');
const former = [
'My battery is dead and I need a jump start onsite',
'Need an onsite junk cleanout at our office',
'I need help with a digital download for my project',
'Please jump-start the engine. The battery is dead.',
'The charging system for our handheld barcode scanners stopped working.',
'Help jump-start the database migration',
'Onsite ISP vendor visit for router troubleshooting',
'RFQ for network installation project',
'Replace UPS battery for a server onsite',
'My car will not start; need onsite help',
'Please review our RFQ for website outage monitoring.',
'Our payment platform is down. Customers cannot check out.',
'Need a dump truck to deliver gravel because our dump truck needs repair.',
'The network camera overlooking our dumpster is offline. Please repair it.',
'Help jump-start our vehicle tracking project. We need onsite support for the network rollout.'
];
const fresh=[
'Network vendor quote: replacement car battery and switch repair.',
'Install a dumpster camera at the warehouse', 'I need a website for a truck mechanic',
'The payment server is down, can you schedule an RFQ call?', 'Bid on a network rollout with forklift support',
'Digital product to assist our hauling crew', 'Reboot the access control for fleet trucks',
'Pick up a broken printer', 'Take a scanner to the repair facility', 'Need a new checkout platform',
'Can you help me tomorrow?', 'Refill paper towels', 'Transfer our domain name', 'Urgent Wi-Fi fault today',
'Remove 10 server racks from storage', 'Replace a switch in a truck', 'Review a school technology grant',
'Create an affiliate blog on solar', 'Our site has power but the computer will not start',
'Move the trailer away from camera', 'Badge access is denied',
'Vendor onboarding for hardware supply', 'What is the cost of auto service?',
'Website monitoring subscription, no current outage', 'Network rollout and junk removal both requested',
'Can a technician pick up our UPS?', 'Generator issue at the office',
'Please fix a charging app in my car', 'Need an ebook file format converted',
'Printer error in vehicle inspection room', 'Please review this request for data dump',
'Need the rental property inspection and a modem swapped'
];
const forbidden=new Set(['dispatches','vehicles','hauling_jobs','products','procurement_targets']);
const base={source:'test',fullName:'Synthetic',company:'Example',email:'test@example.invalid',title:'Synthetic intake',submittedAt:'2026-12-27T12:00:00Z'};
for(const [i,body] of [...former,...fresh].entries()){
 const proof=buildRevenueIntakeProof({...base,body,serviceType:'Not sure — route for me'},String(i));
 assert.equal(proof.lane,'AI lead capture');
 assert.equal(proof.routingStatus,'needs_service_review');
 assert.ok(proof.databaseReadyWrites.every(w=>!forbidden.has(w.table)));
 const review=proof.databaseReadyWrites.find(w=>w.table==='reviews');
 assert.equal(review.record.decision,'queued');
 assert.equal(review.record.approval_required,1);
 assert.equal(review.record.routing_status,'needs_service_review');
 assert.equal(review.record.selected_lane,null);
}
for(const x of [undefined,null,'','invalid network repair','network / server / infrastructure extra','rfq plus hauling','smart hands!!!','unknown','__proto__',{},23]){
 assert.equal(validatedServiceLane(x),null);
 const proof=buildRevenueIntakeProof({...base,body:'network down',serviceType:x});
 assert.equal(proof.lane,'AI lead capture');
 assert.ok(proof.databaseReadyWrites.every(w=>!forbidden.has(w.table)));
}
for(const [serviceType,lane,table] of [
 ['Network / server / infrastructure','Dispatch','dispatches'],
 ['Managed IT / recurring support','Dispatch','dispatches'],
 ['Onsite smart hands / break-fix','Dispatch','dispatches'],
 ['AutoWorks diagnostic','AutoWorks','vehicles'],
 ['Hauling cleanout','Hauling','hauling_jobs'],
 ['Procurement / government contracting support','Procurement','procurement_targets'],
 ['Digital product proof','Product / Affiliate','products']
]){
 const proof=buildRevenueIntakeProof({...base,serviceType,body:'The truck and network and dumpster and RFQ conflict.'});
 assert.equal(proof.lane,lane);
 assert.equal(proof.routingStatus,'validated_selection');
 assert.equal(proof.databaseReadyWrites.find(w=>w.table==='reviews').record.selected_lane,lane);
 assert.deepEqual(proof.databaseReadyWrites.filter(w=>forbidden.has(w.table)).map(w=>w.table),[table]);
}
let calls=0;globalThis.fetch=async()=>{calls++;throw Error('provider prohibited in test');};
function request(serviceType,key,opts={}){
 const f=new FormData();
 for(const [k,v] of Object.entries({fullName:'Synthetic',company:'Example',email:'test@example.invalid',siteCity:'Phoenix',serviceType,message:opts.message??'Payment platform down, customers cannot check out.',idempotencyKey:key}))f.set(k,v);
 if(opts.attachment)f.set('attachment',new File(['x'],'sample.pdf',{type:'application/pdf'}));
 if(opts.duplicate)f.append('serviceType','Network / server / infrastructure');
 return new Request('http://localhost/api/dispatch',{method:'POST',headers:{'x-real-ip':opts.ip??'192.0.2.5',...(opts.localProof ? {'x-ah-local-proof':'true'} : {})},body:f});
}
const key='TESTREVIEWONLYKEY12345678901';
const res=await POST(request('Not sure — route for me',key));
assert.equal(res.status,200); const payload=await res.json();
assert.equal(payload.delivery,'canonical_review_only');
assert.equal(payload.dispatchId,'AH-'+key);
assert.equal(payload.reviewRequired,true); assert.equal(calls,0);
const dup=await POST(request('Not sure — route for me',key));assert.equal(dup.status,200);assert.equal((await dup.json()).deduplicated,true);
const store=getCanonicalStore();
const receipt=await store.getRecord('dispatch_submission',key);assert.equal(receipt.status,'done');assert.equal(receipt.canonical_dispatch_id,null);
const review=await store.queryTable('reviews',100);assert.equal(review.filter(r=>r.target_id===receipt.opportunity_id).length,1);
for(const table of forbidden) assert.equal((await store.queryTable(table,100)).length,0);
const bad=await POST(request('Not sure — route for me','TESTREVIEWONLYKEY12345678902',{attachment:true}));assert.equal(bad.status,400);
const duplicate=await POST(request('Not sure — route for me','TESTREVIEWONLYKEY12345678903',{duplicate:true}));assert.equal(duplicate.status,400);
assert.equal(calls,0);
const mismatch=await POST(request('Network / server / infrastructure',key,{ip:'192.0.2.20'}));
assert.equal(mismatch.status,409);
assert.equal((await mismatch.json()).code,'submission_key_conflict');
const mismatchBody=await POST(request('Not sure — route for me',key,{ip:'192.0.2.21',message:'different'}));
assert.equal(mismatchBody.status,409);
const dispatchKey='TESTDISPATCHKEY1234567890123';
const dispatch=await POST(request('Network / server / infrastructure',dispatchKey,{ip:'192.0.2.22',localProof:true})); assert.equal(dispatch.status,200);
const reviewMismatch=await POST(request('Not sure — route for me',dispatchKey,{ip:'192.0.2.23'}));
assert.equal(reviewMismatch.status,409);
const legacyKey='TESTLEGACYKEY123456789012345';
await store.executeWrites([{table:'dispatch_submission',id:legacyKey,action:'upsert',record:{status:'done',dispatch_id:'AH-'+legacyKey,delivery:'resend'}}]);
const legacy=await POST(request('Not sure — route for me',legacyKey,{ip:'192.0.2.24'}));assert.equal(legacy.status,409);
const raceKey='TESTRACEKEY1234567890123456';
const race=await Promise.all([
 POST(request('Not sure — route for me',raceKey,{ip:'192.0.2.25',message:'A'})),
 POST(request('Not sure — route for me',raceKey,{ip:'192.0.2.26',message:'B'}))
]);
assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
const staleKey='TESTSTALEKEY123456789012345';
await store.executeWrites([{table:'dispatch_submission',id:staleKey,action:'upsert',record:{status:'processing',claimed_at_ms:0,promotion_fingerprint:'different'}}]);
const stale=await POST(request('Not sure — route for me',staleKey,{ip:'192.0.2.27'}));assert.equal(stale.status,409);
assert.equal(await store.claimEvent('dispatch_submission',staleKey,{promotion_fingerprint:'other'},{leaseMs:1}),'in_progress');
assert.equal(await store.claimEvent('dispatch_submission',staleKey,{promotion_fingerprint:'different'},{leaseMs:1}),'claimed');
const procurementKey='TESTPROCUREMENTKEY123456789';
const procurement = await POST(request('Procurement / government contracting support',procurementKey,{ip:'192.0.2.29'}));
assert.equal(procurement.status,200);assert.equal((await procurement.json()).reviewRequired,true);
const procReceipt=await store.getRecord('dispatch_submission',procurementKey);
const {listPendingServiceReviews}=await import('../lib/intake-review-queue.ts');
const pendingReviews=await listPendingServiceReviews();
assert.ok(pendingReviews.some(r=>r.opportunityId===receipt.opportunity_id));
assert.ok(pendingReviews.some(r=>r.opportunityId===procReceipt.opportunity_id && r.suggestion==='Procurement'));
assert.ok(!pendingReviews.some(r=>r.opportunityId===dispatchKey));
assert.equal(calls,0);
const child=spawnSync(process.execPath,['--experimental-sqlite','--experimental-strip-types','--import','./tests/register-next-alias.mjs','--input-type=module','-e',`const {getCanonicalStore}=await import('./lib/canonical-store.ts');const s=getCanonicalStore();let r=await s.getRecord('dispatch_submission','${key}');let rows=await s.queryTable('reviews');if(r?.status!=='done'||rows.filter(x=>x.target_id===r.opportunity_id).length!==1)process.exit(1);console.log('fresh process: review and receipt retained');`],{env:process.env,encoding:'utf8'});
assert.equal(child.status,0,child.stderr);console.log(child.stdout);
store.close();rmSync(temp,{recursive:true,force:true});console.log('PASS: 15 prior + 32 fresh automatic review cases, 11 invalid values, 7 explicit choices, real local POST plus duplicate and rejected attachments/duplicate fields, no outbound calls, fresh process recovery.');
