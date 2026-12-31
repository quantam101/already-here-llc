import { isPreviewIsolation, hasIsolatedPreviewStore, isPreviewFixtureEmail } from '@/lib/preview-isolation';
import { NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { isOperatorAuthorized } from '@/lib/internal-auth';
import { buildRevenueCommandProofDemos, buildRevenueIntakeProof, type RevenueIntakeInput } from '@/lib/revenue-command-intake';
import { getCanonicalStore, isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import { buildFollowUpRecord } from '@/lib/followups';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10;
const rateLimit = new Map<string, { count: number; resetAt: number }>();

const FIELD_LIMITS: Record<keyof RevenueIntakeInput, number> = {
  source: 120,
  sourceId: 120,
  channel: 20,
  fullName: 120,
  company: 160,
  domain: 160,
  email: 160,
  phone: 40,
  title: 240,
  body: 4000,
  location: 160,
  serviceType: 120,
  ticketNumber: 80,
  requestedDate: 10,
  requestedTime: 5,
  requestedWindow: 120,
  estimatedValueCents: 12,
  submittedAt: 30,
};

function getClientKey(request: Request): string {
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return forwardedFor || realIp || 'unknown';
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const current = rateLimit.get(key);
  if (!current || current.resetAt <= now) {
    rateLimit.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > RATE_LIMIT_MAX;
}

function asString(value: unknown, maxLength: number): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return s.length > maxLength ? s.slice(0, maxLength) : s;
}

function asNumber(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(parsed, 99_999_999_999));
}

function inputFromBody(body: Record<string, unknown>): RevenueIntakeInput {
  return {
    source: asString(body.source, FIELD_LIMITS.source) || 'api_revenue_command_intake',
    sourceId: asString(body.sourceId, FIELD_LIMITS.sourceId) || undefined,
    channel: (asString(body.channel, FIELD_LIMITS.channel) as RevenueIntakeInput['channel']) || 'unknown',
    fullName: asString(body.fullName, FIELD_LIMITS.fullName) || 'Unknown Contact',
    company: asString(body.company, FIELD_LIMITS.company) || 'Unknown Organization',
    domain: asString(body.domain, FIELD_LIMITS.domain) || undefined,
    email: asString(body.email, FIELD_LIMITS.email),
    phone: asString(body.phone, FIELD_LIMITS.phone),
    title: asString(body.title, FIELD_LIMITS.title) || asString(body.serviceType, FIELD_LIMITS.serviceType) || 'Revenue intake',
    body: asString(body.body, FIELD_LIMITS.body) || asString(body.message, FIELD_LIMITS.body) || 'No message provided.',
    location: asString(body.location || body.siteCity, FIELD_LIMITS.location),
    serviceType: asString(body.serviceType, FIELD_LIMITS.serviceType),
    ticketNumber: asString(body.ticketNumber, FIELD_LIMITS.ticketNumber),
    requestedWindow: asString(body.requestedWindow, FIELD_LIMITS.requestedWindow),
    estimatedValueCents: asNumber(body.estimatedValueCents),
    submittedAt: asString(body.submittedAt, FIELD_LIMITS.submittedAt) || undefined
  };
}

function validateInput(input: RevenueIntakeInput): string | null {
  if (!input.fullName || input.fullName.length < 2) return 'fullName is required';
  if (!input.title || input.title.length < 3) return 'title or serviceType is required';
  if (input.email && !input.email.includes('@')) return 'Invalid email';
  return null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get('demo') === 'all') {
    return NextResponse.json({ ok: true, demos: buildRevenueCommandProofDemos() });
  }

  const input = inputFromBody({
    source: url.searchParams.get('source') || 'api_revenue_command_intake_get',
    fullName: url.searchParams.get('fullName') || 'Smoke Test',
    company: url.searchParams.get('company') || 'Already Here LLC',
    email: url.searchParams.get('email') || 'smoke-test@alreadyherellc.com',
    title: url.searchParams.get('title') || 'Urgent same-day dispatch revenue opportunity by noon $500',
    body: url.searchParams.get('body') || 'Network smart hands dispatch proof request.',
    location: url.searchParams.get('location') || 'Phoenix, AZ',
    serviceType: url.searchParams.get('serviceType') || 'Technical field operations',
    estimatedValueCents: url.searchParams.get('estimatedValueCents') || 50000
  });

  const validationError = validateInput(input);
  if (validationError) {
    return NextResponse.json({ ok: false, error: validationError }, { status: 400 });
  }

  const proof = buildRevenueIntakeProof(input);
  return NextResponse.json(proof);
}

export async function POST(request: Request) {
  // Production writes require existing operator/internal auth. Public GET
  // remains read-only proof/demo; direct untrusted callers use /api/dispatch.
  if (process.env.NODE_ENV === 'production' && !isOperatorAuthorized(request)) {
    return NextResponse.json({ok:false,error:'Unauthorized'}, {status:401,headers:{'Cache-Control':'no-store'}});
  }
  const clientKey = getClientKey(request);
  if (isRateLimited(clientKey)) {
    return NextResponse.json({ ok: false, error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  const rawBody: unknown = await request.json().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody) ||
      Object.keys(rawBody).length === 0) {
    return NextResponse.json({ok:false,error:'Invalid intake body'}, {status:400});
  }
  const raw = rawBody as Record<string, unknown>;
  const declaredInput = inputFromBody(raw);
  if (isPreviewIsolation() && !hasIsolatedPreviewStore()) return NextResponse.json({ok:false,error:'Isolated preview store unavailable'},{status:503});
  if (isPreviewIsolation() && !isPreviewFixtureEmail(declaredInput.email ?? '')) return NextResponse.json({ok:false,error:'Preview accepts synthetic .invalid email addresses only.'},{status:400});
  const suppliedKey = request.headers.get('idempotency-key') || asString(raw.idempotencyKey,128);
  if ((process.env.NODE_ENV === 'production' || suppliedKey) && !/^[A-Za-z0-9_-]{16,128}$/.test(suppliedKey)) {
    return NextResponse.json({ok:false,error:'A valid Idempotency-Key (16–128 letters, digits, underscore, or hyphen) is required'}, {status:400});
  }
  const key = suppliedKey || randomUUID();
  const claimId = 'generic-intake-' + createHash('sha256').update(key).digest('hex');
  const claimTable = 'generic_intake_submission';
  const fingerprint = createHash('sha256').update(JSON.stringify(declaredInput)).digest('hex');
  // A generic-intake writer cannot manufacture website-dispatch provenance or
  // select an earlier record ID by supplying its timestamp. Caller source is
  // retained as an explicitly declared label, not trusted origin.
  let input = {...declaredInput,source:'api_revenue_command_intake',submittedAt:new Date().toISOString()};
  const validationError = validateInput(input);
  if (validationError) return NextResponse.json({ok:false,error:validationError}, {status:400});

  let store: ReturnType<typeof getCanonicalStore>;
  let prior: Record<string,unknown> | undefined;
  let claim: 'claimed'|'done'|'in_progress';
  const conflict=()=>NextResponse.json({ok:false,code:'submission_key_conflict',error:'Submission key belongs to a different intake or is unverified. Reconcile before retry.'},{status:409});
  const unavailable=()=>NextResponse.json({ok:false,error:'Intake persistence could not be confirmed; retry the same submission key'},{status:503});
  try {
    store = getCanonicalStore();
    if (process.env.NODE_ENV === 'production' && !isCanonicalStoreInstanceDurable(store)) {
      return NextResponse.json({ok:false,error:'Durable intake store unavailable'}, {status:503});
    }
    prior=await store.getRecord(claimTable,claimId);
    if(prior && prior.promotion_fingerprint!==fingerprint) return conflict();
    if(prior && (typeof prior.submitted_at!=='string'||!Number.isFinite(Date.parse(prior.submitted_at))))return conflict();
    if(prior)input={...input,submittedAt:String(prior.submitted_at)};
    claim=await store.claimEvent(claimTable,claimId,{promotion_fingerprint:fingerprint,submitted_at:input.submittedAt,source:'api_revenue_command_intake'},{leaseMs:5*60_000});
    if(claim==='in_progress') {
      const current=await store.getRecord(claimTable,claimId);
      if(current && current.promotion_fingerprint!==fingerprint)return conflict();
      return NextResponse.json({ok:false,error:'Intake is in progress; retry the same key'}, {status:409});
    }
    if(claim==='done') {
      prior=await store.getRecord(claimTable,claimId);
      if(!prior || prior.status!=='done')return unavailable();
      if(prior.promotion_fingerprint!==fingerprint)return conflict();
      if(typeof prior.submitted_at!=='string' || typeof prior.intake_id!=='string' || !['held_for_review','created','unconfirmed'].includes(String(prior.follow_up_status)))return unavailable();
      input={...input,submittedAt:prior.submitted_at};
      const proof=buildRevenueIntakeProof(input,claimId);
      const lead=proof.databaseReadyWrites.find(w=>w.table==='leads');
      if(lead)lead.record.declared_source=declaredInput.source;
      if(proof.intakeId!==prior.intake_id)return unavailable();
      if(!(await Promise.all(proof.databaseReadyWrites.map(w=>store.getRecord(w.table,w.id)))).every(Boolean))return unavailable();
      return NextResponse.json({...proof,writeResult:{ok:true,insertedIds:proof.databaseReadyWrites.map(w=>w.id),failed:[]},
        reviewRequired:proof.routingStatus==='needs_service_review'||proof.lane!=='Dispatch',followUpStatus:prior.follow_up_status,deduplicated:true},
        {headers:{'Cache-Control':'private, no-store'}});
    }
    // Confirm the claim's durable first-submitted timestamp before any graph
    // writes. A legacy interrupted claim with missing time must be reconciled.
    const claimed=await store.getRecord(claimTable,claimId);
    if(claimed?.status!=='processing'||claimed.promotion_fingerprint!==fingerprint||
      typeof claimed.submitted_at!=='string'||!Number.isFinite(Date.parse(claimed.submitted_at)))return unavailable();
    input={...input,submittedAt:claimed.submitted_at};
    // A lease may have been reclaimed after our initial read. Preserve any
    // existing graph fields on every resumed attempt, including that race.
    if(!prior&&Number(claimed.attempts)>1)prior=claimed;
  } catch { return unavailable(); }

  // Keep the original time and IDs stable across lease reclamation. The route
  // has no provider effects and a partial write can only rewrite these IDs.
  const proof = buildRevenueIntakeProof(input,claimId);
  const lead=proof.databaseReadyWrites.find(w=>w.table==='leads');
  if(lead)lead.record.declared_source=declaredInput.source;
  let writeResult: Awaited<ReturnType<typeof store.executeWrites>>;
  try {
    // A resumed partially persisted submission preserves any existing review or
    // operator changes; only missing records are restored under stable IDs.
    const missing = prior ? (await Promise.all(proof.databaseReadyWrites.map(async write =>
      await store.getRecord(write.table,write.id) ? null : write))).filter(write=>write!==null) : proof.databaseReadyWrites;
    writeResult=missing.length ? await store.executeWrites(missing) : {ok:true,insertedIds:[],failed:[]};
    if(!writeResult.ok)return unavailable();
    if(!(await Promise.all(proof.databaseReadyWrites.map(w=>store.getRecord(w.table,w.id)))).every(Boolean))return unavailable();
  } catch { return unavailable(); }

  const reviewOnly = proof.routingStatus === 'needs_service_review' || proof.lane !== 'Dispatch';
  let followUpStatus: 'held_for_review' | 'created' | 'unconfirmed' = reviewOnly ? 'held_for_review' : 'unconfirmed';
  // Do not stage even an open follow-up for an uncertain/non-IT service until
  // the owner confirms the lane. A follow-up storage failure does not negate
  // the already confirmed intake write.
  if (!reviewOnly) {
    try {
      const organizationId = proof.databaseReadyWrites.find(w => w.table === 'organizations')?.id;
      const contactId = proof.databaseReadyWrites.find(w => w.table === 'contacts')?.id;
      const opportunityId = proof.databaseReadyWrites.find(w => w.table === 'opportunities')?.id;
      if (organizationId) {
        const followUp = buildFollowUpRecord({
          source: input.source, sourceId: input.sourceId, organizationId, contactId,
          relatedRecordType: 'opportunity', relatedRecordId: opportunityId, lane: 'revenue_command',
          purpose: `Follow up on ${input.title || input.serviceType || 'revenue intake'} from ${input.company}`,
          channel: input.channel, offer: input.serviceType, status:'open',
          createdAt:input.submittedAt,dueAt:new Date(Date.parse(input.submittedAt)+24*60*60*1000).toISOString()
        });
        const existing=prior ? await store.getRecord(followUp.table,followUp.id) : undefined;
        if(existing) followUpStatus='created';
        else {
          const followUpWrite = await store.executeWrites([followUp]);
          followUpStatus = followUpWrite.ok && await store.getRecord(followUp.table,followUp.id) ? 'created' : 'unconfirmed';
        }
      }
    } catch { /* Intake confirmed, follow-up not confirmed. */ }
  }
  try {
    const receipt=await store.executeWrites([{table:claimTable,id:claimId,action:'upsert',record:{
      status:'done',promotion_fingerprint:fingerprint,submitted_at:input.submittedAt,intake_id:proof.intakeId,follow_up_status:followUpStatus
    }}]);
    if(!receipt.ok)return unavailable();
    const confirmed=await store.getRecord(claimTable,claimId);
    if(confirmed?.status!=='done'||confirmed.promotion_fingerprint!==fingerprint||confirmed.submitted_at!==input.submittedAt||confirmed.intake_id!==proof.intakeId||confirmed.follow_up_status!==followUpStatus)return unavailable();
  } catch { return unavailable(); }
  return NextResponse.json({...proof,writeResult,reviewRequired:reviewOnly,followUpStatus},
    {headers:{'Cache-Control':'private, no-store'}});
}
