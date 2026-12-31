// Controlled operator recording of an accepted quote. Not a customer authorization,
// external calendar booking, technician dispatch or payment call.
import { createHash } from 'node:crypto';
import { canonicalId } from './canonical-ids';
import type { CanonicalStore, CanonicalCondition, DatabaseReadyWrite } from './canonical-store';

export interface AcceptedServiceBookingInput {
  submissionKey: string;
  quoteReference: string;
  acceptanceReference: string;
  acceptedScope: string;
  scheduledStart: string;
  amountCents: number;
}

export class BookingConflict extends Error {}
export class BookingUnavailable extends Error {}

function field(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw new BookingConflict('Invalid '+name);
  return value.trim();
}

export function validateAcceptedBooking(value: unknown): AcceptedServiceBookingInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BookingConflict('Invalid booking input');
  const v=value as Record<string,unknown>;
  const submissionKey=field(v.submissionKey,'submission key',40);
  if (!/^[A-Za-z0-9]{26,40}$/.test(submissionKey)) throw new BookingConflict('Invalid submission key');
  const quoteReference=field(v.quoteReference,'quote reference',160);
  const acceptanceReference=field(v.acceptanceReference,'customer acceptance evidence reference',160);
  const acceptedScope=field(v.acceptedScope,'accepted scope',2000);
  const scheduledStart=field(v.scheduledStart,'scheduled start',50);
  const stamp=/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-]\d{2}:\d{2})$/.exec(scheduledStart);
  if (!stamp || !Number.isFinite(Date.parse(scheduledStart)) || !Number.isFinite(Date.parse(stamp[1])) || new Date(stamp[1]+'T00:00:00Z').toISOString().slice(0,10)!==stamp[1])
    throw new BookingConflict('Scheduled start needs a valid date and explicit time zone');
  if (typeof v.amountCents!=='number' || !Number.isSafeInteger(v.amountCents) || v.amountCents<1 || v.amountCents>100000000)
    throw new BookingConflict('Invalid accepted quote amount');
  return {submissionKey,quoteReference,acceptanceReference,acceptedScope,scheduledStart:new Date(scheduledStart).toISOString(),amountCents:v.amountCents};
}

const fingerprintOf=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function condition(table:string,id:string,row:Record<string,unknown>|undefined,keys:string[]=[]):CanonicalCondition{
  if(!row)return {table,id,exists:false};
  const fields:NonNullable<CanonicalCondition['fields']>={};const absentFields:string[]=[];
  for(const key of keys){
    if(!Object.hasOwn(row,key)){absentFields.push(key);continue;}
    const value=row[key];
    if(value!==null&&typeof value!=='string'&&typeof value!=='boolean'&&!(typeof value==='number'&&Number.isFinite(value)))
      throw new BookingUnavailable('Unexpected state field requires reconciliation');
    fields[key]=value as string|number|boolean|null;
  }
  return {table,id,exists:true,fields,absentFields};
}


export async function recordAcceptedBooking(store:CanonicalStore,input:AcceptedServiceBookingInput,actor:string,options:{preview:boolean;localProof:boolean}) {
  // Fail before any claim/write if this adapter cannot apply atomic conditions.
  if(!store.guardedWrites)throw new BookingUnavailable('Atomic booking transitions unavailable on this storage adapter');
  const guarded=store.guardedWrites.bind(store);
  const receipt=await store.getRecord('dispatch_submission',input.submissionKey);
  const receiptId='AH-'+input.submissionKey;
  const allowedDeliveries=options.preview?['preview_canonical_only']:options.localProof?['local_proof_only']:['resend','formspree'];
  if(!receipt || receipt.status!=='done'|| receipt.dispatch_id!==receiptId || !allowedDeliveries.includes(String(receipt.delivery))
    || (receipt.delivery==='resend' && (receipt.provider_confirmed!==true || typeof receipt.provider_receipt!=='string' || !receipt.provider_receipt.trim()))
    || (receipt.delivery==='formspree' && receipt.provider_confirmed!==true)) throw new BookingConflict('No confirmed eligible request receipt');
  const oppId=String(receipt.opportunity_id??'');
  const dispatchId=String(receipt.canonical_dispatch_id??'');
  const leadId=String(receipt.lead_id??'');
  if(!oppId || !dispatchId || !leadId) throw new BookingConflict('Request needs canonical reconciliation');
  const [lead,opp,dispatch]=await Promise.all([store.getRecord('leads',leadId),store.getRecord('opportunities',oppId),store.getRecord('dispatches',dispatchId)]);
  if(!lead||!opp||!dispatch || opp.lead_id!==leadId || opp.lane!=='Dispatch' || opp.routing_status!=='validated_selection' || lead.routing_status!=='validated_selection'
    || dispatch.id!==canonicalId('dispatch',oppId) || dispatch.job_id!==canonicalId('job',oppId))
    throw new BookingConflict('Request is not an eligible validated IT dispatch');
  const jobId=String(dispatch.job_id);
  const bookingId=canonicalId('service_booking',input.submissionKey);
  const quoteId=canonicalId('service_quote',bookingId);
  const auditId=canonicalId('booking_audit',bookingId);
  const fingerprint=fingerprintOf({input,receiptId,oppId,leadId,dispatchId,jobId,mode:options.preview?'preview':options.localProof?'local_proof':'live'});
  const receiptGuard=condition('dispatch_submission',input.submissionKey,receipt,['status','promotion_fingerprint','dispatch_id','delivery','provider_confirmed','provider_receipt','lead_id','opportunity_id','canonical_dispatch_id','updated_at']);
  const leadGuard=condition('leads',leadId,lead,['routing_status','updated_at']);
  const opportunityGuard=(row:Record<string,unknown>)=>condition('opportunities',oppId,row,['status','booking_id','job_id','lead_id','lane','routing_status','updated_at']);
  const dispatchGuard=(row:Record<string,unknown>)=>condition('dispatches',dispatchId,row,['dispatch_status','booking_id','job_id','scheduled_start','updated_at']);
  const jobGuard=(row:Record<string,unknown>)=>condition('jobs',jobId,row,['status','booking_id','opportunity_id','lead_id','amount_cents','currency','quote_id','dispatch_id','scheduled_start','updated_at']);
  const quoteGuard=(row:Record<string,unknown>)=>condition('service_quotes',quoteId,row,['booking_id','opportunity_id','accepted_amount_cents','currency','quote_reference','acceptance_reference','evidence_status','accepted_scope','status','updated_at']);
  const bookingGuard=(row:Record<string,unknown>)=>condition('service_bookings',bookingId,row,['status','promotion_fingerprint','job_id','quote_id','lead_id','dispatch_id','opportunity_id','receipt_id','accepted_amount_cents','currency','evidence_status','booking_status','payment_status','updated_at']);
  // Keep derived jobs pending until authority is confirmed. Each phase fences
  // against current state atomically, never read-then-unconditional upsert.
  async function finishConfirmedProjection(booking:Record<string,unknown>,duplicate:boolean) {
    const [job,quote,currentDispatch,currentOpp]=await Promise.all([
      store.getRecord('jobs',jobId),store.getRecord('service_quotes',quoteId),
      store.getRecord('dispatches',dispatchId),store.getRecord('opportunities',oppId)
    ]);
    if(booking.status!=='done'||booking.promotion_fingerprint!==fingerprint||booking.job_id!==jobId||booking.quote_id!==quoteId
      || job?.booking_id!==bookingId || job.opportunity_id!==oppId || job.amount_cents!==input.amountCents
      || quote?.booking_id!==bookingId || quote.accepted_amount_cents!==input.amountCents || currentDispatch?.job_id!==jobId || currentOpp?.lead_id!==leadId)
        throw new BookingUnavailable('Booking linkage requires reconciliation');
    const projections:DatabaseReadyWrite[]=[];
    if(job.status==='booking_pending_confirmation')projections.push({table:'jobs',id:jobId,action:'upsert',record:{status:'booked'}});
    else if(job.status!=='booked')throw new BookingUnavailable('Job has advanced; inspect its current status instead of replaying');
    if(currentDispatch.dispatch_status==='queued_for_review' && (!currentDispatch.booking_id||currentDispatch.booking_id===bookingId))
      projections.push({table:'dispatches',id:dispatchId,action:'upsert',record:{booking_id:bookingId,dispatch_status:'booked',scheduled_start:input.scheduledStart}});
    else if(currentDispatch.dispatch_status!=='booked'||currentDispatch.booking_id!==bookingId)throw new BookingUnavailable('Dispatch state requires reconciliation');
    if(currentOpp.status==='queued_for_review' && (!currentOpp.booking_id||currentOpp.booking_id===bookingId))
      projections.push({table:'opportunities',id:oppId,action:'upsert',record:{booking_id:bookingId,job_id:jobId,status:'booked'}});
    else if(currentOpp.status!=='booked'||currentOpp.booking_id!==bookingId)throw new BookingUnavailable('Opportunity state requires reconciliation');
    if(!(await guarded([receiptGuard,leadGuard,bookingGuard(booking),jobGuard(job),quoteGuard(quote),dispatchGuard(currentDispatch),opportunityGuard(currentOpp)],projections)))
      throw new BookingUnavailable('Booking changed concurrently; inspect current state before retrying identical request');
    const [j,d,o]=await Promise.all([store.getRecord('jobs',jobId),store.getRecord('dispatches',dispatchId),store.getRecord('opportunities',oppId)]);
    if(j?.status!=='booked'||j.booking_id!==bookingId||d?.dispatch_status!=='booked'||d.booking_id!==bookingId||o?.status!=='booked'||o.booking_id!==bookingId)
      throw new BookingUnavailable('Booking projections unconfirmed');
    return {bookingId,jobId,quoteId,receiptId,bookingStatus:'booked',paymentStatus:booking.payment_status??'unpaid',duplicate,externalActions:false};
  }
  const existing=await store.getRecord('service_bookings',bookingId);
  if(existing){
    if(existing.promotion_fingerprint!==fingerprint) throw new BookingConflict('This request already has a different booking; reconcile with its owner');
    if(existing.status==='done')return finishConfirmedProjection(existing,true);
    throw new BookingUnavailable('Previous booking attempt unresolved; no automatic retry');
  }
  const existingJob=await store.getRecord('jobs',jobId);
  if(existingJob || opp.status!=='queued_for_review' || dispatch.dispatch_status!=='queued_for_review' || opp.booking_id || dispatch.booking_id)
    throw new BookingConflict('Existing job or dispatch state requires operator reconciliation');
  if(Date.parse(input.scheduledStart)<Date.now()) throw new BookingConflict('Scheduled start is in the past');
  const claim=await store.claimEvent('service_bookings',bookingId,{source:'operator_service_booking',promotion_fingerprint:fingerprint},{leaseMs:Number.MAX_SAFE_INTEGER});
  if(claim!=='claimed') throw new BookingUnavailable('Booking processing or reconciliation required');
  const claimed=await store.getRecord('service_bookings',bookingId);
  if(claimed?.status!=='processing'||claimed.promotion_fingerprint!==fingerprint)throw new BookingUnavailable('Booking claim not confirmed');
  const claimGuard=condition('service_bookings',bookingId,claimed,['status','promotion_fingerprint','claimed_at_ms','attempts']);
  const now=new Date().toISOString();
  const evidenceStatus=options.preview||options.localProof?'synthetic_operator_fixture':'operator_recorded_customer_acceptance';
  const writes:DatabaseReadyWrite[]=[
    {table:'service_quotes',id:quoteId,action:'insert',record:{booking_id:bookingId,opportunity_id:oppId,quote_reference:input.quoteReference,acceptance_reference:input.acceptanceReference,evidence_status:evidenceStatus,accepted_scope:input.acceptedScope,accepted_amount_cents:input.amountCents,currency:'usd',status:'accepted',actor,created_at:now}},
    {table:'jobs',id:jobId,action:'insert',record:{booking_id:bookingId,opportunity_id:oppId,lead_id:leadId,quote_id:quoteId,dispatch_id:dispatchId,status:'booking_pending_confirmation',scheduled_start:input.scheduledStart,amount_cents:input.amountCents,currency:'usd',created_at:now}},
    {table:'audit_logs',id:auditId,action:'insert',record:{actor,action:'record_accepted_service_booking',target_table:'service_bookings',target_id:bookingId,allowed:1,reason:evidenceStatus,created_at:now}}
  ];
  const prepared=await guarded([receiptGuard,leadGuard,claimGuard,dispatchGuard(dispatch),opportunityGuard(opp),...writes.map(w=>condition(w.table,w.id,undefined))],writes);
  if(!prepared)throw new BookingUnavailable('Booking preparation state changed; reconciliation required');
  const verified=await Promise.all(writes.map(w=>store.getRecord(w.table,w.id)));
  if(!verified.every((v,i)=>v && Object.entries(writes[i].record).every(([k,x])=>k==='created_at'||v[k]===x)))
    throw new BookingUnavailable('Booking readback failed; no booking confirmation issued');
  const final={source:'operator_service_booking',promotion_fingerprint:fingerprint,status:'done',booking_status:'booked',submission_key:input.submissionKey,receipt_id:receiptId,opportunity_id:oppId,dispatch_id:dispatchId,lead_id:leadId,job_id:jobId,quote_id:quoteId,accepted_amount_cents:input.amountCents,currency:'usd',payment_status:'unpaid',evidence_status:evidenceStatus,campaign_attribution:receipt.campaign_attribution??null,actor,completed_at:now};
  if(!(await guarded([receiptGuard,leadGuard,claimGuard,dispatchGuard(dispatch),opportunityGuard(opp),quoteGuard(verified[0]!),jobGuard(verified[1]!),condition('audit_logs',auditId,verified[2],['actor','action','target_id','allowed','updated_at'])],[{table:'service_bookings',id:bookingId,action:'upsert',record:final}])))
    throw new BookingUnavailable('Booking confirmation write failed; reconcile');
  const finalRead=await store.getRecord('service_bookings',bookingId);
  if(finalRead?.status!=='done'||finalRead.promotion_fingerprint!==fingerprint||finalRead.job_id!==jobId||finalRead.quote_id!==quoteId||finalRead.accepted_amount_cents!==input.amountCents)
    throw new BookingUnavailable('Booking confirmation unavailable');
  return finishConfirmedProjection(finalRead,false);
}
