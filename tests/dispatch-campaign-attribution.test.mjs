import assert from 'node:assert/strict';
import { readDispatchCampaign, writeDispatchCampaign, sameDayDispatchHref, templateCampaignMetadata } from '../lib/dispatch-campaign-attribution.ts';
import { queueDispatchSubmission, replayDispatchQueue, getDispatchQueueDepth } from '../lib/dispatch-offline-queue.ts';

const ids = ['2-3', '7-3'];
const qs = slot => new URLSearchParams({utm_source:'facebook',utm_medium:'organic_social',utm_campaign:'ah-organic-pilot-v1',utm_content:'ah-organic-pilot-v1-2026-12-24-'+slot});
for (const id of ids) {
  const hint = readDispatchCampaign(qs(id));
  assert.equal(hint.utm_content, 'ah-organic-pilot-v1-2026-12-24-'+id);
  assert.equal(hint.evidence, 'unverified_client_campaign_hint');
  const next = new URL(sameDayDispatchHref(qs(id)), 'https://example.test');
  assert.equal(next.searchParams.get('intent'),'same-day');
  assert.equal(next.hash,'#request-form');
  assert.deepEqual(readDispatchCampaign(next.searchParams),hint);
  assert.deepEqual(readDispatchCampaign(Object.fromEntries(qs(id))),hint);
}
assert.equal(readDispatchCampaign(new URLSearchParams()),undefined);
assert.equal(readDispatchCampaign(qs('6-3')),undefined,'held offer not approved');
assert.equal(readDispatchCampaign(qs('1-1')),undefined,'humor post has no approved CTA');
for (const slot of ['1-3','5-3']) {
  assert.equal(readDispatchCampaign(qs(slot)),undefined);
  assert.deepEqual(templateCampaignMetadata(qs(slot)),Object.fromEntries(qs(slot)));
}
for(const slot of ['2-3','3-3','4-3','6-3','7-3']) assert.deepEqual(templateCampaignMetadata(qs(slot)),{});
for (const [field,value] of [
  ['utm_source','instagram'],['utm_medium','paid'],['utm_campaign','new'],['utm_content','<script>'],
  ['utm_content','private@example.com'],['utm_content','a'.repeat(100000)]]) {
  const invalid=qs('7-3');invalid.set(field,value); assert.equal(readDispatchCampaign(invalid),undefined);
  assert.equal(sameDayDispatchHref(invalid),'/dispatch?intent=same-day#request-form');
}
for (const field of qs('7-3').keys()) {
  const duplicate=qs('7-3');duplicate.append(field,duplicate.get(field));assert.equal(readDispatchCampaign(duplicate),undefined);
  const missing=qs('7-3');missing.delete(field);assert.equal(readDispatchCampaign(missing),undefined);
}
const corrupt = new FormData(); corrupt.append('utm_content',new Blob(['bad']),'private.txt');corrupt.append('ticketNumber','WO-1');
writeDispatchCampaign(corrupt,readDispatchCampaign(corrupt));assert.equal(corrupt.has('utm_content'),false);assert.equal(corrupt.get('ticketNumber'),'WO-1');
const store = new Map();
globalThis.window={navigator:{locks:{request:async (_name,cb)=>cb()}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}};
let sends=0;
globalThis.fetch=async (_url,opts)=>{
  sends++;
  assert.deepEqual(readDispatchCampaign(opts.body),readDispatchCampaign(qs('7-3')));
  const key=opts.body.get('idempotencyKey');
  if(sends===1) throw new Error('offline');
  return new Response(JSON.stringify({ok:true,dispatchId:'AH-'+key,delivery:'canonical_review_only'}),{status:200,headers:{'content-type':'application/json'}});
};
const form=new FormData();form.set('company','Synthetic buyer');writeDispatchCampaign(form,readDispatchCampaign(qs('7-3')));
const queued=await queueDispatchSubmission(form);assert.equal(queued.status,'saved');assert.equal(queued.record.fields.utm_content,qs('7-3').get('utm_content'));
const key=queued.record.fields.idempotencyKey;form.set('idempotencyKey',key);assert.equal((await queueDispatchSubmission(form)).status,'saved');assert.equal(getDispatchQueueDepth(),1);
await replayDispatchQueue();assert.equal(getDispatchQueueDepth(),1);
const queueKey='already_here_dispatch_offline_queue_v1';const records=JSON.parse(store.get(queueKey));records[0].nextAttemptAt=null;store.set(queueKey,JSON.stringify(records));
await replayDispatchQueue();assert.equal(getDispatchQueueDepth(),0);assert.equal(sends,2);
console.log('PASS: strict campaign hints, no unapproved/duplicate/personal inputs, same-day, real offline queue and retry deduplication');
