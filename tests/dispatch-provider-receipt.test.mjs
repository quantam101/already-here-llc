import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const temp=mkdtempSync(join(tmpdir(),'dispatch-provider-proof-'));
Object.assign(process.env,{CANONICAL_STORE_TYPE:'sqlite',CANONICAL_SQLITE_PATH:join(temp,'db.sqlite'),NODE_ENV:'test',RESEND_API_KEY:'fake',DISPATCH_TO_EMAIL:'dispatch@example.invalid',FORMSPREE_ENDPOINT:'https://example.invalid/mock'});
for(const k of ['VERCEL','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','PROFITENGINE_URL','NEXT_PUBLIC_PROFITENGINE_URL','PROFITENGINE_WEBHOOK_TOKEN','PROFITENGINE_WEBHOOK_SECRET'])delete process.env[k];
const {POST}=await import('../app/api/dispatch/route.ts');
const {getCanonicalStore,resetCanonicalStore}=await import('../lib/canonical-store.ts');
const {confirmsDispatchReceipt}=await import('../lib/dispatch-offline-queue.ts');
const store=getCanonicalStore();
let scenario='',calls=[];
const mock=async(url,init)=>{
 url=String(url);calls.push({url,key:new Headers(init?.headers).get('Idempotency-Key')});
 if(url.includes('api.resend.com/emails')){
  const body=JSON.parse(init.body);const owner=body.to.includes('dispatch@example.invalid');
  if(scenario==='blank')return Response.json({id:' '});
  if(scenario==='timeout')throw Error('mock timeout');
  if(scenario==='reject')return Response.json({message:'invalid'},{status:422});
  if(!owner&&scenario==='partial')return Response.json({message:'fail'},{status:500});
  return Response.json({id:owner?'inbox-proof':'requester-proof'});
 }
 if(url==='https://example.invalid/mock')return Response.json(scenario==='formspreeBlank'?{}:{next:'https://example.invalid/thanks'});
 throw Error('unexpected synthetic provider '+url);
};
globalThis.fetch=mock;
let ip=10;
function req(key){
 const f=new FormData();
 for(const [k,v] of Object.entries({fullName:'Synthetic',company:'Example',email:'requester@example.invalid',siteCity:'Phoenix',serviceType:'Network / server / infrastructure',message:'Router support requested',idempotencyKey:key}))f.set(k,v);
 return new Request('http://localhost/api/dispatch',{method:'POST',headers:{'x-real-ip':`192.0.2.${ip++}`},body:f});
}
const key=n=>'TESTPROVIDERRECEIPT00000000'+n;
try {
 for(const [n,sc] of [[1,'blank'],[2,'timeout']]){
  scenario=sc;calls=[];
  const a=await POST(req(key(n)));assert.equal(a.status,409);assert.equal(calls.length,1);
  const b=await POST(req(key(n)));assert.equal(b.status,409);assert.equal(calls.length,1);
 }
 scenario='partial';calls=[];
 let res=await POST(req(key(3)));
 assert.equal(res.status,200);assert.equal((await res.json()).requesterReceiptConfirmed,false);assert.equal(calls.length,2);
 assert.equal(calls[0].key,`dispatch-inbox/AH-${key(3)}`);assert.equal(calls[1].key,`dispatch-requester/AH-${key(3)}`);
 const repeated=await POST(req(key(3)));assert.equal(repeated.status,200);assert.equal((await repeated.json()).requesterReceiptConfirmed,false);assert.equal(calls.length,2);
 scenario='reject';calls=[];res=await POST(req(key(4)));
 assert.equal(res.status,200);assert.equal((await res.json()).delivery,'formspree');assert.equal(calls.length,2);assert.equal(calls[1].url,'https://example.invalid/mock');
 scenario='formspreeBlank';calls=[];delete process.env.RESEND_API_KEY;res=await POST(req(key(6)));assert.equal(res.status,409);assert.equal(calls.length,1);assert.equal((await POST(req(key(6)))).status,409);assert.equal(calls.length,1);process.env.RESEND_API_KEY='fake';
 scenario='ok';calls=[];const write=store.executeWrites.bind(store);
 store.executeWrites=async writes=>writes.some(w=>w.table==='dispatch_submission'&&w.record.status==='done')?{ok:false,written:0,failed:[]}:write(writes);
 res=await POST(req(key(5)));assert.equal(res.status,409);assert.equal(calls.length,2);
 store.executeWrites=write;
 const before=await store.getRecord('dispatch_submission',key(5));await write([{table:'dispatch_submission',id:key(5),action:'upsert',record:{...before,claimed_at_ms:0}}]);
 res=await POST(req(key(5)));assert.equal(res.status,409);assert.equal(calls.length,2);assert.ok(await store.getRecord('dispatch_provider_intent',`provider-${key(5)}`));
 assert.equal(confirmsDispatchReceipt(Response.json({}),{ok:true,dispatchId:`AH-${key(5)}`,delivery:'uncertain'},key(5)),false);
 assert.equal(confirmsDispatchReceipt(Response.json({}),{ok:true,dispatchId:`AH-${key(5)}`},key(5)),false);
 console.log('PASS blank/timeout/partial provider, definitive fallback, stale lease and failed settlement; no duplicate sends');
}finally {resetCanonicalStore();rmSync(temp,{recursive:true,force:true});}
