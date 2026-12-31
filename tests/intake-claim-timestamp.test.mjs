import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
const dir=mkdtempSync(join(tmpdir(),'intake-first-submitted-'));
process.env.NODE_ENV='test';process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(dir,'fixture.db');
for(const k of ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','VERCEL','VERCEL_ENV','AH_PREVIEW_ISOLATION'])delete process.env[k];
globalThis.fetch=async()=>{throw Error('External calls prohibited');};
const {POST}=await import('../app/api/revenue-command-spine/intake/route.ts');
const {getCanonicalStore,resetCanonicalStore}=await import('../lib/canonical-store.ts');
const first='QA-first-time-123456', legacy='QA-legacy-time-123456';
const claimId=key=>'generic-intake-'+createHash('sha256').update(key).digest('hex');
const input={fullName:'QA Timestamp',company:'Fixture',email:'qa@example.invalid',title:'Test intake timestamp',body:'Synthetic fixture scope',serviceType:'Onsite smart hands / break-fix'};
const invoke=key=>POST(new Request('http://localhost/api/revenue-command-spine/intake',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify(input)}));
try{
 const s=getCanonicalStore(),original=s.executeWrites.bind(s);let injected=false;
 s.executeWrites=async writes=>{
   if(!injected&&writes.some(w=>w.table==='opportunities')){
     injected=true;
     // Simulate a partial graph write before process interruption.
     await original(writes.filter(w=>w.table==='organizations'||w.table==='contacts'));
     return {ok:false,insertedIds:[],failed:[{table:'opportunities',id:'fixture',error:'interrupted'}]};
   }
   return original(writes);
 };
 assert.equal((await invoke(first)).status,503);
 assert.equal(injected,true);
 const originalClaim=await s.getRecord('generic_intake_submission',claimId(first));
 const originalTime=originalClaim.submitted_at;
 assert.equal(typeof originalTime,'string');
 resetCanonicalStore();
 const reopened=getCanonicalStore();
 // Make the existing claim expire without changing its original submission time.
 await reopened.executeWrites([{table:'generic_intake_submission',id:claimId(first),action:'upsert',record:{claimed_at_ms:Date.now()-301000}}]);
 const recovered=await invoke(first);assert.equal(recovered.status,200,await recovered.clone().text());
 const output=await recovered.json();
 const done=await reopened.getRecord('generic_intake_submission',claimId(first));
 assert.equal(done.status,'done');assert.equal(done.submitted_at,originalTime);
 const [lead,opp,analytics]=await Promise.all(['leads','opportunities','analytics_events'].map(t=>reopened.queryTable(t,100)));
 assert.equal(lead.length,1);assert.equal(opp.length,1);assert.equal(analytics.length,1);
 assert.equal(lead[0].created_at,originalTime);assert.equal(opp[0].created_at,originalTime);assert.equal(analytics[0].created_at,originalTime);
 const replay=await invoke(first);assert.equal(replay.status,200);assert.equal((await replay.json()).deduplicated,true);
 assert.equal((await reopened.queryTable('analytics_events',100)).length,1);
 // A legacy processing claim missing its original timestamp cannot be
 // repaired by guessing a fresh time, even after its lease expires.
 const write=reopened.executeWrites.bind(reopened);
 reopened.executeWrites=async writes=>writes.some(w=>w.table==='opportunities')?{ok:false,insertedIds:[],failed:[]}:write(writes);
 assert.equal((await invoke(legacy)).status,503);reopened.executeWrites=write;
 const db=new DatabaseSync(join(dir,'fixture.db'));
 const old=db.prepare('SELECT payload FROM canonical_records WHERE id=?').get(claimId(legacy));
 const record=JSON.parse(old.payload);delete record.submitted_at;record.claimed_at_ms=Date.now()-301000;
 db.prepare('UPDATE canonical_records SET payload=? WHERE id=?').run(JSON.stringify(record),claimId(legacy));db.close();
 const held=await invoke(legacy);assert.equal(held.status,409,await held.clone().text());
 assert.equal((await reopened.queryTable('analytics_events',100)).length,1);
 assert.equal(output.intakeId,done.intake_id);
 console.log('PASS: actual generic-intake handler, partial write, restart, expired lease, immutable timestamp across graph/analytics, same-key replay, legacy missing-timestamp hold; no external calls');
}finally{resetCanonicalStore();rmSync(dir,{recursive:true,force:true});}
