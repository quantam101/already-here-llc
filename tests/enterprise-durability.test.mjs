import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnterpriseStore, resetEnterpriseStore } from '../lib/enterprise-store.ts';
import { DurableEnterpriseStore } from '../lib/durable-enterprise-store.ts';
import { buildEnterpriseItem } from '../lib/global-enterprise-orchestrator.ts';
const phase = process.argv[2];
const item = i => ({itemId:`test-${i}`,process:'global_enterprise',source:'fixture',title:`Title ${i}`,body:`Body ${i}`,lane:'review',priority:'P1',estimatedValue:0,status:'new'});
if (phase) {
  const s = getEnterpriseStore();
  if (phase === 'write') for (let i=0;i<20;i++) await s.saveQueueItem(item(i));
  else if (phase === 'approve' || phase === 'block') {
    try { let row = await s.updateQueueItem('test-0',{status:phase==='approve'?'approved':'blocked'}); console.log(row.status); }
    catch (error) { assert.match(error.message,/already decided/); console.log('conflict'); }
  } else if (phase === 'stale') {
    const old = (await s.getQueue()).find(x=>x.itemId==='test-0');
    await s.saveQueueItem(item(0)); // replay must not rewrite terminal decision.
    assert.equal((await s.getQueue()).find(x=>x.itemId==='test-0').status, old.status);
    await assert.rejects(async()=>s.updateQueueItem('test-0',{status:old.status==='approved'?'blocked':'approved'}), /already decided/);
    await assert.rejects(async()=>s.saveQueueItem({...item(0),body:'tampered'}), /ID conflict/);
    await s.updateQueueItem('test-0',{status:old.status});
  } else if (phase === 'read') {
    const q=await s.getQueue();
    assert.equal(q.length,20);assert.ok(['approved','blocked'].includes(q.find(x=>x.itemId==='test-0').status));
    assert.equal(q.filter(x=>x.status==='new').length,19);assert.equal(new Set(q.map(x=>x.itemId)).size,20);
    assert.equal((await s.getRecentEvents()).filter(x=>x.operation==='approval_decision').length,1);
  }
  resetEnterpriseStore(); process.exit(0);
}
const dir=mkdtempSync(join(tmpdir(),'enterprise-proof-'));
try {
  const env={...process.env,ENTERPRISE_STORE_TYPE:'sqlite',ENTERPRISE_SQLITE_PATH:join(dir,'approvals.db'),VERCEL:'',NODE_ENV:'test',UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:'',OCI_CANONICAL_URL:'',OCI_CANONICAL_API_KEY:''};
  const args=[...process.execArgv,new URL(import.meta.url).pathname];
  const run=p=>{const r=spawnSync(process.execPath,[...args,p],{env,encoding:'utf8'});assert.equal(r.status,0,r.stdout+r.stderr)};
  const concurrent = p => new Promise((resolve,reject)=>{const c=spawn(process.execPath,[...args,p],{env,stdio:['ignore','pipe','pipe']});let out='',err='';c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);c.on('error',reject);c.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err)));});
  run('write');
  const outcomes=await Promise.all([concurrent('approve'),concurrent('block')]);
  assert.equal(outcomes.filter(x=>x==='conflict').length,1);
  run('stale');run('read');
  assert.notEqual(buildEnterpriseItem({title:'same long title that exceeds forty-eight characters in legacy slug one',body:'A'}).itemId,buildEnterpriseItem({title:'same long title that exceeds forty-eight characters in legacy slug two',body:'B'}).itemId);
  process.env.VERCEL='1';process.env.VERCEL_ENV='production';process.env.ENTERPRISE_STORE_TYPE='memory';
  delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;
  assert.throws(()=>getEnterpriseStore(),/Durable enterprise store unavailable/i);
  process.env.AHFOS_INTERNAL_API_KEY='synthetic-key';
  const {GET:health}=await import('../app/api/enterprise/orchestrator/route.ts');
  const healthResult = await health(new Request('http://localhost/api/enterprise/orchestrator?operation=healthcheck_backend'));
  assert.equal(healthResult.status,200);
  assert.equal((await healthResult.json()).scope,'liveness');
  const unauthReady = await health(new Request('http://localhost/api/enterprise/orchestrator?operation=healthcheck_backend&readiness=1'));
  assert.equal(unauthReady.status,401);
  const authReady = await health(new Request('http://localhost/api/enterprise/orchestrator?operation=healthcheck_backend&readiness=1',{headers:{'x-internal-api-key':'synthetic-key'}}));
  assert.equal(authReady.status,503);assert.equal((await authReady.json()).status,'unavailable');
  const {GET:approvals}=await import('../app/api/enterprise/approvals/route.ts');
  const empty = await approvals(new Request('http://localhost/api/enterprise/approvals',{headers:{'x-internal-api-key':'synthetic-key'}}));
  assert.equal(empty.status,503);assert.equal((await empty.json()).ok,false);

  // Test the Redis adapter contract with a synthetic hash and atomic eval
  // emulator; not a claim of a connected production Redis test.
  const rows=new Map();let scripts=0;
  const fake={
    async eval(script,keys,args) {
      scripts++; assert.equal(keys.length,1);
      assert.equal(keys[0],'fixture:enterprise:v1:records');
      const old=rows.get(args[0]);
      if (script.includes("return -1")) {
        if (!old) {rows.set(args[0],args[1]);return 1}
        const a=JSON.parse(old),b=JSON.parse(args[1]);return Object.keys(b).some(k=>k!=='status'&&a[k]!==b[k])?-1:0;
      }
      assert.match(script,/HSET',KEYS\[1\],ARGV\[1\],row,ARGV\[3\],ARGV\[4\]/);
      if (!old) return false;
      const row=JSON.parse(old),status=args[1];
      if(row.status===status)return old;
      if(!['new','ranked'].includes(row.status))return 'conflict';
      row.status=status;
      rows.set(args[0],JSON.stringify(row));rows.set(args[2],args[3]);return JSON.stringify(row);
    },
    async hgetall() {return Object.fromEntries([...rows].map(([k,v])=>[k,JSON.parse(v)]));},
    async hsetnx(key,field,value){assert.equal(key,'fixture:enterprise:v1:records');if(rows.has(field))return 0;rows.set(field,value);return 1;}
  };
  const clientA=new DurableEnterpriseStore(fake,'fixture'),clientB=new DurableEnterpriseStore(fake,'fixture');
  await Promise.all(Array.from({length:20},(_,i)=>clientA.saveQueueItem(item(i))));
  assert.equal((await clientB.getQueue()).length,20);
  const decisions=await Promise.allSettled([clientA.updateQueueItem('test-1',{status:'approved'}),clientB.updateQueueItem('test-1',{status:'blocked'})]);
  assert.equal(decisions.filter(x=>x.status==='fulfilled').length,1);
  await clientA.saveQueueItem(item(1));
  await assert.rejects(()=>clientB.saveQueueItem({...item(1),body:'changed'}),/ID conflict/);
  assert.equal((await clientB.getQueue()).length,20);
  assert.equal((await clientB.getRecentEvents()).length,1);
  assert.ok(scripts>=23);
  // HLEN readiness probe is bounded, no approval or audit payload access.
  let probeCount = 0;
  const bounded = new DurableEnterpriseStore({...fake,
    async eval(script,keys,args) { assert.equal(script,"return redis.call('HLEN', KEYS[1])"); assert.equal(keys.length,1); assert.equal(args.length,0); probeCount++; return 20; },
    async hgetall(){ throw Error('unbounded read is forbidden'); }
  },'fixture');
  await bounded.checkReadiness();assert.equal(probeCount,1);
  const readinessOutage = new DurableEnterpriseStore({...fake,eval:async()=>{throw Error('synthetic readiness outage')}},'fixture');
  await assert.rejects(()=>readinessOutage.checkReadiness(),/synthetic readiness outage/);
  // Exercise actual GET but intercept store method to prove public liveness never calls DB.
  process.env.ENTERPRISE_STORE_TYPE='upstash';
  process.env.UPSTASH_REDIS_REST_URL='https://fixture.invalid';
  process.env.UPSTASH_REDIS_REST_TOKEN='synthetic-test-token';
  resetEnterpriseStore();
  const priorFetch=globalThis.fetch;
  const priorReady=DurableEnterpriseStore.prototype.checkReadiness;
  const priorStats=DurableEnterpriseStore.prototype.getStats;
  let readyCalls=0, statsCalls=0, outboundCalls=0;
  globalThis.fetch=async()=>{outboundCalls++;throw Error('unexpected provider call')};
  DurableEnterpriseStore.prototype.getStats=async()=>{statsCalls++;throw Error('unbounded stats forbidden')};
  DurableEnterpriseStore.prototype.checkReadiness=async()=>{readyCalls++};
  try {
    const request = (query,key) => new Request('http://localhost/api/enterprise/orchestrator?operation=healthcheck_backend'+query,
      {headers:key?{'x-internal-api-key':key}:{}});
    assert.equal((await health(request(''))).status,200);
    assert.equal((await health(request('&readiness=1'))).status,401);
    assert.equal((await health(request('&readiness=1','bad'))).status,401);
    assert.equal(readyCalls,0); assert.equal(statsCalls,0); assert.equal(outboundCalls,0);
    const ready=await health(request('&readiness=1','synthetic-key'));
    assert.equal(ready.status,200);assert.equal((await ready.json()).scope,'durable_readiness');assert.equal(readyCalls,1);
    DurableEnterpriseStore.prototype.checkReadiness=async()=>{readyCalls++;throw Error('synthetic provider outage')};
    assert.equal((await health(request('&readiness=1','synthetic-key'))).status,503);
    assert.equal(statsCalls,0);assert.equal(outboundCalls,0);
  } finally {
    DurableEnterpriseStore.prototype.checkReadiness=priorReady;
    DurableEnterpriseStore.prototype.getStats=priorStats;
    globalThis.fetch=priorFetch;
    resetEnterpriseStore();
  }
  const unavailable = new DurableEnterpriseStore({...fake, hgetall:async()=>{throw new Error('synthetic outage')}},'fixture');
  await assert.rejects(()=>unavailable.getQueue(),/synthetic outage/);
  console.log('PASS: 20 real SQLite approvals across concurrent processes and restart; one atomic decision; stale/tampered/repeated writes fenced; Vercel/API unavailable fails closed. Redis contract emulator 20 records, one winner; actual Upstash not tested.');
}finally{resetEnterpriseStore();rmSync(dir,{recursive:true,force:true});}
