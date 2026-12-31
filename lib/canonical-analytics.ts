/** Bounded, aggregate-only canonical evidence report. This is NOT a complete
 * attribution or accounting ledger. Source records are never returned. */
import type { CanonicalStore } from './canonical-store';
import { createHash } from 'node:crypto';
import { canonicalId } from './canonical-ids';
import { readDispatchCampaign } from './dispatch-campaign-attribution';
import { ANALYTICS_PLACEMENTS,ANALYTICS_KINDS,parseAnalyticsInput,readAnalyticsCampaign } from './first-party-analytics';

type Row = Record<string, unknown>;
type Reader = Pick<CanonicalStore, 'queryTablePage'>;
type Scope = 'production' | 'isolated_preview' | 'nonproduction';
const TABLES = ['dispatch_submission','leads','opportunities','dispatches','service_bookings','service_quotes','jobs','revenue_events','stripe_events','refunds','payouts','analytics_events'] as const;
type Table = typeof TABLES[number];
type ReadStatus = 'read_to_end'|'bounded'|'unavailable'|'unstable';
export type Coverage = {table:string; status:ReadStatus; distinctRows:number|null; lastRecordAt:string|null; invalidOrRepeatedRows:number};
type TableResult = {rows:Row[]; coverage:Coverage};
const str = (v:unknown):string => typeof v==='string'?v:'';
const id = (v:unknown):string => typeof v==='string' && /^[A-Za-z0-9_-]{1,200}$/.test(v)?v:'';
const cents = (v:unknown):number|null => typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=1_000_000_000_000?v:null;
const object = (v:unknown):Row => v && typeof v==='object' && !Array.isArray(v)?v as Row:{};
const timestamp = (v:unknown):string|null => typeof v==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) && Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const isTest = (r:Row):boolean => r.livemode===false || ['test','sandbox','preview'].includes(str(r.mode).toLowerCase()) || /(?:test|sandbox|synthetic|preview|demo)/i.test(str(r.evidence_status)) || /(?:^|_)(?:test|sandbox|synthetic|preview|demo)(?:_|$)/i.test(str(r.source)) || /^cs_test_/.test(str(r.session_id)) || ['preview_canonical_only','local_proof_only'].includes(str(r.delivery));
const knownContent=[...new Set(ANALYTICS_PLACEMENTS.filter(p=>p.status==='published').map(p=>p.content))];
type CampaignKey = string;
function campaignKey(row:Row,allowTemplate=false):CampaignKey {
  let a=row.campaign_attribution;
  // Some adapters preserve a JSON representation; parse only the fixed fields.
  if(typeof a==='string' && a.length<=1000){try{a=JSON.parse(a)}catch{return 'unknown_or_unmarked'}}
  const o=object(a);
  if(o.evidence!=='unverified_client_campaign_hint')return 'unknown_or_unmarked';
  const args:Record<string,string|undefined>= {};
  for(const field of ['utm_source','utm_medium','utm_campaign','utm_content'])if(typeof o[field]==='string')args[field]=o[field] as string;
  const params=new URLSearchParams();for(const [k,v] of Object.entries(args))if(v!==undefined)params.set(k,v);
  const result=allowTemplate?readAnalyticsCampaign(params):readDispatchCampaign(args);
  return result && (knownContent as readonly string[]).includes(result.utm_content)?result.utm_content as CampaignKey:'unknown_or_unmarked';
}

export async function readBoundedCanonicalTable(reader:Reader,table:string,cap:number):Promise<TableResult>{
  if(!Number.isSafeInteger(cap)||cap<1||cap>1000)throw new Error('Invalid read cap');
  const rows:Row[]=[]; const seen=new Set<string>(); let bad=0;let lastRecordAt:string|null=null;
  const unavailable=():TableResult=>({rows,coverage:{table,status:'unavailable',distinctRows:null,lastRecordAt:null,invalidOrRepeatedRows:bad}});
  if(!reader.queryTablePage)return unavailable();
  try{
    let offset=0;let status:ReadStatus='bounded';
    while(offset<cap){
      const size=Math.min(100,cap-offset);
      const page=await reader.queryTablePage(table,offset,size);
      if(!Array.isArray(page)||page.length>size) return unavailable();
      for(const r of page){
        const key=id(r?.id);
        if(!key||typeof r!=='object'||seen.has(key)){bad++;continue;}
        seen.add(key); rows.push(r);
        for(const value of [r.created_at,r.updated_at,r.completed_at,r.received_at]){const at=timestamp(value);if(at&&(!lastRecordAt||at>lastRecordAt))lastRecordAt=at}
      }
      offset+=page.length;
      if(page.length<size){status='read_to_end';break;}
    }
    if(status==='bounded'){
      const probe=await reader.queryTablePage(table,offset,1);
      if(!Array.isArray(probe)||probe.length>1)return unavailable();
      if(!probe.length)status='read_to_end';
      else if(!id(probe[0]?.id)||seen.has(id(probe[0]?.id)))bad++;
    }
    if(bad) status='unstable';
    return {rows,coverage:{table,status,distinctRows:rows.length,lastRecordAt,invalidOrRepeatedRows:bad}};
  }catch{return unavailable()}
}

type CountMetric={observed:number|null; scope:'bounded_canonical_read'|'unavailable'; total:number|null; reason:string};
function observedCount(count:number,available:boolean,reason:string):CountMetric{
  return {observed:available?count:null,scope:available?'bounded_canonical_read':'unavailable',total:null,reason};
}
const unknown=(reason:string):CountMetric=>({observed:null,scope:'unavailable',total:null,reason});
type CampaignBucket={placement:CampaignKey; attribution:'unverified_client_hint'|'unknown'; recordedRequests:number; confirmedProviderReceipts:number; validatedSelections:number; operatorAcceptedQuotes:number; chainConfirmedBookings:number};
type CandidateMoney={source:'stripe_checkout'|'stripe_invoice'|'stripe_refund'|'stripe_payout'; currency:string; modeEvidence:'live_session_prefix'|'explicit_live_marker'|'not_recorded'; distinctObjects:number; recordedCents:number|null; eventBoundObjects:number};
function metricAvailable(data:Map<Table,TableResult>,...tables:Table[]):boolean{return tables.every(t=>!!data.has(t)&&data.get(t)?.coverage.status!=='unavailable')}
function mapRows(data:Map<Table,TableResult>,table:Table){return new Map((data.get(table)?.coverage.status==='unavailable'?[]:data.get(table)?.rows??[]).map(r=>[id(r.id),r]));}
function linked(r:Row,lead:Row|undefined,opp:Row|undefined,dispatch:Row|undefined):boolean{
  const leadId=id(r.lead_id),oppId=id(r.opportunity_id),dispatchId=id(r.canonical_dispatch_id);
  return Boolean(leadId&&oppId&&dispatchId&&lead?.id===leadId&&opp?.id===oppId&&opp.lead_id===leadId&&dispatch?.id===dispatchId&&dispatch.id===canonicalId('dispatch',oppId)&&dispatch.job_id===canonicalId('job',oppId));
}
function providerReceipt(r:Row):boolean{
  return r.status==='done'&&r.provider_confirmed===true&&((r.delivery==='resend'&&Boolean(str(r.provider_receipt).trim()))||r.delivery==='formspree');
}
function receiptMatches(r:Row):boolean{return r.source==='dispatch_v2'&&r.status==='done'&&r.dispatch_id==='AH-'+id(r.id)&&Boolean(id(r.id));}
const addSafe=(left:number|null,right:number|null):number|null=>left===null||right===null||!Number.isSafeInteger(left+right)?null:left+right;
function moneyCandidates(data:Map<Table,TableResult>,scope:Scope){
  const groups=new Map<string,CandidateMoney>();const byProvider=new Map<string,{r:Row;source:CandidateMoney['source'];providerId:string;currency:string;mode:CandidateMoney['modeEvidence'];amount:number}>();
  const conflicts=new Set<string>();let excludedTestRows=0;let failedOrNonCollectedRows=0;let unrecognizedRows=0;let eventUnboundRows=0;let directServiceLinkUnproven=0;
  const events=mapRows(data,'stripe_events');
  for(const table of ['revenue_events','refunds','payouts'] as const){
    const result=data.get(table);
    if(result?.coverage.status==='unavailable')continue;
    for(const r of result?.rows??[]){
      if(scope!=='production'||isTest(r)){excludedTestRows++;continue;}
      const source=str(r.source);
      if((table==='revenue_events'&&(r.status!=='collected'||r.payment_status!=='paid'))||(table==='refunds'&&r.status!=='succeeded')||(table==='payouts'&&r.status!=='paid')){failedOrNonCollectedRows++;continue;}
      let providerId='';let kind='';let mode:CandidateMoney['modeEvidence']=r.livemode===true?'explicit_live_marker':'not_recorded';
      if(table==='revenue_events'&&source==='stripe_checkout'&&['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(str(r.event_type))){
        providerId=id(r.session_id);kind='revenue';if(!providerId.startsWith('cs_live_')){unrecognizedRows++;continue;}mode='live_session_prefix';
      }else if(table==='revenue_events'&&source==='stripe_invoice'&&r.event_type==='invoice.paid'){providerId=id(r.invoice_id);kind='revenue';if(!providerId.startsWith('in_')){unrecognizedRows++;continue;}}
      else if(table==='refunds'&&source==='stripe_refund'&&r.event_type==='charge.refunded'){providerId=id(r.refund_id);kind='refund';if(!providerId.startsWith('re_')){unrecognizedRows++;continue;}}
      else if(table==='payouts'&&source==='stripe_payout'&&r.event_type==='payout.paid'){providerId=id(r.payout_id);kind='payout';if(!providerId.startsWith('po_')){unrecognizedRows++;continue;}}
      else {unrecognizedRows++;continue;}
      const currency=str(r.currency);const amount=cents(r.amount_cents);
      if(!/^[a-z]{3}$/.test(currency)||amount===null||r.id!==canonicalId(kind,providerId)){unrecognizedRows++;continue;}
      const key=source+':'+providerId;
      const previous=byProvider.get(key);
      if(previous&&(previous.amount!==amount||previous.currency!==currency||previous.mode!==mode)){conflicts.add(key);continue;}
      if(!previous)byProvider.set(key,{r,source:source as CandidateMoney['source'],providerId,currency,mode,amount});
    }
  }
  for(const [key,item] of byProvider){
    if(conflicts.has(key))continue;
    const {r,source,providerId,currency,mode,amount}=item;
    const bucket=source+':'+currency+':'+mode;
    const current=groups.get(bucket)??{source,currency,modeEvidence:mode,distinctObjects:0,recordedCents:0,eventBoundObjects:0};
    current.distinctObjects++;current.recordedCents=addSafe(current.recordedCents,amount);
    // Historical signed webhook rows have no event_id/object ID join. A
    // matching timestamp or client metadata is NOT acceptable evidence.
    const evId=id(r.event_id);const ev=events.get(canonicalId('stripe_event',evId));
    const bound=Boolean(evId&&ev?.status==='done'&&ev.source==='stripe'&&ev.event_id===evId&&ev.event_type===r.event_type&&ev.object_id===providerId&&ev.livemode===true);
    if(bound)current.eventBoundObjects++;else eventUnboundRows++;
    if(source==='stripe_checkout'||source==='stripe_invoice')directServiceLinkUnproven++;
    groups.set(bucket,current);
  }
  return {candidateGroups:[...groups.values()].sort((a,b)=>(a.source+a.currency+a.modeEvidence).localeCompare(b.source+b.currency+b.modeEvidence)),excludedTestRows,failedOrNonCollectedRows,unrecognizedRows,providerConflicts:conflicts.size,eventUnboundRows,directServiceLinkUnproven,
    canonicalMoneyAvailable:metricAvailable(data,'revenue_events','stripe_events','refunds','payouts'),
    collectedVerifiedCents:null, refundsVerifiedCents:null, payoutVerifiedCents:null, processorFeesCents:null,directCostsCents:null,contributionProfitCents:null,
    evidence:'Legacy provider-object ledger rows only; these are separate candidate groups, not sum-compatible or verified cash. There is no reconciled live settlement/payment identity linking booking, event, refunds, fees, payout and job costs.'};
}

const telemetryKinds=ANALYTICS_KINDS;
type TelemetryKind=typeof telemetryKinds[number];
type Device='mobile'|'tablet'|'desktop'|'unknown';
const deviceOptions:Device[]=['mobile','tablet','desktop','unknown'];
type TelemetryRow={kind:TelemetryKind;session:string;device:Device;placement:CampaignKey;digest:string;receivedAt:string};
// Neither a random session nor a referrer/UTM hint authenticates a person or platform.
// Only fixed aggregate buckets are returned, never telemetry IDs, digests or sessions.
function telemetrySummary(data:Map<Table,TableResult>,scope:Scope,confirmedReceipts:Map<string,Row>){
  const readAvailable=metricAvailable(data,'analytics_events');const receiptRead=metricAvailable(data,'dispatch_submission');
  const stages=Object.fromEntries(telemetryKinds.map(k=>[k,{events:0,sessions:new Set<string>()}])) as Record<TelemetryKind,{events:number;sessions:Set<string>}>;
  const dimensions=new Map<string,{placement:CampaignKey;device:Device;stages:Record<TelemetryKind,{events:number;sessions:Set<string>}>;corroboratedReceipts:number}>();
  for(const placement of [...knownContent,'unknown_or_unmarked'] as CampaignKey[])for(const device of deviceOptions){
    dimensions.set(placement+':'+device,{placement,device,stages:Object.fromEntries(telemetryKinds.map(k=>[k,{events:0,sessions:new Set<string>()}])) as Record<TelemetryKind,{events:number;sessions:Set<string>}>,corroboratedReceipts:0});
  }
  const submissionsByDigest=new Map<string,TelemetryRow[]>();const confirmationsByDigest=new Map<string,TelemetryRow[]>();
  let invalidTelemetryRows=0,otherAnalyticsRows=0;
  for(const r of mapRows(data,'analytics_events').values()){
    if(r.source!=='first_party_client_telemetry_unverified'){otherAnalyticsRows++;continue;}
    if(scope==='nonproduction'||r.mode!==(scope==='isolated_preview'?'test':'live'))continue;
    const rawCampaign=r.campaign_attribution;let normalizedCampaign=rawCampaign;
    if(typeof rawCampaign==='string'&&rawCampaign.length<=1000){try{normalizedCampaign=JSON.parse(rawCampaign)}catch{normalizedCampaign=undefined}}
    const parsed=parseAnalyticsInput({event_id:r.event_id,session_id:r.session_id,kind:r.kind,page:r.page,device:r.device,observed_at:r.observed_at,dispatch_key_digest:r.dispatch_key_digest,campaign_attribution:normalizedCampaign});
    const receivedAt=timestamp(r.received_at);
    if(r.status!=='done'||!parsed||!receivedAt||r.id!=='analytics_'+parsed.event_id.toLowerCase()||r.promotion_fingerprint!==createHash('sha256').update(JSON.stringify({input:parsed,mode:r.mode})).digest('hex')){invalidTelemetryRows++;continue;}
    const {kind:k,device}=parsed;const session=parsed.session_id.toLowerCase(),digest=parsed.dispatch_key_digest??'';
    const placement=campaignKey({campaign_attribution:parsed.campaign_attribution},true);
    const row={kind:k,session,device,placement,digest,receivedAt};
    const bucket=dimensions.get(placement+':'+device)!;stages[k].events++;stages[k].sessions.add(session);bucket.stages[k].events++;bucket.stages[k].sessions.add(session);
    const target=k==='form_submit'?submissionsByDigest:k==='form_confirmed'?confirmationsByDigest:null;
    if(target){const prior=target.get(digest)??[];prior.push(row);target.set(digest,prior);}
  }
  const receiptsByPlacement=new Map<CampaignKey,number>();let corroboratedReceipts=0,ambiguousReceiptSessionLinks=0,unmarkedReceiptHintJoins=0;
  if(readAvailable&&receiptRead)for(const [key,r] of confirmedReceipts){
    const digest=createHash('sha256').update(key).digest('hex');
    const submits=submissionsByDigest.get(digest)??[], confirms=confirmationsByDigest.get(digest)??[];
    if(!submits.length||!confirms.length)continue;
    const sessions=new Set([...submits,...confirms].map(e=>e.session));
    const combinations=new Set([...submits,...confirms].map(e=>e.placement+':'+e.device));
    const place=campaignKey(r);
    if(sessions.size!==1||combinations.size!==1||(place!=='unknown_or_unmarked'&&[...submits,...confirms].some(e=>e.placement!==place))){ambiguousReceiptSessionLinks++;continue;}
    const submit=submits.find(s=>confirms.some(c=>c.receivedAt>=s.receivedAt));
    if(!submit){ambiguousReceiptSessionLinks++;continue;}
    corroboratedReceipts++;if(place==='unknown_or_unmarked'&&submit.placement!==place)unmarkedReceiptHintJoins++;
    receiptsByPlacement.set(submit.placement,(receiptsByPlacement.get(submit.placement)??0)+1);dimensions.get(submit.placement+':'+submit.device)!.corroboratedReceipts++;
  }
  const counts=(input:Record<TelemetryKind,{events:number;sessions:Set<string>}>)=>Object.fromEntries(telemetryKinds.map(k=>[k,{events:readAvailable?input[k].events:null,distinctSessions:readAvailable?input[k].sessions.size:null}])) as Record<TelemetryKind,{events:number|null;distinctSessions:number|null}>;
  return {available:readAvailable,stages:counts(stages),dimensions:[...dimensions.values()].map(d=>({placement:d.placement,device:d.device,stages:counts(d.stages),corroboratedReceipts:readAvailable&&receiptRead?d.corroboratedReceipts:null})),receiptsByPlacement,
    corroboratedReceipts:readAvailable&&receiptRead?corroboratedReceipts:null,ambiguousReceiptSessionLinks:readAvailable&&receiptRead?ambiguousReceiptSessionLinks:null,unmarkedReceiptHintJoins:readAvailable&&receiptRead?unmarkedReceiptHintJoins:null,
    startSessionsWithoutObservedConfirmation:readAvailable?[...stages.form_start.sessions].filter(s=>!stages.form_confirmed.sessions.has(s)).length:null,
    invalidTelemetryRows:readAvailable?invalidTelemetryRows:null,otherAnalyticsRows:readAvailable?otherAnalyticsRows:null,
    reason:'Bounded opt-in client events are unverified observations. No confirmation observed is not proof of abandonment; cross-device, consent denial, late and missing events are unobserved. Digest plus same session and a nonconflicting hint corroborates canonical intake, not verified platform attribution. An unmarked receipt may have a telemetry-only first-touch hint; it is counted separately.'};
}

export async function buildCanonicalAnalytics(reader:Reader,scope:Scope,opts:{maxRowsPerTable?:number;now?:()=>Date}={}){
  const cap=opts.maxRowsPerTable??250;
  if(!Number.isInteger(cap)||cap<1||cap>1000)throw new Error('Invalid analytics scan cap');
  const now=opts.now??(()=>new Date());
  const startedAt=now().toISOString();
  const data=new Map<Table,TableResult>();
  // Bounded parallelism: no unbounded table or cross-account scans.
  for(let i=0;i<TABLES.length;i+=3)await Promise.all(TABLES.slice(i,i+3).map(async t=>data.set(t,await readBoundedCanonicalTable(reader,t,cap))));
  const receipts=mapRows(data,'dispatch_submission');const leads=mapRows(data,'leads');const opps=mapRows(data,'opportunities');const dispatches=mapRows(data,'dispatches');const bookings=mapRows(data,'service_bookings');const quotes=mapRows(data,'service_quotes');const jobs=mapRows(data,'jobs');
  const campaigns=new Map<CampaignKey,CampaignBucket>();
  for(const key of [...knownContent,'unknown_or_unmarked'] as CampaignKey[])campaigns.set(key,{placement:key,attribution:key==='unknown_or_unmarked'?'unknown':'unverified_client_hint',recordedRequests:0,confirmedProviderReceipts:0,validatedSelections:0,operatorAcceptedQuotes:0,chainConfirmedBookings:0});
  let excludedTest=0,processing=0,legacyOrUnrecognized=0,unreconciled=0;
  let recorded=0,providerConfirmed=0,reviewOnly=0,validated=0,quoteCount=0,bookingCount=0,bookingHold=0;
  const matchedBookings=new Set<string>();const confirmedReceipts=new Map<string,Row>();
  // Exclude synthetic receipts and never report preview counts as live.
  for(const [key,r] of receipts){
    const synthetic=isTest(r); if(scope==='production'&&synthetic){excludedTest++;continue;}
    if(scope==='isolated_preview'&&r.delivery!=='preview_canonical_only'){if(r.status==='processing')processing++;else excludedTest++;continue;}
    if(scope==='nonproduction'){excludedTest++;continue;}
    if(r.status==='processing'){processing++;continue;}
    if(!receiptMatches(r)){legacyOrUnrecognized++;continue;}
    const supported = scope==='isolated_preview'?r.delivery==='preview_canonical_only':providerReceipt(r)||r.delivery==='canonical_review_only';
    if(!supported){unreconciled++;continue;}
    recorded++;confirmedReceipts.set(key,r);const bucket=campaigns.get(campaignKey(r))!;bucket.recordedRequests++;
    if(providerReceipt(r)&&scope==='production'){providerConfirmed++;bucket.confirmedProviderReceipts++;}
    if(r.delivery==='canonical_review_only')reviewOnly++;
    const lead=leads.get(id(r.lead_id)),opp=opps.get(id(r.opportunity_id)),dispatch=dispatches.get(id(r.canonical_dispatch_id));
    if(!linked(r,lead,opp,dispatch)){unreconciled++;continue;}
    if(lead?.routing_status==='validated_selection'&&opp?.routing_status==='validated_selection'&&opp.lane==='Dispatch'){validated++;bucket.validatedSelections++;}
    const b=bookings.get(canonicalId('service_booking',key));if(!b)continue;
    matchedBookings.add(str(b.id));
    const q=quotes.get(id(b.quote_id)),j=jobs.get(id(b.job_id));
    const evidence=scope==='isolated_preview'?'synthetic_operator_fixture':'operator_recorded_customer_acceptance';
    const amount=cents(b.accepted_amount_cents);
    const linkOk=b.source==='operator_service_booking'&&b.status==='done'&&b.booking_status==='booked'&&b.evidence_status===evidence&&b.submission_key===key&&b.receipt_id===r.dispatch_id&&b.lead_id===r.lead_id&&b.opportunity_id===r.opportunity_id&&b.dispatch_id===r.canonical_dispatch_id&&lead?.routing_status==='validated_selection'&&opp?.routing_status==='validated_selection'&&opp.lane==='Dispatch'&&id(b.quote_id)===canonicalId('service_quote',b.id as string)&&amount!==null&&amount>0&&b.currency==='usd';
    if(!linkOk||!q||q.booking_id!==b.id||q.opportunity_id!==opp?.id||q.status!=='accepted'||q.accepted_amount_cents!==amount||q.currency!=='usd'||q.evidence_status!==evidence||!str(q.quote_reference).trim()||!str(q.acceptance_reference).trim()){bookingHold++;continue;}
    quoteCount++;bucket.operatorAcceptedQuotes++;
    if(!j||j.id!==dispatch?.job_id||j.booking_id!==b.id||j.quote_id!==q.id||j.opportunity_id!==opp?.id||j.dispatch_id!==dispatch?.id||j.lead_id!==lead?.id||j.amount_cents!==amount||j.currency!=='usd'||j.status!=='booked'||opp?.status!=='booked'||opp.booking_id!==b.id||opp.job_id!==j.id||dispatch?.dispatch_status!=='booked'||dispatch.booking_id!==b.id){bookingHold++;continue;}
    bookingCount++;bucket.chainConfirmedBookings++;
  }
  const unmatchedBookings=[...bookings.values()].filter(b=>!matchedBookings.has(id(b.id))&&(scope==='isolated_preview'?b.evidence_status==='synthetic_operator_fixture':scope==='production'&&!isTest(b))).length;
  const receiptRead=metricAvailable(data,'dispatch_submission');const chainRead=metricAvailable(data,'dispatch_submission','leads','opportunities','dispatches');
  const quoteRead=chainRead&&metricAvailable(data,'service_bookings','service_quotes');const bookingRead=quoteRead&&metricAvailable(data,'jobs');
  const coverage=TABLES.map(t=>data.get(t)!.coverage);
  const telemetry=telemetrySummary(data,scope,confirmedReceipts);
  const {receiptsByPlacement,...publicTelemetry}=telemetry;
  const count=(n:number,available:boolean,reason:string)=>observedCount(n,available,reason);
  return {schema:1,scope,startedAt,finishedAt:now().toISOString(),maxRowsPerTable:cap,stableSnapshot:false,coverageComplete:false,reportState:'incomplete_evidence' as const,coverage,
    funnel:{
      platformImpressions:unknown('Source platforms not reconciled into this canonical report'),
      platformClicks:unknown('Source platforms and first-party visits not joined'),
      visits:count(telemetry.stages.page_view.distinctSessions??0,telemetry.available,'Observed distinct opt-in landing sessions; no complete traffic denominator'),
      formStarts:count(telemetry.stages.form_start.distinctSessions??0,telemetry.available,'Observed distinct opt-in form-start sessions'),
      formFailures:count(telemetry.stages.form_invalid.events??0,telemetry.available,'Observed opt-in validation errors only; not all failures or abandonment'),
      formSubmitAttempts:count(telemetry.stages.form_submit.events??0,telemetry.available,'Observed opt-in submit hints, not durable receipts'),
      formQueued:count(telemetry.stages.form_queued.events??0,telemetry.available,'Observed opt-in queued hints'),
      clientConfirmedReceipts:count(telemetry.stages.form_confirmed.events??0,telemetry.available,'Observed opt-in confirmation hints; canonical receipts counted separately'),
      recordedRequests:count(recorded,receiptRead,'Confirmed canonical receipt rows, not all traffic or submissions'),
      confirmedProviderReceipts:scope==='production'?count(providerConfirmed,receiptRead,'Verified provider-confirmed canonical receipt rows'):unknown('No outbound provider delivery for sandbox/nonproduction'),
      reviewOnlyRequests:count(reviewOnly,receiptRead,'Confirmed review-only canonical rows'),
      validatedSelections:count(validated,chainRead,'Validated routing only; not human qualification'),
      qualifiedInquiries:unknown('No authoritative human qualification evidence contract'),
      acceptedQuotes:count(quoteCount,quoteRead,'Operator-recorded acceptance, not separately verified customer signature'),
      bookings:count(bookingCount,bookingRead,'Complete canonical booked receipt/lead/opportunity/dispatch/job/quote chain'),
      checkoutStarts:unknown('Live service checkout not enrolled'),
      paidBookings:unknown('No reconciled live signed settlement/payment identity joined to booking'),
      collectedRevenue:unknown('No source-reconciled live receipt/settlement total'),
      directCosts:unknown('No verified fulfillment-cost ledger joined to job'),
      contributionProfit:unknown('Unknown verified payments, refunds, fees or direct costs')
    },
    telemetry:publicTelemetry,
    campaignHints:[...campaigns.values()].map(b=>({...b,corroboratedReceipts:telemetry.available&&receiptRead?(receiptsByPlacement.get(b.placement)??0):null,recordedRequests:receiptRead?b.recordedRequests:null,confirmedProviderReceipts:scope==='production'&&receiptRead?b.confirmedProviderReceipts:null,validatedSelections:chainRead?b.validatedSelections:null,operatorAcceptedQuotes:quoteRead?b.operatorAcceptedQuotes:null,chainConfirmedBookings:bookingRead?b.chainConfirmedBookings:null,clicks:null,paidBookings:null,verifiedRevenueCents:null,directCostCents:null,contributionProfitCents:null})),
    exceptions:{excludedTestReceipts:excludedTest,pendingReceipts:processing,legacyOrUnrecognizedReceipts:legacyOrUnrecognized,unreconciledReceiptsOrLinks:unreconciled,bookingChainHolds:bookingHold,unmatchedBookings},
    money:moneyCandidates(data,scope),
    limitations:['No point-in-time database snapshot; offset reads can shift during concurrent writes.','Per-table observed counts are bounded and are not exact full-period/source totals. Zero observed does not mean zero real-world conversions.','Campaign placements are narrow unverified UTM hints. Opt-in same-session receipt digest matching can corroborate canonical intake but cannot prove which platform generated a sale.','Source freshness means last observed canonical record and read time, not provider reconciliation or completeness watermark.','Signed test transactions are never represented as live collected revenue.','Full production analytics requires separately enrolled, authenticated, reconciled source, settlement and fulfillment-cost data.']};
}
