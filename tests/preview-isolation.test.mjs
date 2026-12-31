import assert from 'node:assert/strict';
import { isPreviewIsolation, hasIsolatedPreviewStore, previewAccess, isPreviewFixtureEmail } from '../lib/preview-isolation.ts';

const isolated = { VERCEL:'1', VERCEL_ENV:'preview', NODE_ENV:'production', CANONICAL_STORE_TYPE:'upstash',
  ENTERPRISE_STORE_TYPE:'upstash', CANONICAL_REDIS_PREFIX:'ah-preview-fixture-12345678',
  UPSTASH_REDIS_REST_URL:'https://preview-redis.invalid', UPSTASH_REDIS_REST_TOKEN:'synthetic-test-token' };
const q=new URLSearchParams();
assert.equal(isPreviewIsolation(isolated),true);
assert.equal(isPreviewIsolation({VERCEL:'1',VERCEL_ENV:'production'}),false);
assert.equal(isPreviewIsolation({VERCEL:'1'}),true,'unknown hosted mode is not trusted production');
assert.equal(isPreviewIsolation({NODE_ENV:'test'}),false,'local tests can exercise mocked delivery');
assert.equal(hasIsolatedPreviewStore(isolated),true);
for (const changed of [{CANONICAL_REDIS_PREFIX:'canonical'},{CANONICAL_STORE_TYPE:'remote'},{ENTERPRISE_STORE_TYPE:'memory'},{UPSTASH_REDIS_REST_TOKEN:''}]) {
  assert.equal(hasIsolatedPreviewStore({...isolated,...changed}),false);
  assert.equal(previewAccess('/api/dispatch','POST',q,{...isolated,...changed}),'store_unavailable');
}
for (const path of ['/api/stripe/checkout','/api/stripe/webhook','/api/newsletter-subscribe','/api/ai-receptionist/conversation','/api/ai-receptionist/sms','/api/enterprise/dispatch','/api/enterprise/connector','/api/enterprise/cron','/api/communications-promote','/api/communications-link','/api/outreach','/api/health/live-services','/api/applicants','/api/sms','/api/platform/profitengine','/api/work-orders','/API/stripe/checkout/']) {
  for(const method of ['GET','POST','PUT','DELETE']) assert.equal(previewAccess(path,method,q,isolated),'blocked',path+' '+method);
}
for(const path of ['/api/dispatch','/api/enterprise/orchestrator','/api/enterprise/approvals','/api/revenue-command-spine/intake']) {
  assert.equal(previewAccess(path,'POST',q,isolated),'allow');
}
assert.equal(previewAccess('/api/phoenix-cabling-lead','POST',q,isolated),'blocked');
assert.equal(previewAccess('/api/phoenix-cabling-lead','GET',q,isolated),'allow');
assert.equal(previewAccess('/dispatch','POST',q,isolated),'blocked','server actions fail closed');
assert.equal(previewAccess('/api/stripe/checkout','POST',q,{VERCEL:'1',VERCEL_ENV:'production'}),'allow','production behavior unchanged');
assert.equal(previewAccess('/api/enterprise/orchestrator','GET',new URLSearchParams('operation=healthcheck_backend'),{}),'allow');
assert.equal(previewAccess('/api/enterprise/orchestrator','GET',new URLSearchParams('operation=healthcheck_backend'),{VERCEL:'1',VERCEL_ENV:'preview'}),'allow');
assert.equal(previewAccess('/api/enterprise/orchestrator','GET',new URLSearchParams('operation=healthcheck_backend&readiness=1'),{VERCEL:'1',VERCEL_ENV:'preview'}),'store_unavailable');
assert.equal(isPreviewFixtureEmail('test@example.invalid'),true);
for(const email of ['test@example.com','fake@invalid','test@invalid.example.com','@example.invalid'])assert.equal(isPreviewFixtureEmail(email),false);

Object.assign(process.env,isolated,{NODE_ENV:'test',RESEND_API_KEY:'fake-provider-key',DISPATCH_TO_EMAIL:'owner@example.invalid',
  FORMSPREE_ENDPOINT:'https://external-provider.invalid/form',PROFITENGINE_URL:'https://external-provider.invalid',
  OCI_CANONICAL_URL:'https://forbidden-production-canonical.invalid',OCI_CANONICAL_API_KEY:'fake-remote'});
let redisCalls=0,providerCalls=0;
function isApprovedFixtureRedisOrigin(value){
  try {const u=new URL(String(value));return u.origin==='https://preview-redis.invalid'&&!u.username&&!u.password;} catch {return false;}
}
assert.equal(isApprovedFixtureRedisOrigin('https://preview-redis.invalid/pipeline'),true);
assert.equal(isApprovedFixtureRedisOrigin('https://preview-redis.invalid.evil.invalid/pipeline'),false);
assert.equal(isApprovedFixtureRedisOrigin('https://preview-redis.invalid@evil.invalid/pipeline'),false);
globalThis.fetch=async (url,init)=>{
  const target=String(url);
  if(!isApprovedFixtureRedisOrigin(target)){providerCalls++;throw Error('external provider attempted: '+target);}
  redisCalls++;
  const body=JSON.parse(init.body);
  assert.ok(Array.isArray(body));
  // Upstash SDK rate limiter only; the canonical adapter contract below uses
  // an in-memory fixture. No network or real provider credentials in this test.
  return new Response(JSON.stringify([{result:1},{result:1}]),{status:200,headers:{'content-type':'application/json'}});
};
const {getCanonicalStore,getCanonicalStoreMode,resetCanonicalStore,UpstashCanonicalStore}=await import('../lib/canonical-store.ts');
const {POST,GET}=await import('../app/api/dispatch/route.ts');
const {POST:campaign,GET:campaignStatus}=await import('../app/api/phoenix-cabling-lead/route.ts');
const {POST:externalObjective}=await import('../app/api/enterprise/dispatch/route.ts');
const {confirmsDispatchReceipt}=await import('../lib/dispatch-offline-queue.ts');
const {getEnterpriseStore,resetEnterpriseStore}=await import('../lib/enterprise-store.ts');
const {proxy}=await import('../proxy.ts');
const previewRequest=(path,method='GET')=>({nextUrl:new URL('https://preview.example.invalid'+path),method,headers:new Headers()});
assert.equal(getCanonicalStoreMode(),'upstash','inherited remote credentials cannot win in preview');
const store=getCanonicalStore();
assert.ok(store instanceof UpstashCanonicalStore);
const rows=new Map();
const slot=(table,id)=>table+':'+id;
store.claimEvent=async (table,id,record)=>{const k=slot(table,id);const old=rows.get(k);if(old?.status==='done')return 'done';if(old)return 'in_progress';rows.set(k,{...record,status:'processing'});return 'claimed';};
store.getRecord=async (table,id)=>rows.get(slot(table,id));
store.executeWrites=async writes=>{for(const w of writes){const k=slot(w.table,w.id);rows.set(k,{...rows.get(k),...w.record,id:w.id});}return {ok:true,insertedIds:writes.map(w=>w.id),failed:[]};};

function req(service,key,email='fixture@example.invalid',attachment=false){
 const f=new FormData();for(const [k,v] of Object.entries({fullName:'Synthetic',company:'Fixture',email,siteCity:'Phoenix',serviceType:service,message:'Synthetic preview test, network issue.',idempotencyKey:key}))f.set(k,v);
 if(attachment)f.set('attachment',new File(['test'],'test.pdf',{type:'application/pdf'}));
 return new Request('https://preview.example.invalid/api/dispatch',{method:'POST',headers:{'x-real-ip':'192.0.2.100'},body:f});
}
const read=await (await GET()).json();assert.equal(read.externalDeliveryEnabled,false);assert.equal(read.previewOnly,true);assert.equal(read.isolatedStoreConfigured,true);
const k1='PREVIEWFIXTURE000000000000001',k2='PREVIEWFIXTURE000000000000002';
const a=await POST(req('Network / server / infrastructure',k1));assert.equal(a.status,200);const ar=await a.json();
assert.equal(ar.delivery,'preview_canonical_only');assert.equal(ar.persistedExternally,false);assert.equal(ar.previewOnly,true);assert.equal(ar.reviewRequired,true);
assert.equal(confirmsDispatchReceipt(a,ar,k1),true);
assert.equal(confirmsDispatchReceipt(a,{...ar,previewOnly:false},k1),false);
assert.equal(confirmsDispatchReceipt(a,{...ar,persistedExternally:true},k1),false);
assert.equal([...rows.keys()].filter(k=>k.startsWith('dispatches:')).length,1);
const b=await POST(req('Not sure — route for me',k2));assert.equal(b.status,200);const br=await b.json();assert.equal(br.delivery,'preview_canonical_only');assert.equal([...rows.keys()].filter(k=>k.startsWith('dispatches:')).length,1);
assert.ok([...rows].some(([k,v])=>k.startsWith('reviews:')&&v.routing_status==='needs_service_review'));
const replay=await POST(req('Network / server / infrastructure',k1));assert.equal(replay.status,200);assert.equal((await replay.json()).deduplicated,true);
assert.equal([...rows.keys()].filter(k=>k.startsWith('dispatches:')).length,1);
assert.equal((await POST(req('Network / server / infrastructure','PREVIEWFIXTURE000000000000003','real@example.com'))).status,400);
assert.equal((await POST(req('Network / server / infrastructure','PREVIEWFIXTURE000000000000004','fixture@example.invalid',true))).status,400);
assert.equal((await campaign(new Request('https://preview.example.invalid/api/phoenix-cabling-lead',{method:'POST'}))).status,403);
assert.equal((await (await campaignStatus()).json()).emailDeliveryAvailable,false);
assert.equal((await externalObjective(new Request('https://preview.example.invalid/api/enterprise/dispatch',{method:'POST'}))).status,403);
assert.equal(providerCalls,0);
assert.ok(redisCalls>0);
const block=proxy(previewRequest('/api/stripe/checkout','POST'));assert.equal(block.status,403);
const allow=proxy(previewRequest('/dispatch'));assert.equal(allow.status,200);
const cspSources=(allow.headers.get('content-security-policy')??'').split(/[;\s]+/);
const analyticsHosts=cspSources.flatMap(token=>{try{return [new URL(token).hostname];}catch{return [];}});
assert.ok(!analyticsHosts.some(host=>host==='google-analytics.com'||host.endsWith('.google-analytics.com')));
delete process.env.CANONICAL_REDIS_PREFIX;resetCanonicalStore();resetEnterpriseStore();
assert.throws(getCanonicalStore,/Isolated preview/);assert.throws(getEnterpriseStore,/Isolated preview/);
assert.equal((await POST(req('Not sure — route for me','PREVIEWFIXTURE000000000000005'))).status,503);
assert.equal(providerCalls,0);
console.log('PASS preview policy: known/uncertain fixture receipt and replay, production behavior unchanged, external provider calls zero, inherited OCI excluded, exact namespace required.');
