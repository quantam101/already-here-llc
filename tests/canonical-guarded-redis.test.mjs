// Actual disposable Redis, Unix socket only. No Upstash or production connection.
// REQUIRE_LOCAL_REDIS=1 turns absence into a failed gate instead of a reported skip.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync,rmSync,existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UpstashCanonicalStore } from '../lib/canonical-store.ts';
if(spawnSync('redis-server',['--version']).status!==0||spawnSync('redis-cli',['--version']).status!==0){
 console.log('SKIP: redis-server/redis-cli unavailable; actual Redis guard/claim test not run.');
 if(process.env.REQUIRE_LOCAL_REDIS==='1')process.exitCode=1;
} else {
 const dir=mkdtempSync(join(tmpdir(),'ah-cas-redis-'));
 const sock=join(dir,'test.sock');
 const server=spawn('redis-server',['--port','0','--unixsocket',sock,'--save','','--appendonly','no'],{stdio:'ignore'});
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const command=(...args)=>execFileSync('redis-cli',['-s',sock,'--raw',...args.map(String)],{encoding:'utf8'}).replace(/\r?\n$/,'');
 const parseRecord=key=>{
  const data=command('HGETALL',key);if(!data)return null;
  const values=data.split('\n');const result={};
  for(let i=0;i<values.length;i+=2){try{result[values[i]]=JSON.parse(values[i+1]);}catch{result[values[i]]=values[i+1];}}
  return result;
 };
 const client=()=>({
   hgetall:async key=>parseRecord(key),hgetallMany:async keys=>keys.map(parseRecord),
   zrangeRev:async (k,start,stop)=>command('ZREVRANGE',k,start,stop).split('\n').filter(Boolean),
   write:async entry=>{throw Error('Test must perform mutations via atomic guard or explicit competing Redis writer');},
   eval:async (script,keys,args)=>{const r=command('EVAL',script,keys.length,...keys,...args);return /^-?\d+$/.test(r)?Number(r):r;}
 });
 try{
  for(let i=0;i<100&&!existsSync(sock);i++)await wait(20);
  assert.equal(command('PING'),'PONG');
  let store=new UpstashCanonicalStore(client(),'test-cas');
  const other=new UpstashCanonicalStore(client(),'test-cas');
  const t='generic_intake_submission',id='restart-1',fingerprint='fixed-fingerprint';
  const submitted='2026-12-30T15:01:01.001Z',later='2026-12-31T15:01:01.001Z';
  assert.equal(await store.claimEvent(t,id,{promotion_fingerprint:fingerprint,submitted_at:submitted,source:'fixture'},{leaseMs:300000}),'claimed');
  assert.equal((await other.getRecord(t,id)).submitted_at,submitted);
  command('HSET','test-cas:record:'+t+':'+id,'claimed_at_ms','0');
  store=new UpstashCanonicalStore(client(),'test-cas');
  assert.equal(await store.claimEvent(t,id,{promotion_fingerprint:fingerprint,submitted_at:later,source:'fixture'},{leaseMs:300000}),'claimed');
  assert.equal((await store.getRecord(t,id)).submitted_at,submitted);
  assert.equal((await store.getRecord(t,id)).attempts,2);
  assert.equal(await other.claimEvent(t,id,{promotion_fingerprint:'different',submitted_at:later},{leaseMs:300000}),'in_progress');
  command('HDEL','test-cas:record:'+t+':'+id,'submitted_at');
  command('HSET','test-cas:record:'+t+':'+id,'claimed_at_ms','0');
  assert.equal(await other.claimEvent(t,id,{promotion_fingerprint:fingerprint,submitted_at:later},{leaseMs:300000}),'in_progress');
  assert.equal(Object.hasOwn(await store.getRecord(t,id),'submitted_at'),false);
  const insert=[{table:'jobs',id:'job-qa',action:'insert',record:{status:'booking_pending_confirmation',booking_id:'book-1'}},{table:'dispatches',id:'dispatch-qa',action:'insert',record:{dispatch_status:'queued_for_review'}}];
  assert.equal(await store.guardedWrites(insert.map(w=>({table:w.table,id:w.id,exists:false})),insert),true);
  const snapshot=await store.getRecord('dispatches','dispatch-qa');
  const conditions=[{table:'jobs',id:'job-qa',exists:true,fields:{status:'booking_pending_confirmation'}},{table:'dispatches',id:'dispatch-qa',exists:true,fields:{dispatch_status:snapshot.dispatch_status},absentFields:['booking_id']}];
  const advanced=[{table:'dispatches',id:'dispatch-qa',action:'upsert',record:{dispatch_status:'dispatched'}}];
  assert.equal(await other.guardedWrites([conditions[1]],advanced),true);
  const promotions=[{table:'jobs',id:'job-qa',action:'upsert',record:{status:'booked'}},{table:'dispatches',id:'dispatch-qa',action:'upsert',record:{dispatch_status:'booked',booking_id:'book-1'}}];
  assert.equal(await store.guardedWrites(conditions,promotions),false);
  assert.equal((await store.getRecord('jobs','job-qa')).status,'booking_pending_confirmation');
  assert.equal((await store.getRecord('dispatches','dispatch-qa')).dispatch_status,'dispatched');
  assert.equal((await store.queryTable('jobs',10)).length,1);
  assert.equal((await store.queryTable('dispatches',10)).length,1);
  // Wrong index type is detected before any row changes (Redis script errors do not roll back earlier commands).
  command('SET','test-cas:table:dispatches','invalid-index-type');
  await assert.rejects(store.guardedWrites([conditions[0],{...conditions[1],fields:{dispatch_status:'dispatched'}}],promotions),/Guarded Redis canonical write unavailable/);
  assert.equal((await store.getRecord('jobs','job-qa')).status,'booking_pending_confirmation');
  assert.equal((await store.getRecord('dispatches','dispatch-qa')).dispatch_status,'dispatched');
  console.log('PASS: actual local Redis EVAL, immutable timestamp across lease/restart, stale two-client atomic batch blocked, wrong-type indexes rejected before mutation. No production or Upstash network.');
 }finally{server.kill();rmSync(dir,{recursive:true,force:true});}
}
