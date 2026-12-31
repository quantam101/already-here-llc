import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readDispatchCampaign } from '../lib/dispatch-campaign-attribution.ts';

const dir=mkdtempSync(join(tmpdir(),'campaign-api-'));
process.env.NODE_ENV='test';
process.env.CANONICAL_STORE_TYPE='sqlite';
process.env.CANONICAL_SQLITE_PATH=join(dir,'converted.db');
for(const name of ['RESEND_API_KEY','DISPATCH_TO_EMAIL','FORMSPREE_ENDPOINT','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','CANONICAL_STORE_URL']) delete process.env[name];
let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('External sends forbidden in isolated tests');};
const { POST }=await import('../app/api/dispatch/route.ts');
const base='ah-organic-pilot-v1-2026-12-24-';
const mk=(key,slot)=>{const form=new FormData();for(const [k,v] of Object.entries({fullName:'Synthetic Test',company:'Example Test Corp',email:'test@example.com',siteCity:'Phoenix',serviceType:'Smart Hands',message:'Isolated test only',idempotencyKey:key}))form.set(k,v);
if(slot)for(const [k,v] of Object.entries({utm_source:'facebook',utm_medium:'organic_social',utm_campaign:'ah-organic-pilot-v1',utm_content:base+slot}))form.set(k,v);return form;};
let n=0;async function submit(form) {const response=await POST(new Request('http://localhost/api/dispatch',{method:'POST',body:form,headers:{'x-ah-local-proof':'true','x-real-ip':'192.0.2.'+(++n)}}));assert.equal(response.status,200,await response.clone().text());return await response.json();}
try{
 const first='ABID'+'A'.repeat(22), direct='B'.repeat(26), duplicate='C'.repeat(26), invalid='D'.repeat(26);
 const form=mk(first,'7-3');const expected=readDispatchCampaign(form);const out=await submit(form);assert.equal(out.delivery,'local_proof_only');assert.equal(out.revenueSpine.lane,'Dispatch','receipt token BID must never reroute smart hands'); assert.equal(out.persistedExternally,false);
 const repeat=await submit(mk(first,'7-3'));assert.equal(repeat.deduplicated,true);assert.equal(repeat.dispatchId,out.dispatchId);
 const conflicting=await POST(new Request('http://localhost/api/dispatch',{method:'POST',body:mk(first,'2-3'),headers:{'x-ah-local-proof':'true','x-real-ip':'192.0.2.99'}}));assert.equal(conflicting.status,409);assert.equal((await conflicting.json()).code,'submission_key_conflict');
 await submit(mk(direct));const dup=mk(duplicate,'7-3');dup.append('utm_content',base+'2-3');await submit(dup);await submit(mk(invalid,'6-3'));
 const db=new DatabaseSync(process.env.CANONICAL_SQLITE_PATH);
 const rows=db.prepare('SELECT table_name,payload FROM canonical_records').all().map(r=>({table:r.table_name,record:JSON.parse(r.payload)}));
 const receipts=rows.filter(r=>r.table==='dispatch_submission').map(r=>r.record);assert.equal(receipts.length,4);const receipt=receipts.find(r=>r.dispatch_id===out.dispatchId);assert.deepEqual(receipt.campaign_attribution,expected);
 for(const other of receipts.filter(r=>r!==receipt))assert.equal(other.campaign_attribution,null);
 const lead=rows.find(r=>r.table==='leads'&&r.record.id===receipt.lead_id).record;assert.deepEqual(JSON.parse(lead.raw_payload_json).campaignAttribution,expected);
 assert.equal(rows.filter(r=>r.table==='dispatches').length,4);assert.equal(externalCalls,0);db.close();
 console.log('PASS: actual POST handler writes original campaign hint into durable SQLite receipt and lead, invalid hints are stripped, duplicate receipt cannot overwrite attribution, no external calls');
}finally{rmSync(dir,{recursive:true,force:true});}
