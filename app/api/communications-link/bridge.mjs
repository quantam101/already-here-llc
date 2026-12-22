import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
const mac=(secret,purpose,text)=>createHmac('sha256',secret).update(purpose+'\n'+text).digest('hex');
const compare=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const token=(v,prefix)=>typeof v==='string'&&new RegExp('^'+prefix+'_[a-f0-9]{16}$').test(v);
export function validateLink(v){
 if(!v||Object.keys(v).sort().join()!==['assignmentId','instanceId','jobId','partnerId','technicianId','ticketId'].sort().join())throw Error('Invalid link fields');
 if(typeof v.ticketId!=='string'||typeof v.instanceId!=='string'||!/^[a-f0-9]{32}$/.test(v.ticketId)||!(/^[a-z0-9-]{4,64}$/.test(v.instanceId))||!token(v.jobId,'job'))throw Error('Invalid ticket reference');
 if(v.assignmentId===null&&v.technicianId===null&&v.partnerId===null)return;
 if(!token(v.assignmentId,'assignment')||!token(v.technicianId,'tech')||(v.partnerId!==null&&!token(v.partnerId,'org')))throw Error('Incomplete assignment reference');
}
export function encodeLink(v){validateLink(v);return JSON.stringify({instanceId:v.instanceId,ticketId:v.ticketId,jobId:v.jobId,assignmentId:v.assignmentId,technicianId:v.technicianId,partnerId:v.partnerId});}
export function linkId(raw){const v=JSON.parse(raw);return 'comm_'+sha('communications-os-link-v1:'+v.instanceId+':'+v.ticketId).slice(0,16)}
export function signRequest(secret,ts,raw){return mac(secret,'request-v1',ts+'\n'+raw)}
export function signReceipt(secret,raw){return mac(secret,'receipt-v1',raw)}
export function receiptMatches(secret,receipt,signature,raw){
 return compare(signature,signReceipt(secret,receipt))&&receipt===JSON.stringify({ok:true,linkId:linkId(raw),fingerprint:sha(raw)});
}
export async function handleLink(request,{store,durable,secret,instanceId,clock=Date.now}){
 const response=(status,error)=>Response.json({ok:false,error},{status,headers:{'Cache-Control':'no-store'}});
 try{
  if(!secret||secret.length<32||!instanceId||!durable||!store)return response(503,'Bridge unavailable');
  if(request.method!=='POST')return response(405,'POST required');
  if(request.headers.get('content-type')!=='application/json')return response(415,'JSON required');
  const ts=request.headers.get('x-ah-link-timestamp')||'';
  if(!/^\d{10}$/.test(ts)||Math.abs(clock()/1000-Number(ts))>300)return response(403,'Invalid timestamp');
  const reader=request.body?.getReader();if(!reader)return response(400,'Body required');let size=0;const chunks=[];
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return response(413,'Body too large')}chunks.push(value);}
  const raw=Buffer.concat(chunks).toString('utf8');
  if(!compare(request.headers.get('x-ah-link-signature'),signRequest(secret,ts,raw)))return response(403,'Invalid signature');
  let v;try{v=JSON.parse(raw);if(encodeLink(v)!==raw)throw Error();}catch{return response(400,'Invalid canonical link');}
  if(v.instanceId!==instanceId)return response(403,'Instance not authorized');
  const id=linkId(raw),fingerprint=sha(raw);
  const makeReceipt=()=>{const receipt=JSON.stringify({ok:true,linkId:id,fingerprint});return new Response(receipt,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-AH-Link-Receipt':signReceipt(secret,receipt)}});};
  const prior=await store.getRecord('communications',id);
  if(prior){if(prior.link_fingerprint!==fingerprint||prior.work_order_id!==v.jobId)return response(409,'Link identifier conflict');return makeReceipt();}
  const job=await store.getRecord('jobs',v.jobId);
  if(!job||job.id!==v.jobId)return response(404,'Canonical work order not found');
  if(!['queued_for_review','matched','assigned','in_progress','closed'].includes(job.status))return response(409,'Work order status not supported');
  if(v.assignmentId!==null){
   const [assignment,tech]=await Promise.all([store.getRecord('assignments',v.assignmentId),store.getRecord('technicians',v.technicianId)]);
   if(!assignment||!tech||assignment.id!==v.assignmentId||tech.id!==v.technicianId||assignment.work_order_id!==v.jobId||assignment.technician_id!==v.technicianId||job.assignment_id!==v.assignmentId||job.assigned_technician_id!==v.technicianId||!['assigned','accepted','checked_in','completed'].includes(assignment.status)||tech.status!=='approved')return response(409,'Assignment or technician not cleared');
   if(tech.worker_path==='partner_company'){
    if(!v.partnerId||tech.organization_id!==v.partnerId)return response(409,'Partner mapping not verified');
    const org=await store.getRecord('organizations',v.partnerId);
    if(!org||org.id!==v.partnerId||org.organization_type!=='partner_company')return response(409,'Partner organization not found');
   }else if(v.partnerId!==null||!['1099_contractor','employee','either'].includes(tech.worker_path))return response(409,'Worker path or partner mapping invalid');
  }
  // Claim the stable instance/ticket identity before writing a canonical reference.
  // Storage that cannot provide a durable claim must fail closed.
  if(typeof store.claimEvent!=='function')return response(503,'Canonical claim unavailable');
  const claimId='commlink_claim_'+id.slice(5);
  const claim=await store.claimEvent('communications_link_claims',claimId,{source:'communications_os',link_fingerprint:fingerprint},{leaseMs:120000});
  if(claim!=='claimed'){
   const existing=await store.getRecord('communications',id);
   if(existing){if(existing.link_fingerprint!==fingerprint||existing.work_order_id!==v.jobId)return response(409,'Link identifier conflict');return makeReceipt();}
   return response(409,'Canonical link pending; retry the same reference');
  }
  const existing=await store.getRecord('communications',id);
  if(existing){if(existing.link_fingerprint!==fingerprint||existing.work_order_id!==v.jobId)return response(409,'Link identifier conflict');return makeReceipt();}
  {
   const write=await store.executeWrites([{table:'communications',id,action:'insert',record:{id,source:'communications_os',source_message_id:v.instanceId+':'+v.ticketId,work_order_id:v.jobId,assignment_id:v.assignmentId,technician_id:v.technicianId,partner_organization_id:v.partnerId,organization_id:job.organization_id??null,contact_id:job.contact_id??null,subject:'PBX ticket reference',event_type:'communications_link',link_fingerprint:fingerprint}}]);
   if(!write.ok)return response(503,'Canonical write not confirmed');
  }
  const confirmed=await store.getRecord('communications',id);
  if(confirmed?.link_fingerprint!==fingerprint||confirmed.work_order_id!==v.jobId)return response(503,'Canonical receipt not confirmed');
  // The verified durable communication is the receipt; if claim cleanup fails,
  // the identical retry reads the existing communication without another write.
  await store.executeWrites([{table:'communications_link_claims',id:claimId,action:'upsert',record:{status:'done',link_fingerprint:fingerprint,source:'communications_os'}}]);
  return makeReceipt();
 }catch{return response(503,'Canonical bridge unavailable')}
}
