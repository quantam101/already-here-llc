import {createHash} from 'node:crypto';
import {NextResponse} from 'next/server';
import {getCanonicalStore,isCanonicalStoreInstanceDurable} from '@/lib/canonical-store';
import {hasIsolatedPreviewStore,isPreviewIsolation} from '@/lib/preview-isolation';
import {approvalSameOriginJson} from '@/lib/internal-auth';
import {parseAnalyticsInput} from '@/lib/first-party-analytics';
import {getRedis} from '@/lib/redis';
export const runtime='nodejs';
const head={'Cache-Control':'private, no-store'};
const MAX_BYTES=2048;
function json(body:Record<string,unknown>,status=200){return NextResponse.json(body,{status,headers:head});}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
// Local fixture limiter; hosted mode fails closed without shared Redis.
// Keep anonymous identifiers only, expire counters and protect existing free quota.
const seen=new Map<string,{n:number;until:number}>();
function localLimited(session:string){const now=Date.now();if(seen.size>2000){for(const [k,v] of seen)if(v.until<=now)seen.delete(k);if(seen.size>2000)return true;}const x=seen.get(session);if(!x||x.until<=now){seen.set(session,{n:1,until:now+60000});return false;}return ++x.n>30;}
let trippedDay:number|null=null;
async function limited(session:string,preview:boolean){
 const currentDay=Math.floor(Date.now()/86400000);
 if(trippedDay===currentDay)return true;
 const redis=getRedis();
 if(!redis){if(process.env.NODE_ENV==='production'||process.env.VERCEL)throw new Error('Shared limiter unavailable');return localLimited(session);}
 const prefix=(process.env.CANONICAL_REDIS_PREFIX?.trim()||'canonical')+':analytics-rate:';
 const minute=Math.floor(Date.now()/60000),day=Math.floor(Date.now()/86400000);
 const sessionKey=prefix+minute+':'+hash(session).slice(0,24),dailyKey=prefix+'day:'+day;
 const [sessionCount,,dayCount]=await redis.multi().incr(sessionKey).expire(sessionKey,120).incr(dailyKey).expire(dailyKey,172800).exec<[number,number,number,number]>();
 if(dayCount>(preview?200:500)){trippedDay=day;return true;}
 return sessionCount>30;
}
export async function POST(req:Request){
 const preview=isPreviewIsolation();
 const fixture=process.env.NODE_ENV==='test'&&!process.env.VERCEL;
 // Never enable anonymous production writes simply by deploying this candidate.
 // Explicit production flag remains unset until provider quota and retention review.
 if(!preview&&!fixture&&process.env.AH_FIRST_PARTY_ANALYTICS_ENABLED!=='1')return json({ok:false,error:'production_analytics_disabled'},403);
 if(!approvalSameOriginJson(req))return json({ok:false,error:'same_origin_required'},403);
 if(Number(req.headers.get('content-length')??0)>MAX_BYTES)return json({ok:false,error:'payload_too_large'},413);
 let raw:string;
 try{const reader=req.body?.getReader();if(!reader)return json({ok:false,error:'invalid_payload'},400);
  const decoder=new TextDecoder();let bytes=0;raw='';
  for(;;){const item=await reader.read();if(item.done)break;bytes+=item.value.length;if(bytes>MAX_BYTES){await reader.cancel();return json({ok:false,error:'payload_too_large'},413);}raw+=decoder.decode(item.value,{stream:true});}raw+=decoder.decode();
 }catch{return json({ok:false,error:'invalid_payload'},400);}
 let input;try{input=parseAnalyticsInput(JSON.parse(raw));}catch{return json({ok:false,error:'invalid_payload'},400);}
 if(!input)return json({ok:false,error:'invalid_payload'},400);
 if(Date.parse(input.observed_at)<Date.now()-7*86400000||Date.parse(input.observed_at)>Date.now()+5*60000)return json({ok:false,error:'event_timestamp_outside_window'},400);
 if(preview&&!hasIsolatedPreviewStore())return json({ok:false,error:'isolated_store_unavailable'},503);
 try{if(await limited(input.session_id,preview))return json({ok:false,error:'rate_limited'},429);}catch{return json({ok:false,error:'analytics_limiter_unavailable'},503);}
 const mode=preview||(process.env.NODE_ENV==='test'&&!process.env.VERCEL)?'test':'live';
 const id='analytics_'+input.event_id.toLowerCase();
 const fp=hash({input,mode});
 try{
  const store=getCanonicalStore();if(!isCanonicalStoreInstanceDurable(store))return json({ok:false,error:'durable_store_unavailable'},503);
  const prior=await store.getRecord('analytics_events',id);
  if(prior){
   if(prior.promotion_fingerprint!==fp)return json({ok:false,error:'event_conflict'},409);
   if(prior.status==='done')return json({ok:true,event_id:input.event_id,duplicate:true});
  }
  const claim=await store.claimEvent('analytics_events',id,{source:'first_party_client_telemetry_unverified',promotion_fingerprint:fp},{leaseMs:60000});
  if(claim==='done'){const row=await store.getRecord('analytics_events',id);return row?.promotion_fingerprint===fp?json({ok:true,event_id:input.event_id,duplicate:true}):json({ok:false,error:'event_conflict'},409);}
  if(claim!=='claimed')return json({ok:false,error:'event_in_progress'},503);
  const record={...input,id,source:'first_party_client_telemetry_unverified',status:'done',promotion_fingerprint:fp,mode,received_at:new Date().toISOString()};
  const result=await store.executeWrites([{table:'analytics_events',id,action:'upsert',record}]);
  const saved=await store.getRecord('analytics_events',id);
  if(!result.ok||saved?.status!=='done'||saved.promotion_fingerprint!==fp)return json({ok:false,error:'unconfirmed_event'},503);
  return json({ok:true,event_id:input.event_id,duplicate:false});
 }catch{return json({ok:false,error:'analytics_unavailable'},503);}
}
