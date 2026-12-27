// Optional integration proof with local Redis-compatible Valkey/Redis binaries.
// Never connects to a production provider; server listens on authenticated loopback only.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableEnterpriseStore } from '../lib/durable-enterprise-store.ts';

const run = promisify(execFile);
const serverBin = process.env.LOCAL_REDIS_SERVER;
const cliBin = process.env.LOCAL_REDIS_CLI;
assert.ok(serverBin && cliBin, 'Set paths to isolated Redis-compatible server and CLI');
const directory = await mkdtemp(join(tmpdir(),'approval-real-redis-'));
const probe=createServer();
await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
const port=String(probe.address().port);await new Promise(resolve=>probe.close(resolve));
const password=randomBytes(32).toString('hex');
let server;
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function command(...args) {
  const {stdout} = await run(cliBin,['-h','127.0.0.1','-p',port,'-3','--json',...args],{timeout:10000,env:{...process.env,VALKEYCLI_AUTH:password,REDISCLI_AUTH:password}});
  return JSON.parse(stdout);
}
async function start() {
  server=spawn(serverBin,['--bind','127.0.0.1','--port',port,'--requirepass',password,'--dir',directory,
    '--appendonly','yes','--appendfsync','always','--save','','--protected-mode','yes','--logfile',join(directory,'server.log')],
    {stdio:'ignore'});
  for(let i=0;i<100;i++){
    if(server.exitCode!==null)throw new Error('Local server failed to start: '+(await readFile(join(directory,'server.log'),'utf8').catch(()=>'' )).slice(-500));
    try{if(await command('PING')==='PONG')return;}catch{}
    await pause(50);
  }
  throw new Error('Local server not ready');
}
async function stop(signal='SIGTERM'){
  if(!server || server.exitCode!==null || server.signalCode!==null)return;
  const exited = new Promise(resolve=>server.once('exit',resolve));
  server.kill(signal);await exited;
}
const adapter = {
  async eval(script,keys,args){return command('EVAL',script,String(keys.length),...keys,...args.map(String));},
  async hgetall(key){const rows=await command('HGETALL',key);return Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,JSON.parse(v)]));},
  async hsetnx(key,field,value){return command('HSETNX',key,field,value);}
};
const item=i=>({itemId:`probe-${i}`,process:'global_enterprise',source:'isolated',title:`Title ${i}`,body:'Synthetic proof only',lane:'review',priority:'P1',estimatedValue:0,status:'new'});
try{
  await start();
  const a=new DurableEnterpriseStore(adapter,'local-proof'),b=new DurableEnterpriseStore(adapter,'local-proof');
  await Promise.all(Array.from({length:20},(_,i)=>a.saveQueueItem(item(i))));
  assert.equal((await b.getQueue()).length,20);
  const decisions=await Promise.allSettled([a.updateQueueItem('probe-1',{status:'approved'}),b.updateQueueItem('probe-1',{status:'blocked'})]);
  assert.equal(decisions.filter(x=>x.status==='fulfilled').length,1);
  const status=(await b.getQueue()).find(r=>r.itemId==='probe-1').status;
  await a.saveQueueItem(item(1)); // stale intake retries cannot revert a decision
  await assert.rejects(()=>a.saveQueueItem({...item(1),body:'different'}),/ID conflict/);
  await assert.rejects(()=>b.updateQueueItem('probe-1',{status:status==='approved'?'blocked':'approved'}),/already decided/);
  await a.updateQueueItem('probe-1',{status}); // exact repeat makes no new event
  assert.equal((await b.getRecentEvents()).length,1);
  await stop('SIGKILL');
  await assert.rejects(()=>a.getQueue());
  await start();
  const restored=new DurableEnterpriseStore(adapter,'local-proof');
  const queue=await restored.getQueue();
  assert.equal(queue.length,20);
  assert.equal(new Set(queue.map(r=>r.itemId)).size,20);
  assert.equal(queue.find(r=>r.itemId==='probe-1').status,status);
  assert.equal((await restored.getRecentEvents()).length,1);
  assert.equal((await restored.getStats()).queueCount,20);
  console.log('PASS actual isolated Redis-compatible server: 20 retained after SIGKILL/AOF restart; concurrent conflicting approvals one winner, atomic audit, stale/duplicate blocked, outage visible; zero external requests.');
}finally{await stop();await rm(directory,{recursive:true,force:true});}
