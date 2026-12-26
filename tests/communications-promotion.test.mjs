import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
const directory=mkdtempSync(join(tmpdir(),'canonical-promotion-'));
process.env.NODE_ENV='test';process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(directory,'canonical.db');
for(const k of ['VERCEL','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','RESEND_API_KEY','DISPATCH_TO_EMAIL','FORMSPREE_ENDPOINT'])delete process.env[k];
if(process.env.TEST_OCI_URL){
 // Only use disposable loopback test servers, never real OCI.
 const target=new URL(process.env.TEST_OCI_URL);
 assert.equal(target.hostname,'127.0.0.1');
 assert.equal(target.protocol,'http:');
 process.env.OCI_CANONICAL_URL=process.env.TEST_OCI_URL;
 process.env.OCI_CANONICAL_API_KEY='isolated-oci-test-only';
}
const secret='promotion-only-test-01234567890123456',linkSecret='separate-link-test-01234567890123456',instanceId='already-here-test';
process.env.COMMUNICATIONS_PROMOTE_ENABLED='true';process.env.COMMUNICATIONS_PROMOTE_SECRET=secret;process.env.COMMUNICATIONS_LINK_SECRET=linkSecret;process.env.COMMUNICATIONS_LINK_INSTANCE=instanceId;
const {POST:dispatchPOST}=await import('../app/api/dispatch/route.ts');
const {POST:genericPOST}=await import('../app/api/revenue-command-spine/intake/route.ts');
const {POST:promotePOST}=await import('../app/api/communications-promote/route.js');
const {POST:linkPOST}=await import('../app/api/communications-link/route.js');
const {GET:workOrdersGet,POST:workOrdersPost}=await import('../app/api/work-orders/route.ts');
const {GET:autoGet,POST:autoPost}=await import('../app/api/autoworks/intake/route.ts');
const {POST:assignPOST}=await import('../app/api/assignments/route.ts');

const {handleLookup,encodeLookup,signLookup}=await import('../app/api/communications-lookup/lookup.mjs');
const {encodePromotion,signature}=await import('../app/api/communications-promote/promote.mjs');
const {encodeLink,signRequest}=await import('../app/api/communications-link/bridge.mjs');
const {getCanonicalStore,resetCanonicalStore}=await import('../lib/canonical-store.ts');
const key='X'.repeat(30);
const form=()=>{const f=new FormData();for(const[k,v]of Object.entries({idempotencyKey:key,fullName:'Isolated Synthetic Person',company:'Synthetic Test LLC',email:'test@example.invalid',phone:'+16025550100',siteCity:'Phoenix',siteZip:'85007',serviceType:'Onsite smart hands / break-fix',message:'Synthetic urgent request, never dispatch',requestedDate:'2026-12-29',requestedTime:'09:45',requestedWindow:'Same-day preferred'}))f.set(k,v);return f};
const localSubmit=(f=form())=>dispatchPOST(new Request('http://localhost/api/dispatch',{method:'POST',body:f,headers:{'x-ah-local-proof':'true','x-real-ip':'192.0.2.22'}}));
const promote=(v,forged=false)=>{const raw=encodePromotion(v),ts=String(Math.floor(Date.now()/1000));return promotePOST(new Request('http://localhost/api/communications-promote',{method:'POST',headers:{'Content-Type':'application/json','X-AH-Promote-Timestamp':ts,'X-AH-Promote-Signature':forged?'0'.repeat(64):signature(secret,ts,raw)},body:raw}));};
const link=v=>{const raw=encodeLink(v),ts=String(Math.floor(Date.now()/1000));return linkPOST(new Request('http://localhost/api/communications-link',{method:'POST',headers:{'Content-Type':'application/json','X-AH-Link-Timestamp':ts,'X-AH-Link-Signature':signRequest(linkSecret,ts,raw)},body:raw}));};
try{
 const invalid=form();invalid.set('requestedDate','2026-02-30');assert.equal((await localSubmit(invalid)).status,400);
 const first=await localSubmit();assert.equal(first.status,200);const receipt=await first.json();assert.equal(receipt.ok,true);assert.equal(receipt.delivery,'local_proof_only');assert.equal(receipt.dispatchId,'AH-'+key);
 const retry=await localSubmit();assert.equal((await retry.json()).dispatchId,receipt.dispatchId);
 const store=getCanonicalStore();assert.equal((await store.queryTable('dispatches')).length,1);assert.equal((await store.queryTable('jobs')).length,0);
 const verified={instanceId,dispatchId:receipt.dispatchId,confirmed:true,siteAddress:'123 Synthetic Test Lane',siteCity:'Phoenix',siteState:'AZ',siteZip:'85007',nonce:'a'.repeat(32)};
 process.env.COMMUNICATIONS_PROMOTE_ENABLED='false';assert.equal((await promote(verified)).status,503);process.env.COMMUNICATIONS_PROMOTE_ENABLED='true';
 assert.equal((await promote(verified,true)).status,403);
 assert.equal((await promote({...verified,dispatchId:'AH-'+'B'.repeat(30)})).status,404);
 const fakeReceipt='AH-'+'B'.repeat(30);
 const fake=await genericPOST(new Request('http://localhost/api/revenue-command-spine/intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'website_dispatch_form',fullName:'Forged Synthetic',company:'Synthetic Fake LLC',email:'fake@example.invalid',title:'['+fakeReceipt+'] Network dispatch',body:'Network dispatch fake',serviceType:'network'})}));
 assert.equal(fake.status,200);assert.equal((await promote({...verified,dispatchId:fakeReceipt})).status,404);
 const malformed=await store.getRecord('dispatch_submission',key);
 const realLeadId=malformed.lead_id;
 assert.equal(typeof realLeadId,'string');
 await store.executeWrites([{table:'dispatch_submission',id:key,action:'upsert',record:{...malformed,lead_id:'lead_'+'f'.repeat(16)}}]);
 assert.equal((await promote(verified)).status,409);
 await store.executeWrites([{table:'dispatch_submission',id:key,action:'upsert',record:{...malformed,lead_id:realLeadId}}]);
 const created=await promote(verified);assert.equal(created.status,200);const {result}=await created.json();assert.equal(result.dispatchClearance,'not_verified');
 assert.equal((await store.queryTable('jobs')).length,1);assert.equal((await store.getRecord('jobs',result.jobId)).status,'queued_for_review');
 const job=await store.getRecord('jobs',result.jobId);
 assert.equal(job.requested_date,'2026-12-29');assert.equal(job.requested_time,'09:45');
 assert.equal(job.requested_window,'Same-day preferred');
 const publicGet=path=>new Request('http://localhost'+path);
 assert.equal((await workOrdersGet(publicGet('/api/work-orders?id='+result.jobId))).status,401);
 assert.equal((await autoGet(publicGet('/api/autoworks/intake?id='+result.jobId))).status,404);
 assert.equal((await workOrdersGet(publicGet('/api/work-orders'))).status,401);
 process.env.AHFOS_INTERNAL_API_KEY='isolated-test-internal-key';
 const privateRead=await workOrdersGet(new Request('http://localhost/api/work-orders?id='+result.jobId,{headers:{'x-api-key':'isolated-test-internal-key'}}));
 assert.equal(privateRead.status,200);assert.equal((await privateRead.json()).record.site_address,'123 Synthetic Test Lane');

 await store.executeWrites([{table:'technicians',id:'tech_'+'9'.repeat(16),action:'insert',record:{name:'Synthetic technician',status:'approved'}}]);
 const assignRequest=new Request('http://localhost/api/assignments',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':'isolated-test-internal-key'},body:JSON.stringify({workOrderId:result.jobId,technicianId:'tech_'+'9'.repeat(16),assignedBy:'untrusted'})});
 assert.equal((await assignPOST(assignRequest)).status,403);
 const spoof={source:'website_dispatch_promotion',customerName:'Synthetic Spoof',company:'Synthetic LLC',email:'fake@example.invalid',siteAddress:'Fake',siteCity:'Phoenix',siteState:'AZ',scope:'Fake',serviceType:'Network',locationCity:'Phoenix',locationState:'AZ',complaint:'Fake'};
 for(const [path,handler] of [['/api/work-orders',workOrdersPost],['/api/autoworks/intake',autoPost]])assert.equal((await handler(new Request('http://localhost'+path,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':'isolated-test-internal-key'},body:JSON.stringify(spoof)}))).status,403);
 delete process.env.AHFOS_INTERNAL_API_KEY;


 const retries=await Promise.all(Array.from({length:20},()=>promote(verified)));assert.ok(retries.every(r=>r.status===200));assert.equal((await store.queryTable('jobs')).length,1);
 assert.equal((await promote({...verified,siteAddress:'Conflicting Site'})).status,409);
 const independentPhone={instanceId,ticketId:'b'.repeat(32),jobId:result.jobId,assignmentId:null,technicianId:null,partnerId:null};
 assert.equal((await link(independentPhone)).status,200);assert.equal((await link(independentPhone)).status,200);
 assert.equal((await store.queryTable('communications')).length,1);assert.equal((await store.queryTable('assignments')).length,0);
 assert.equal((await link({...independentPhone,ticketId:'c'.repeat(32),assignmentId:'assignment_'+'d'.repeat(16),technicianId:'tech_'+'e'.repeat(16),partnerId:'org_'+'f'.repeat(16)})).status,409);
 const lookupSecret='isolated-test-lookup-012345678901234';
 const raw=encodeLookup({instanceId,scope:'job',id:'job_'+'9'.repeat(16),query:'',offset:0,limit:1,nonce:'d'.repeat(32)}),ts=String(Math.floor(Date.now()/1000));
 const lookup=await handleLookup(new Request('http://localhost/api/communications-lookup',{method:'POST',headers:{'Content-Type':'application/json','X-AH-Lookup-Timestamp':ts,'X-AH-Lookup-Signature':signLookup(lookupSecret,ts,raw)},body:raw}),{store,durable:true,secret:lookupSecret,instanceId});
 assert.equal(lookup.status,404);
 const safeRaw=encodeLookup({instanceId,scope:'job',id:result.jobId,query:'',offset:0,limit:1,nonce:'e'.repeat(32)});
 const safeLookup=await handleLookup(new Request('http://localhost/api/communications-lookup',{method:'POST',headers:{'Content-Type':'application/json','X-AH-Lookup-Timestamp':ts,'X-AH-Lookup-Signature':signLookup(lookupSecret,ts,safeRaw)},body:safeRaw}),{store,durable:true,secret:lookupSecret,instanceId});
 const safeJob=(await safeLookup.json()).result.job;
 assert.equal(safeJob.requestedDate,'2026-12-29');assert.equal(safeJob.requestedTime,'09:45');assert.equal(safeJob.email,undefined);assert.equal(safeJob.customer_name,undefined);assert.equal(safeJob.site_address,undefined);

 if(process.env.TEST_OCI_URL){
  resetCanonicalStore();process.env.OCI_CANONICAL_API_KEY='wrong-key';
  await assert.rejects(()=>getCanonicalStore().getRecord('jobs',result.jobId),/401/);
 }
 console.log('PASS actual local-only urgent website route → canonical receipt → owner review-only promotion → independent phone ticket reference, 20 retries, one job, one communication, zero assignments.');
}finally{resetCanonicalStore();rmSync(directory,{recursive:true,force:true});}
