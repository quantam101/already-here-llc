import { createHmac,createHash,timingSafeEqual,randomBytes } from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const mac=(secret,domain,raw)=>createHmac('sha256',secret).update(domain+'\n'+raw).digest('hex');
const equal=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const token=(v,p)=>typeof v==='string'&&new RegExp('^'+p+'_[a-f0-9]{16}$').test(v);
const label=(v,n=120)=>typeof v==='string'?v.trim().slice(0,n):'';
const pick=(x,choices)=>choices.includes(x)?x:'unknown';
const TECH=['received','screening','qualified','approved','do_not_dispatch'];
const JOB=['queued_for_review','matched','assigned','in_progress','closed'];
const ASSIGN=['assigned','accepted','declined','checked_in','completed'];
const WORKER=['1099_contractor','employee','either','partner_company'];
const SCAN_CAP=1000, PAGE_CAP=40;
export function encodeLookup(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==['id','instanceId','limit','nonce','offset','query','scope'].sort().join(','))throw Error('Invalid lookup fields');
 if(typeof v.instanceId!=='string'||!(/^[a-z0-9-]{4,64}$/.test(v.instanceId))||typeof v.nonce!=='string'||!(/^[a-f0-9]{32}$/.test(v.nonce)))throw Error('Invalid instance or nonce');
 if(!['jobs','roster','job'].includes(v.scope)||typeof v.query!=='string'||v.query!==v.query.trim()||v.query.length>80||!Number.isInteger(v.limit)||v.limit<1||v.limit>PAGE_CAP||!Number.isInteger(v.offset)||v.offset<0||v.offset>=SCAN_CAP)throw Error('Invalid lookup scope, query or page');
 if(v.scope==='job'){if(!token(v.id,'job')||v.offset!==0||v.limit!==1||v.query!=='')throw Error('Job detail requires exact ID');}
 else if(v.id!==null)throw Error('List lookup does not accept an ID');
 return JSON.stringify({instanceId:v.instanceId,scope:v.scope,id:v.id,query:v.query,offset:v.offset,limit:v.limit,nonce:v.nonce});
}
export function makeLookup({instanceId,scope,id=null,query='',offset=0,limit=25}){return {instanceId,scope,id,query,offset,limit:scope==='job'?1:limit,nonce:randomBytes(16).toString('hex')};}
export function signLookup(secret,ts,raw){return mac(secret,'communications-lookup-request-v1',ts+'\n'+raw)}
export function signLookupReply(secret,raw){return mac(secret,'communications-lookup-receipt-v1',raw)}
function cleanJob(j){
 const requestedDate=typeof j.requested_date==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(j.requested_date)&&Number.isFinite(Date.parse(j.requested_date))&&new Date(j.requested_date).toISOString().slice(0,10)===j.requested_date?j.requested_date:null;
 const requestedTime=typeof j.requested_time==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(j.requested_time)?j.requested_time:null;
 return {id:j.id,status:pick(j.status,JOB),serviceType:label(j.service_type,100),city:label(j.site_city,80),state:label(j.site_state,20),requestedDate,requestedTime,assignmentId:token(j.assignment_id,'assignment')?j.assignment_id:null,technicianId:token(j.assigned_technician_id,'tech')?j.assigned_technician_id:null};
}
function cleanTech(t){
 return {id:t.id,name:label(t.full_name),status:pick(t.status,TECH),workerPath:pick(t.worker_path,WORKER),city:label(t.city,80),state:label(t.state,20),partnerId:t.worker_path==='partner_company'&&token(t.organization_id,'org')?t.organization_id:null,dispatchClearance:'not_verified'};
}
async function partner(store,tech){
 if(!tech.partnerId)return {...tech,partnerName:null,partnerMapping:'not_applicable_or_missing'};
 const org=await store.getRecord('organizations',tech.partnerId);
 return {...tech,partnerName:org?.id===tech.partnerId&&org.organization_type==='partner_company'?label(org.name):null,partnerMapping:org?.id===tech.partnerId&&org.organization_type==='partner_company'?'reference_verified':'not_verified'};
}
async function getDetail(store,id){
 const j=await store.getRecord('jobs',id);
 if(!j||j.id!==id)return null;
 const job=cleanJob(j);let assignment=null,technician=null;
 if(job.assignmentId&&job.technicianId){
  const [a,t]=await Promise.all([store.getRecord('assignments',job.assignmentId),store.getRecord('technicians',job.technicianId)]);
  if(a?.id===job.assignmentId&&a.work_order_id===job.id&&a.technician_id===job.technicianId&&t?.id===job.technicianId){
   assignment={id:a.id,status:pick(a.status,ASSIGN),technicianId:t.id};
   technician=await partner(store,cleanTech(t));
  }
 }
 return {job,assignment,technician,referenceState:assignment?'reference_verified':(job.assignmentId||job.technicianId?'reference_unverified':'unassigned'),dispatchClearance:'not_verified'};
}
export async function handleLookup(request,{store,durable,secret,instanceId,clock=Date.now}){
 const fail=(status,error)=>Response.json({ok:false,error},{status,headers:{'Cache-Control':'no-store'}});
 try{
 if(!store||!durable||typeof secret!=='string'||secret.length<32||!instanceId)return fail(503,'Lookup unavailable');
 if(request.method!=='POST')return fail(405,'POST required');
 if(request.headers.get('content-type')!=='application/json')return fail(415,'JSON required');
 const ts=request.headers.get('x-ah-lookup-timestamp')||'';
 if(!/^\d{10}$/.test(ts)||Math.abs(clock()/1000-Number(ts))>300)return fail(403,'Invalid timestamp');
 const reader=request.body?.getReader();if(!reader)return fail(400,'Body required');let size=0;const chunks=[];
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return fail(413,'Body too large')}chunks.push(value)}
 const raw=Buffer.concat(chunks).toString('utf8');
 if(!equal(request.headers.get('x-ah-lookup-signature'),signLookup(secret,ts,raw)))return fail(403,'Invalid signature');
 let v;try{v=JSON.parse(raw);if(encodeLookup(v)!==raw)throw Error()}catch{return fail(400,'Invalid canonical lookup')}
 if(v.instanceId!==instanceId)return fail(403,'Instance not authorized');
 let result;
 if(v.scope==='job'){
  result=await getDetail(store,v.id);if(!result)return fail(404,'Canonical job not found');
 }else{
  const rows=await store.queryTable(v.scope==='jobs'?'jobs':'technicians',SCAN_CAP);
  const page=rows.slice(0,SCAN_CAP).filter(r=>token(r.id,v.scope==='jobs'?'job':'tech')).map(v.scope==='jobs'?cleanJob:cleanTech).filter(r=>Object.values(r).some(s=>typeof s==='string'&&s.toLowerCase().includes(v.query.toLowerCase())));
  const items=page.slice(v.offset,v.offset+v.limit);
  result={items:v.scope==='roster'?await Promise.all(items.map(x=>partner(store,x))):items,offset:v.offset,limit:v.limit,countInWindow:page.length,hasMoreInWindow:v.offset+v.limit<page.length,scanCap:SCAN_CAP,scanMayBeIncomplete:rows.length>=SCAN_CAP};
 }
 const body=JSON.stringify({ok:true,requestHash:sha(raw),scope:v.scope,result});
 if(Buffer.byteLength(body)>65536)return fail(503,'Lookup response too large');
 return new Response(body,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-AH-Lookup-Receipt':signLookupReply(secret,body)}});
 }catch{return fail(503,'Canonical lookup unavailable')}
}
export async function fetchLookup({endpoint,secret,instanceId,scope,id=null,query='',offset=0,limit=25,fetcher=fetch,clock=Date.now,allowLoopbackTest=false}){
 const u=new URL(endpoint||'');
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/api/communications-lookup'||(u.protocol!=='https:'&&!(allowLoopbackTest&&u.protocol==='http:'&&u.hostname==='127.0.0.1'))||typeof secret!=='string'||secret.length<32)throw Error('Lookup configuration unavailable');
 const raw=encodeLookup(makeLookup({instanceId,scope,id,query,offset,limit})),ts=String(Math.floor(clock()/1000));
 const r=await fetcher(u,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-AH-Lookup-Timestamp':ts,'X-AH-Lookup-Signature':signLookup(secret,ts,raw)},body:raw});
 if(r.status!==200||r.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error('Canonical lookup not confirmed: '+r.status);
 const reader=r.body?.getReader();if(!reader)throw Error('Missing lookup receipt');let size=0;const chunks=[];
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error('Lookup receipt too large')}chunks.push(value)}
 const body=Buffer.concat(chunks).toString('utf8');
 if(!equal(r.headers.get('x-ah-lookup-receipt'),signLookupReply(secret,body)))throw Error('Invalid lookup receipt');
 const v=JSON.parse(body);if(v.ok!==true||v.requestHash!==sha(raw)||v.scope!==scope||!v.result)throw Error('Mismatched lookup receipt');
 return v.result;
}
