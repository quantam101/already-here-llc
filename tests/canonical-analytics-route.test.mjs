import assert from 'node:assert/strict';
import {GET as getAnalytics} from '../app/api/enterprise/analytics/route.ts';
import {GET as getDashboard} from '../app/api/dashboard/route.ts';
for(const k of ['VERCEL','VERCEL_ENV','UPSTASH_REDIS_REST_TOKEN','UPSTASH_REDIS_REST_URL','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','AH_PREVIEW_ISOLATION','CANONICAL_SQLITE_PATH','GINC_ADMIN_KEY'])delete process.env[k];
process.env.CANONICAL_STORE_TYPE='memory';
process.env.AHFOS_INTERNAL_API_KEY='synthetic-only-internal-fixture';
process.env.OPS_PORTAL_USER='fixture-user';
process.env.OPS_PORTAL_PASSWORD='fixture-only-password';
for(const [url,get] of [['https://app.example.invalid/api/enterprise/analytics',getAnalytics],['https://app.example.invalid/api/dashboard',getDashboard]]){
 const denied=await get(new Request(url));assert.equal(denied.status,401);assert.match(denied.headers.get('Cache-Control'),/no-store/);
 const invalid=await get(new Request(url,{headers:{Authorization:'Basic invalid'}}));assert.equal(invalid.status,401);
 for(const value of ['Bearer synthetic-only-internal-fixture','Basic '+Buffer.from('fixture-user:fixture-only-password').toString('base64')]){
   const result=await get(new Request(url,{headers:{Authorization:value}}));assert.equal(result.status,503);assert.match(result.headers.get('Cache-Control'),/private.*no-store/);let body=await result.json();assert.equal(body.ok,false);if(body.counts)assert.equal(body.counts.leads,null);
 }
}
console.log('PASS: anonymous and invalid auth denied, authorized unavailable source 503/no-store, no invented zero');

// Real canonical SQLite adapter, isolated temporary synthetic fixture only.
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {getCanonicalStore,resetCanonicalStore,isCanonicalStoreInstanceDurable} from '../lib/canonical-store.ts';
const fixture=mkdtempSync(join(tmpdir(),'ah-analytics-fixture-'));
try{
 resetCanonicalStore();process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(fixture,'fixture.sqlite');process.env.NODE_ENV='production';
 const store=getCanonicalStore();assert.equal(isCanonicalStoreInstanceDurable(store),true);
 assert.equal((await store.executeWrites([
  {table:'leads',id:'fixture-lead',action:'upsert',record:{source:'synthetic_only',email:'fixture-private@example.invalid'}},
  {table:'revenue_events',id:'fixture-failed',action:'upsert',record:{status:'failed',payment_status:'failed',amount_cents:88888,currency:'usd',source:'stripe_invoice'}}
 ])).ok,true);
 const make=url=>new Request(url,{headers:{Authorization:'Basic '+Buffer.from('fixture-user:fixture-only-password').toString('base64')}});
 const dr=await getDashboard(make('https://app.example.invalid/api/dashboard'));assert.equal(dr.status,200);
 const db=await dr.json();assert.equal(db.counts.leads,1);assert.equal(db.counts.revenue_events,1);assert.equal(db.totalRevenueCents,null);assert.equal(db.coverageComplete,false);
 const ar=await getAnalytics(make('https://app.example.invalid/api/enterprise/analytics'));assert.equal(ar.status,200);
 const ab=await ar.json();assert.equal(ab.report.money.failedOrNonCollectedRows,1);assert.equal(ab.report.money.collectedVerifiedCents,null);assert.equal(ab.report.money.candidateGroups.length,0);
 assert.equal(JSON.stringify(ab).includes('fixture-private@example.invalid'),false);
 assert.equal(JSON.stringify(db).includes('fixture-private@example.invalid'),false);
 console.log('PASS: authenticated real temporary SQLite canonical reads; failed invoice does not become revenue; no PII');
}finally{resetCanonicalStore();rmSync(fixture,{recursive:true,force:true});}
