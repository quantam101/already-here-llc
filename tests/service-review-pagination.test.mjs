import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCanonicalStore, resetCanonicalStore, UpstashCanonicalStore } from '../lib/canonical-store.ts';
import { listServiceReviewPage, REVIEW_PAGE_SIZE } from '../lib/intake-review-queue.ts';

const envNames=['NODE_ENV','CANONICAL_STORE_TYPE','CANONICAL_SQLITE_PATH','VERCEL','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN'];
const old=Object.fromEntries(envNames.map(k=>[k,process.env[k]]));
const dir=mkdtempSync(join(tmpdir(),'review-pages-'));
const originalFetch=globalThis.fetch;
try{
  for(const key of envNames) delete process.env[key];
  process.env.NODE_ENV='test';process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(dir,'review.db');
  resetCanonicalStore();
  const s=getCanonicalStore();
  const writes=[
    {table:'reviews',id:'old-review',action:'insert',record:{id:'old-review',decision:'queued',target_table:'opportunities',target_id:'old-opportunity',routing_status:'needs_service_review',selected_lane:null,suggested_lane:'Dispatch',created_at:'2020-01-01T00:00:00Z'}},
    {table:'opportunities',id:'old-opportunity',action:'insert',record:{id:'old-opportunity',lane:'AI lead capture',routing_status:'needs_service_review',lead_id:'old-lead'}},
    {table:'leads',id:'old-lead',action:'insert',record:{id:'old-lead',title:'Old pending synthetic request',body:'Review this'}}
  ];
  for(let i=0;i<221;i++)writes.push({table:'reviews',id:'new-'+String(i).padStart(3,'0'),action:'insert',record:{id:'new-'+String(i).padStart(3,'0'),decision:'reviewed',target_table:'opportunities',target_id:'ignore-'+i,created_at:'2025-01-01T00:00:00Z'}});
  assert.equal((await s.executeWrites(writes)).ok,true);
  assert.equal((await listServiceReviewPage()).items.length,0);
  let offset=0, page, seen=[];
  do{page=await listServiceReviewPage(offset);seen.push(...page.items.map(x=>x.reviewId));offset+=REVIEW_PAGE_SIZE;}while(page.hasMore);
  assert.deepEqual(seen,['old-review'],'old pending review discoverable across 221 newer nonpending records');
  const stableA=await s.queryTablePage('reviews',0,21), stableB=await s.queryTablePage('reviews',21,21);
  assert.equal(new Set([...stableA,...stableB].map(x=>x.id)).size,42,'same-time local IDs have stable order');
  resetCanonicalStore();
  const reopened=await listServiceReviewPage(220);
  assert.deepEqual(reopened.items.map(x=>x.reviewId),['old-review'],'fresh store retains oldest review');
  assert.equal(reopened.hasMore,false);

  const calls=[];
  const fake = {
    async zrangeRev(key,start,end){calls.push([key,start,end]);return ['b','a'];},
    async hgetallMany(keys){return keys.map(k=>({id:k.split(':').pop()}));},
  };
  const upstash = new UpstashCanonicalStore(fake,'fixture');
  assert.deepEqual((await upstash.queryTablePage('reviews',200,21)).map(x=>x.id),['b','a']);
  assert.deepEqual(calls,[['fixture:table:reviews',200,220]]);
  const broken = new UpstashCanonicalStore({...fake,hgetallMany:async()=>[{id:'b'},null]},'fixture');
  await assert.rejects(()=>broken.queryTablePage('reviews',200,21),/Incomplete canonical page/);

  resetCanonicalStore();process.env.OCI_CANONICAL_URL='https://fixture.invalid';process.env.OCI_CANONICAL_API_KEY='test-key';
  let requested='';
  globalThis.fetch=async url=>{requested=String(url);return new Response(JSON.stringify({schema:1,offset:200,limit:21,records:[{id:'older'}]}),{status:200})};
  const remote = getCanonicalStore();
  assert.deepEqual(await remote.queryTablePage('reviews',200,21),[{id:'older'}]);
  assert.match(requested,/query-page\/reviews\?limit=21&offset=200$/);
  globalThis.fetch=async()=>new Response(JSON.stringify([{id:'legacy'}]),{status:200});
  await assert.rejects(()=>remote.queryTablePage('reviews',200,21),/pagination unavailable/);
  console.log('PASS: operator page traverses >221 newer records without silent omission; SQLite stable ties/restart; bounded Redis offsets + corruption detection and versioned remote contract (mocked).');
}finally{
 globalThis.fetch=originalFetch;resetCanonicalStore();
 for(const [k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;
 rmSync(dir,{recursive:true,force:true});
}
