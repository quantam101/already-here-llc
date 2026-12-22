import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const hash=(...c)=>createHash('sha256').update(c.join('::')).digest('hex').slice(0,16);
const cid=(p,...c)=>p+'_'+hash(...c);
const receiptPattern=/^AH-(?:[A-Za-z0-9]{26,40}|\d{8}T\d{6}Z-[A-F0-9]{8})$/;
const token=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[a-f0-9]{16}$').test(x);
const clean=(x,n)=>typeof x==='string'&&x.length<=n&&x.trim()===x&&x.length>0;
export const signature=(secret,ts,raw)=>createHmac('sha256',secret).update('dispatch-promote-v1\n'+ts+'\n'+raw).digest('hex');
export const receiptSignature=(secret,raw)=>createHmac('sha256',secret).update('dispatch-promote-receipt-v1\n'+raw).digest('hex');
const equal=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
class Stop extends Error{constructor(status,msg){super(msg);this.status=status}}
const require=(ok,status,msg)=>{if(!ok)throw new Stop(status,msg)};
export function encodePromotion(v){
 require(v&&typeof v==='object'&&Object.keys(v).sort().join(',')===['confirmed','dispatchId','instanceId','siteAddress','siteCity','siteState','siteZip','nonce'].sort().join(','),400,'Unexpected fields');
 require(clean(v.instanceId,64)&&/^[a-z0-9-]{4,64}$/.test(v.instanceId)&&receiptPattern.test(v.dispatchId)&&typeof v.dispatchId==='string'&&v.confirmed===true&&clean(v.siteAddress,200)&&clean(v.siteCity,120)&&typeof v.siteState==='string'&&/^[A-Z]{2}$/.test(v.siteState)&&typeof v.siteZip==='string'&&/^(?:|[0-9]{5})$/.test(v.siteZip)&&typeof v.nonce==='string'&&/^[a-f0-9]{32}$/.test(v.nonce),400,'Exact receipt, verified site, owner confirmation required');
 return JSON.stringify({instanceId:v.instanceId,dispatchId:v.dispatchId,confirmed:true,siteAddress:v.siteAddress,siteCity:v.siteCity,siteState:v.siteState,siteZip:v.siteZip,nonce:v.nonce});
}
// Query existing website intake only; no phone matching, no inferred location or approval.
// Reconcile existing receipt and deterministic dispatch/opportunity chain.
export async function promote(store,v){
 encodePromotion(v);
 const rows=await store.queryTable('leads',1000);
 require(rows.length<1000,409,'Lead scan capped; manual exact-record review required');
 const leads=rows.filter(r=>r.source_channel==='website_dispatch_form'&&typeof r.title==='string'&&r.title.startsWith('['+v.dispatchId+'] '));
 require(leads.length===1,leads.length?409:404,'Exact website receipt not uniquely resolved');
 const lead=leads[0];
 require(token(lead.id,'lead')&&token(lead.organization_id,'org')&&token(lead.contact_id,'contact')&&lead.lane==='Dispatch',409,'Receipt not a canonical dispatch lead');
 const idempotencyKey=v.dispatchId.slice(3);
 if(/^[A-Za-z0-9]{26,40}$/.test(idempotencyKey)){
   const marker=await store.getRecord('dispatch_submission',idempotencyKey);
   require(marker?.status==='done'&&marker.dispatch_id===v.dispatchId,409,'Receipt completeness unverified');
 }
 let raw;try{raw=JSON.parse(lead.raw_payload_json)}catch{throw new Stop(409,'Website provenance malformed')}
 require(raw?.source==='website_dispatch_form'&&raw.title===lead.title&&raw.body===lead.body&&clean(raw.fullName,120)&&clean(raw.company,160)&&clean(raw.email,160)&&clean(raw.serviceType,120)&&clean(raw.body,3000),409,'Lead provenance incomplete');
 const opportunityId=cid('opp',lead.id,'Dispatch'),dispatchId=cid('dispatch',opportunityId),jobId=cid('job',opportunityId);
 const [opp,dispatch,org,contact]=await Promise.all([store.getRecord('opportunities',opportunityId),store.getRecord('dispatches',dispatchId),store.getRecord('organizations',lead.organization_id),store.getRecord('contacts',lead.contact_id)]);
 require(opp?.id===opportunityId&&opp.lead_id===lead.id&&opp.lane==='Dispatch'&&dispatch?.id===dispatchId&&dispatch.job_id===jobId&&org?.id===lead.organization_id&&contact?.id===lead.contact_id&&contact.organization_id===lead.organization_id,409,'Canonical intake chain incomplete');
 const fingerprint=createHash('sha256').update(JSON.stringify([lead.id,v.dispatchId,v.siteAddress,v.siteCity,v.siteState,v.siteZip])).digest('hex');
 const check=async()=>{
  const old=await store.getRecord('jobs',jobId);
  if(!old)return false;
  require(old.id===jobId&&old.source==='website_dispatch_promotion'&&old.source_id===v.dispatchId&&old.promotion_fingerprint===fingerprint,409,'Existing work order differs; owner reconciliation required');
  return true;
 };
 if(await check())return {jobId,dispatchId,sourceReceipt:v.dispatchId,disposition:'already_linked',dispatchClearance:'not_verified'};
 const claimId=cid('promotion_claim',v.dispatchId);
 const priorClaim=await store.getRecord('dispatch_promotion_claims',claimId);
 if(priorClaim)require(priorClaim.promotion_fingerprint===fingerprint,409,'Existing promotion intent differs or is uncertain; reconcile manually');
 const claim=await store.claimEvent('dispatch_promotion_claims',claimId,{source:'website_dispatch_promotion',job_id:jobId,promotion_fingerprint:fingerprint},{leaseMs:120000});
 if(claim!=='claimed'){if(await check())return {jobId,dispatchId,sourceReceipt:v.dispatchId,disposition:'already_linked',dispatchClearance:'not_verified'};throw new Stop(409,'Promotion pending or conflicting; retry identical request');}
 if(await check())return {jobId,dispatchId,sourceReceipt:v.dispatchId,disposition:'already_linked',dispatchClearance:'not_verified'};
 const now=new Date().toISOString();
 const record={id:jobId,organization_id:lead.organization_id,contact_id:lead.contact_id,source:'website_dispatch_promotion',source_id:v.dispatchId,customer_name:raw.fullName,company:raw.company,email:raw.email,phone:typeof raw.phone==='string'?raw.phone:null,site_address:v.siteAddress,site_city:v.siteCity,site_state:v.siteState,site_zip:v.siteZip||null,scope:raw.body,service_type:raw.serviceType,priority:'normal',requested_date:null,requested_window:typeof raw.requestedWindow==='string'?raw.requestedWindow:null,required_skills:[],required_certifications:[],required_tools:[],rate_budget_cents:0,estimated_value_cents:0,status:'queued_for_review',created_at:now,updated_at:now,promotion_fingerprint:fingerprint,source_lead_id:lead.id,source_dispatch_id:dispatchId,approval_required:1};
 const w=await store.executeWrites([{table:'jobs',id:jobId,action:'insert',record}]);require(w.ok,503,'Canonical job write unconfirmed');require(await check(),503,'Canonical job receipt unconfirmed');
 await store.executeWrites([{table:'dispatch_promotion_claims',id:claimId,action:'upsert',record:{status:'done',job_id:jobId,promotion_fingerprint:fingerprint}}]);
 return {jobId,dispatchId,sourceReceipt:v.dispatchId,disposition:'queued_for_review',dispatchClearance:'not_verified'};
}
export async function handlePromote(request,{store,durable,secret,instanceId,clock=Date.now}){
 const fail=(status,error)=>Response.json({ok:false,error},{status,headers:{'Cache-Control':'no-store'}});
 try{
 require(durable&&store&&typeof secret==='string'&&secret.length>=32&&instanceId,503,'Promotion unavailable');
 require(request.method==='POST'&&request.headers.get('content-type')==='application/json',415,'POST JSON required');
 const ts=request.headers.get('x-ah-promote-timestamp')||'';
 require(/^\d{10}$/.test(ts)&&Math.abs(clock()/1000-Number(ts))<=300,403,'Invalid timestamp');
 let size=0;const chunks=[],reader=request.body?.getReader();require(reader,400,'Body missing');
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2048){await reader.cancel();throw new Stop(413,'Body too large')}chunks.push(value)}
 const raw=Buffer.concat(chunks).toString('utf8');require(equal(request.headers.get('x-ah-promote-signature'),signature(secret,ts,raw)),403,'Invalid signature');
 let v;try{v=JSON.parse(raw)}catch{throw new Stop(400,'Invalid JSON')}
 require(encodePromotion(v)===raw,400,'Invalid canonical encoding');require(v.instanceId===instanceId,403,'Invalid instance');
 const result=await promote(store,v);
 const reply=JSON.stringify({ok:true,requestHash:createHash('sha256').update(raw).digest('hex'),result});
 return new Response(reply,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-AH-Promote-Receipt':receiptSignature(secret,reply)}});
 }catch(e){return fail(e instanceof Stop?e.status:503,e instanceof Stop?e.message:'Promotion unavailable')}
}
