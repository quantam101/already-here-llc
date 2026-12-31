import { isPreviewIsolation, hasIsolatedPreviewStore, isPreviewFixtureEmail } from '@/lib/preview-isolation';
import { createHash, randomUUID } from 'crypto';
import { after, NextResponse } from 'next/server.js';
import { buildRevenueIntakeProof, validatedServiceLane } from '@/lib/revenue-command-intake';
import { getCanonicalStore } from '@/lib/canonical-store';
import { triageDispatchRequest } from '@/lib/dispatch-triage';
import { getRedis } from '@/lib/redis';
import { isCanonicalStoreDurable, isCanonicalStoreInstanceDurable } from '@/lib/canonical-store';
import { buildPhoenixRfqConversionEvent } from '@/lib/phoenix-rfq-conversion';
import { readDispatchCampaign, writeDispatchCampaign } from '@/lib/dispatch-campaign-attribution';

export const runtime = 'nodejs';

const acceptedFileTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxFileSize = 10 * 1024 * 1024;
const dispatchFromEmail = 'Dispatch <dispatch@alreadyherellc.com>';
const dispatchAddress = 'dispatch@alreadyherellc.com';

const maxFieldLengths: Record<string, number> = {
  fullName: 120,
  company: 160,
  email: 160,
  phone: 40,
  siteCity: 120,
  siteZip: 20,
  serviceType: 120,
  requestedDate: 40,
  requestedTime: 40,
  requestedWindow: 160,
  ticketNumber: 120,
  message: 3000
};

const requiredFields = ['fullName', 'company', 'email', 'siteCity', 'serviceType', 'message'];
const idempotencyTable = 'dispatch_submission';
const idempotencyLeaseMs = 5 * 60_000;
const idempotencyKeyPattern = /^[A-Za-z0-9]{26,40}$/;
const rateLimitWindowMs = 60_000;
const rateLimitMax = 5;
const rateLimit = new Map<string, { count: number; resetAt: number }>();

type ResendAttachment = { filename: string; content: string };

function generateDispatchId(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `AH-${stamp}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function getClientKey(request: Request): string {
  // Only trust the proxy-owned connecting IP, not client-supplied forwarded chains.
  const header = (process.env.TRUSTED_IP_HEADER || 'x-real-ip').toLowerCase();
  return request.headers.get(header)?.trim() || 'unknown';
}

async function isRateLimited(key: string): Promise<boolean> {
  const redis = getRedis();
  if (process.env.NODE_ENV === 'production' && !redis) throw new Error('Shared rate limiter is not configured');
  if (redis) {
    const bucket = Math.floor(Date.now() / rateLimitWindowMs);
    const redisKey = `${isPreviewIsolation() ? process.env.CANONICAL_REDIS_PREFIX + ':' : ''}dispatch:rate:${bucket}:${key}`;
    const [count] = await redis.multi().incr(redisKey).expire(redisKey, 120).exec<[number, number]>();
    return count > rateLimitMax;
  }
  const now = Date.now();
  const current = rateLimit.get(key);
  if (!current || current.resetAt <= now) {
    rateLimit.set(key, { count: 1, resetAt: now + rateLimitWindowMs });
    return false;
  }
  current.count += 1;
  return current.count > rateLimitMax;
}

function asCleanString(formData: FormData, field: string): string {
  const value = formData.get(field);
  return typeof value === 'string' ? value.trim() : '';
}

// Fingerprint the normalized complete submission, including optional attachment
// bytes. Empty file controls and absent optional fields are equivalent on replay.
async function submissionFingerprint(formData: FormData): Promise<string> {
  const fields: Array<[string, string | { name: string; type: string; bytes: string }]> = [];
  for (const [name, value] of formData.entries()) {
    if (name === 'idempotencyKey') continue;
    if (typeof value === 'string') {
      if (value.trim()) fields.push([name, value.trim()]);
    } else if (value.size > 0) {
      fields.push([name, { name: value.name, type: value.type,
        bytes: createHash('sha256').update(Buffer.from(await value.arrayBuffer())).digest('hex') }]);
    }
  }
  fields.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'dispatch-attachment';
}

function getAttachmentFile(formData: FormData): File | null {
  const attachment = formData.get('attachment');
  return attachment instanceof File && attachment.size > 0 ? attachment : null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getScheduleSummary(formData: FormData): string {
  const requestedDate = asCleanString(formData, 'requestedDate');
  const requestedTime = asCleanString(formData, 'requestedTime');
  const requestedWindow = asCleanString(formData, 'requestedWindow');
  return [requestedDate, requestedTime, requestedWindow].filter(Boolean).join(' · ') || 'Not specified';
}

function validateFormData(formData: FormData): string | null {
  if (asCleanString(formData, 'website')) return 'Submission rejected.';

  for (const field of requiredFields) {
    if (!asCleanString(formData, field)) return `Missing required field: ${field}`;
  }

  for (const [field, maxLength] of Object.entries(maxFieldLengths)) {
    if (asCleanString(formData, field).length > maxLength) return `${field} is too long.`;
  }

  const requestedDate = asCleanString(formData, 'requestedDate');
  const requestedTime = asCleanString(formData, 'requestedTime');
  if (requestedDate && (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(requestedDate) || !Number.isFinite(Date.parse(requestedDate)) || new Date(requestedDate).toISOString().slice(0, 10) !== requestedDate)) {
    return 'Invalid requested date.';
  }
  if (requestedTime && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(requestedTime)) return 'Invalid requested time.';

  const email = asCleanString(formData, 'email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Invalid email address.';

  if (formData.getAll('serviceType').length !== 1) return 'Select exactly one service type.';
  if ([...new Set(formData.keys())].some(key => formData.getAll(key).length !== 1)) return 'Duplicate submission fields are not permitted.';
  const attachment = getAttachmentFile(formData);
  if (attachment) {
    if (validatedServiceLane(asCleanString(formData, 'serviceType')) !== 'Dispatch') return 'Attachments require a confirmed IT service; submit text for review without the attachment and keep your original file.';
    if (!acceptedFileTypes.includes(attachment.type)) return 'Attachment must be PDF, JPG, or PNG.';
    if (attachment.size > maxFileSize) return 'Attachment must be 10 MB or smaller.';
  }

  return null;
}

function buildDispatchTriage(formData: FormData) {
  return triageDispatchRequest({
    priority: asCleanString(formData, 'priority'),
    serviceType: asCleanString(formData, 'serviceType'),
    message: asCleanString(formData, 'message'),
    siteCount: asCleanString(formData, 'siteCount'),
    travelLikely: asCleanString(formData, 'travelLikely'),
    bridgeDetails: asCleanString(formData, 'bridgeDetails')
  });
}

function buildDispatchRecord(dispatchId: string, formData: FormData) {
  const attachment = getAttachmentFile(formData);
  return {
    dispatchId,
    status: 'received',
    triage: buildDispatchTriage(formData),
    source: 'website_dispatch_form',
    campaignAttribution: readDispatchCampaign(formData),
    submittedAt: new Date().toISOString(),
    fullName: asCleanString(formData, 'fullName'),
    company: asCleanString(formData, 'company'),
    email: asCleanString(formData, 'email'),
    phone: asCleanString(formData, 'phone'),
    siteCity: asCleanString(formData, 'siteCity'),
    siteZip: asCleanString(formData, 'siteZip'),
    serviceType: asCleanString(formData, 'serviceType'),
    requestedDate: asCleanString(formData, 'requestedDate'),
    requestedTime: asCleanString(formData, 'requestedTime'),
    requestedWindow: asCleanString(formData, 'requestedWindow'),
    scheduleSummary: getScheduleSummary(formData),
    ticketNumber: asCleanString(formData, 'ticketNumber'),
    message: asCleanString(formData, 'message'),
    attachment: attachment ? {
      received: true,
      filename: sanitizeFilename(attachment.name),
      mimeType: attachment.type,
      sizeBytes: attachment.size,
      sizeDisplay: formatBytes(attachment.size),
      delivery: 'attached_to_dispatch_email'
    } : {
      received: false,
      delivery: 'none'
    }
  };
}

function buildRevenueSpineProof(dispatchId: string, formData: FormData, dedupeKey?: string) {
  const serviceType = asCleanString(formData, 'serviceType');
  const siteCity = asCleanString(formData, 'siteCity');
  return buildRevenueIntakeProof({
    source: 'website_dispatch_form',
    fullName: asCleanString(formData, 'fullName'),
    company: asCleanString(formData, 'company'),
    email: asCleanString(formData, 'email'),
    phone: asCleanString(formData, 'phone'),
    title: `[${dispatchId}] ${serviceType} — ${siteCity}`,
    body: asCleanString(formData, 'message'),
    location: [siteCity, asCleanString(formData, 'siteZip')].filter(Boolean).join(' '),
    serviceType,
    ticketNumber: asCleanString(formData, 'ticketNumber'),
    requestedDate: asCleanString(formData, 'requestedDate') || undefined,
    requestedTime: asCleanString(formData, 'requestedTime') || undefined,
    requestedWindow: asCleanString(formData, 'requestedWindow') || undefined,
    estimatedValueCents: asCleanString(formData, 'message').includes('$500') ? 50000 : 0
  }, dedupeKey, readDispatchCampaign(formData));
}

async function buildAttachments(formData: FormData, dispatchId: string): Promise<ResendAttachment[]> {
  const attachments: ResendAttachment[] = [];
  const attachment = getAttachmentFile(formData);

  if (attachment) {
    const buffer = Buffer.from(await attachment.arrayBuffer());
    attachments.push({ filename: sanitizeFilename(attachment.name), content: buffer.toString('base64') });
  }

  const record = buildDispatchRecord(dispatchId, formData);
  attachments.push({
    filename: `${dispatchId}-dispatch-record.json`,
    content: Buffer.from(JSON.stringify(record, null, 2)).toString('base64')
  });

  return attachments;
}

function renderRows(rows: Array<[string, string]>): string {
  return rows
    .map(([label, value]) => `<tr><td style="padding:7px 12px;font-weight:700;color:#071B34;vertical-align:top;width:38%">${escapeHtml(label)}</td><td style="padding:7px 12px;color:#334155;white-space:pre-wrap">${escapeHtml(value || '—')}</td></tr>`)
    .join('');
}

function getDispatchRows(formData: FormData, dispatchId: string): Array<[string, string]> {
  const attachment = getAttachmentFile(formData);
  return [
    ['Dispatch ID', dispatchId],
    ['Campaign hint (unverified)', readDispatchCampaign(formData)?.utm_content ?? ''],
    ['Record location', 'Dispatch mailbox email + attached JSON dispatch record'],
    ['Full name', asCleanString(formData, 'fullName')],
    ['Company', asCleanString(formData, 'company')],
    ['Email', asCleanString(formData, 'email')],
    ['Phone', asCleanString(formData, 'phone')],
    ['Site city', asCleanString(formData, 'siteCity')],
    ['Site ZIP', asCleanString(formData, 'siteZip')],
    ['Service type', asCleanString(formData, 'serviceType')],
    ['Requested schedule', getScheduleSummary(formData)],
    ['Ticket / work order', asCleanString(formData, 'ticketNumber')],
    ['Triage', (() => { const t = buildDispatchTriage(formData); return `${t.primaryLane} — urgency ${t.urgencyScore}, risk ${t.riskScore}. ${t.nextStep}`; })()],
    ['Attachment', attachment ? `${sanitizeFilename(attachment.name)} (${formatBytes(attachment.size)})` : 'No attachment received'],
    ['Scope / notes', asCleanString(formData, 'message')]
  ];
}

function emailShell(title: string, subtitle: string, body: string): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;background:#fff;border:1px solid #DDE5EF;border-radius:14px;overflow:hidden">
      <div style="background:#071B34;padding:24px 32px">
        <p style="margin:0;color:#fff;font-size:20px;font-weight:800;line-height:1.25">${escapeHtml(title)}</p>
        <p style="margin:8px 0 0;color:rgba(255,255,255,0.72);font-size:13px">${escapeHtml(subtitle)}</p>
      </div>
      <div style="padding:24px 32px">${body}</div>
      <div style="padding:16px 32px;background:#F8FAFC;border-top:1px solid #DDE5EF">
        <p style="margin:0;font-size:12px;color:#64748B">Already Here LLC · ${dispatchAddress}</p>
      </div>
    </div>`;
}

function buildDispatchHtml(formData: FormData, dispatchId: string): string {
  const submittedAt = new Date().toLocaleString('en-US', { timeZone: 'America/Phoenix' });
  return emailShell(`New Dispatch Request — ${dispatchId}`, `${submittedAt} MST`, `<table style="width:100%;border-collapse:collapse;font-size:14px">${renderRows(getDispatchRows(formData, dispatchId))}</table>`);
}

function buildRequesterReceiptHtml(formData: FormData, dispatchId: string): string {
  const attachment = getAttachmentFile(formData);
  const rows: Array<[string, string]> = [
    ['Dispatch ID', dispatchId],
    ['Company', asCleanString(formData, 'company')],
    ['Site city', asCleanString(formData, 'siteCity')],
    ['Service type', asCleanString(formData, 'serviceType')],
    ['Requested schedule', getScheduleSummary(formData)],
    ['Ticket / work order', asCleanString(formData, 'ticketNumber')],
    ['Attachment status', attachment ? `Received: ${sanitizeFilename(attachment.name)} (${formatBytes(attachment.size)})` : 'No attachment received']
  ];

  const body = `
    <p style="margin:0 0 14px;color:#334155;font-size:15px;line-height:1.6">Thank you. Already Here LLC received your dispatch request and queued it for review.</p>
    <p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:1.6">This receipt confirms submission only. A dispatch is not scheduled until scope, location, timing, and coverage are reviewed and confirmed by Already Here LLC.</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:12px">${renderRows(rows)}</table>
    <p style="margin:20px 0 0;color:#334155;font-size:14px;line-height:1.6">For urgent updates, reply to this email and include Dispatch ID ${escapeHtml(dispatchId)}, or contact ${dispatchAddress}.</p>`;

  return emailShell('Dispatch Request Received', `Already Here LLC receipt confirmation — ${dispatchId}`, body);
}

class DefinitiveDispatchRejection extends Error {}
async function sendResendEmail(payload: Record<string, unknown>, key: string): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY!;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload), cache: 'no-store', redirect: 'error'
  });

  if (!res.ok) {
    if ([400,401,403,404,422].includes(res.status)) throw new DefinitiveDispatchRejection('Resend definitively rejected dispatch email.');
    throw new Error('Resend outcome uncertain; manual reconciliation required.');
  }
  const data = await res.json().catch(() => ({} as {id?: string}));
  if (typeof data.id !== 'string' || !data.id.trim()) throw new Error('Resend returned no confirmed receipt ID.');
  return data.id;
}

async function sendViaResend(formData: FormData, dispatchId: string): Promise<{receipt:string;requesterReceiptConfirmed:boolean}> {
  const to = process.env.DISPATCH_TO_EMAIL!;
  const requesterEmail = asCleanString(formData, 'email');
  const serviceType = asCleanString(formData, 'serviceType');
  const siteCity = asCleanString(formData, 'siteCity');
  const company = asCleanString(formData, 'company');
  const attachments = await buildAttachments(formData, dispatchId);

  const resendEmailId = await sendResendEmail({
    from: dispatchFromEmail,
    to: [to],
    subject: `[${dispatchId}] Dispatch: ${serviceType} — ${siteCity} — ${company}`,
    html: buildDispatchHtml(formData, dispatchId),
    attachments,
    reply_to: requesterEmail
  }, `dispatch-inbox/${dispatchId}`);

  // Primary dispatch accepted; requester mail cannot trigger another inbox send or fallback.
  let requesterReceiptConfirmed = false;
  try { await sendResendEmail({
    from: dispatchFromEmail,
    to: [requesterEmail],
    subject: `Dispatch request received — ${dispatchId}`,
    html: buildRequesterReceiptHtml(formData, dispatchId),
    reply_to: dispatchAddress
  }, `dispatch-requester/${dispatchId}`); requesterReceiptConfirmed=true; } catch { /* independent requester receipt unresolved, not primary failure */ }
  return {receipt:resendEmailId, requesterReceiptConfirmed};
}

/**
 * An accepted attributed RFQ is a lead-to-RFQ conversion, not a contract,
 * invoice, appointment, or payment. It stops a pending opt-in nurture series.
 * Delivery failures are logged for reconciliation and never fail the RFQ.
 */
async function stopPhoenixNurtureAfterAcceptedRfq(formData: FormData, dispatchId: string): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const event = buildPhoenixRfqConversionEvent({
    serviceType: asCleanString(formData, 'serviceType'),
    message: asCleanString(formData, 'message'),
    email: asCleanString(formData, 'email'),
    dispatchId
  });
  if (!event) return false;
  try {
    const response = await fetch('https://api.resend.com/events/send', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'phoenix-rfq-conversion/' + dispatchId
      },
      body: JSON.stringify(event),
      cache: 'no-store'
    });
    if (!response.ok) {
      console.warn('[phoenix-rfq] nurture stop event rejected', { dispatchId, status: response.status });
    }
    return response.ok;
  } catch {
    console.warn('[phoenix-rfq] nurture stop event request failed', { dispatchId });
    return false;
  }
}

async function sendViaFormspree(formData: FormData, dispatchId: string): Promise<void> {
  const endpoint = process.env.FORMSPREE_ENDPOINT!;
  formData.set('dispatchId', dispatchId);
  formData.set('recordLocation', 'Formspree submission payload');
  const res = await fetch(endpoint, { method: 'POST', headers: { Accept: 'application/json' }, body: formData, cache: 'no-store', redirect:'error' });
  if (!res.ok) {
    throw new Error('Formspree did not confirm the submission.');
  }
  const result=await res.json().catch(()=>null);
  // Formspree official JS client recognizes a success body by nonempty 'next'.
  // Do not follow it or treat stripe challenges, error bodies, or bare 2xx as acceptance.
  if(!result || typeof result.next!=='string' || !result.next.trim() || result.error || result.errors || result.stripe)throw new Error('Formspree receipt unconfirmed.');
}

type DispatchDelivery = {
  delivery: 'resend' | 'formspree';
  resendEmailId: string | null;
  failoverUsed: boolean;
  providerErrors: string[];
  requesterReceiptConfirmed?: boolean;
};

async function deliverDispatch(formData: FormData, dispatchId: string, hasResend: boolean, hasFormspree: boolean): Promise<DispatchDelivery> {
  const providerErrors: string[]=[];
  if (hasResend) {
    try { const sent=await sendViaResend(formData,dispatchId); return {delivery:'resend',resendEmailId:sent.receipt,requesterReceiptConfirmed:sent.requesterReceiptConfirmed,failoverUsed:false,providerErrors}; }
    catch(error){ if (!(error instanceof DefinitiveDispatchRejection)) throw error; providerErrors.push('Resend definitively rejected dispatch.'); }
  }
  if(hasFormspree){await sendViaFormspree(formData,dispatchId);return {delivery:'formspree',resendEmailId:null,failoverUsed:hasResend,providerErrors};}
  throw new Error('No dispatch delivery receipt confirmed.');
}

export async function POST(request: Request) {
  const previewOnly = isPreviewIsolation();
  if (previewOnly && !hasIsolatedPreviewStore()) return NextResponse.json({message:'Isolated preview store unavailable.'},{status:503});
  const clientKey = getClientKey(request);
  if (process.env.NODE_ENV === 'production' && clientKey === 'unknown') {
    return NextResponse.json({ message: 'Dispatch protection is temporarily unavailable.' }, { status: 503 });
  }
  try {
    if (await isRateLimited(clientKey)) return NextResponse.json({ message: 'Too many submissions. Try again later.' }, { status: 429, headers: { 'Retry-After': String(rateLimitWindowMs / 1000) } });
  } catch {
    return NextResponse.json({ message: 'Dispatch protection is temporarily unavailable.' }, { status: 503 });
  }

  const formData = await request.formData();
  // Revalidate untrusted browser fields and strip unknown/duplicate values before any provider or persistence.
  const campaignAttribution = readDispatchCampaign(formData);
  writeDispatchCampaign(formData, campaignAttribution);
  const validationError = validateFormData(formData);
  if (validationError) return NextResponse.json({ message: validationError }, { status: 400 });
  if (previewOnly && !isPreviewFixtureEmail(asCleanString(formData,'email'))) return NextResponse.json({message:'Preview accepts synthetic .invalid email addresses only.'},{status:400});
  if (previewOnly && getAttachmentFile(formData)) return NextResponse.json({message:'Preview does not accept attachments.'},{status:400});

  const url = new URL(request.url);
  const localProofMode = process.env.NODE_ENV !== 'production' && (request.headers.get('x-ah-local-proof') === 'true' || url.searchParams.get('mode') === 'local-proof');
  const hasResend = !previewOnly && !!process.env.RESEND_API_KEY && !!process.env.DISPATCH_TO_EMAIL;
  const hasFormspree = !previewOnly && !!process.env.FORMSPREE_ENDPOINT;
  const rawIdempotencyKey = asCleanString(formData, 'idempotencyKey');
  const idempotencyKey = idempotencyKeyPattern.test(rawIdempotencyKey) ? rawIdempotencyKey : '';
  const dispatchId = idempotencyKey ? `AH-${idempotencyKey}` : generateDispatchId();
  const triage = buildDispatchTriage(formData);
  const revenueSpine = buildRevenueSpineProof(dispatchId, formData, idempotencyKey || undefined);
  const reviewOnly = revenueSpine.lane !== 'Dispatch';
  if ((previewOnly || reviewOnly || !localProofMode) && !idempotencyKey) return NextResponse.json({ message: 'A valid submission key is required. Refresh and retry.' }, { status: 400 });
  if (process.env.NODE_ENV === 'production' && !isCanonicalStoreDurable()) {
    return NextResponse.json({ message: 'Durable dispatch intake is unavailable.', dispatchId }, { status: 503 });
  }

  // Exactly-once intake: the client mints an idempotency key per submission
  // intent and replays resend it verbatim. A key already 'done' returns its
  // original result instead of creating a second dispatch/email.
  let store: ReturnType<typeof getCanonicalStore>;
  try { store = getCanonicalStore(); } catch { return NextResponse.json({message:'Durable dispatch intake is unavailable.',dispatchId},{status:503}); }
  if (process.env.NODE_ENV === 'production' && !isCanonicalStoreInstanceDurable(store)) {
    return NextResponse.json({ message: 'Durable dispatch intake is unavailable.', dispatchId }, { status: 503 });
  }
  const fingerprint = idempotencyKey ? await submissionFingerprint(formData) : null;
  const conflict = () => NextResponse.json({ code: 'submission_key_conflict', message: 'Submission key is bound to another or unverified prior request. Contact dispatch for reconciliation; do not blindly resubmit.' }, { status: 409 });
  const reconciliationHold = () => NextResponse.json({code:'submission_key_conflict', dispatchId, message:'Prior delivery could not be confirmed. Keep this reference and contact dispatch; do not resubmit.'},{status:409});
  const deduplicatedResponse = (prior: Record<string, unknown>) => NextResponse.json({
    ok: true,
    deduplicated: true,
    dispatchId: typeof prior?.dispatch_id === 'string' ? prior.dispatch_id : dispatchId,
    message: 'Submission already received.',
    delivery: prior?.delivery,
    requesterReceiptConfirmed: prior?.requester_receipt_confirmed ?? null,
    reviewRequired: prior?.delivery === 'canonical_review_only' || prior?.delivery === 'preview_canonical_only',
    previewOnly: prior?.delivery === 'preview_canonical_only',
    ...(prior?.delivery === 'preview_canonical_only' ? { persistedExternally: false } : {})
  });
  let idempotencyClaimed = false;
  if (idempotencyKey) {
    let claim: 'claimed' | 'done' | 'in_progress';
    try {
      const existing = await store.getRecord(idempotencyTable, idempotencyKey);
      if (existing && existing.promotion_fingerprint !== fingerprint) return conflict();
      if(existing && existing.status==='processing' && !reviewOnly && !localProofMode && existing.source!=='dispatch_v2')return reconciliationHold();
      claim = await store.claimEvent(idempotencyTable, idempotencyKey, { created_at: new Date().toISOString(), source: 'dispatch_v2', promotion_fingerprint: fingerprint }, { leaseMs: idempotencyLeaseMs });
    } catch {
      // Fail closed: without the atomic claim there is no dedupe guarantee —
      // every fallback (read-then-proceed, best-effort marker) opens a race
      // that can double-deliver or strand the key. A 503 tells the client
      // to retry once the store is healthy.
      return NextResponse.json({ message: 'Submission check temporarily unavailable — please retry.' }, { status: 503 });
    }
    if (claim === 'done') {
      const prior = await store.getRecord(idempotencyTable, idempotencyKey).catch(() => undefined);
      if (!prior) return NextResponse.json({ message: 'Receipt temporarily unavailable. Retry with the same key.' }, { status: 503 });
      if (prior.promotion_fingerprint !== fingerprint) return conflict();
      if(prior.dispatch_id!==dispatchId || !['resend','formspree','canonical_review_only',...(localProofMode?['local_proof_only']:[]),...(previewOnly?['preview_canonical_only']:[])].includes(String(prior.delivery)))return reconciliationHold();
      if(previewOnly && prior.delivery!=='preview_canonical_only')return reconciliationHold();
      if(prior.delivery==='resend' && (typeof prior.provider_receipt!=='string' || !prior.provider_receipt.trim() || prior.provider_confirmed!==true))return reconciliationHold();
      if(prior.delivery==='formspree' && prior.provider_confirmed!==true)return reconciliationHold();
      return deduplicatedResponse(prior);
    }
    if (claim === 'in_progress') {
      const existing = await store.getRecord(idempotencyTable, idempotencyKey).catch(() => undefined);
      if (existing && existing.promotion_fingerprint !== fingerprint) return conflict();
      return NextResponse.json({ message: 'Identical submission is already being processed.' }, { status: 409 });
    }
    idempotencyClaimed = true;
  }

  const settleIdempotencyKey = async (record: Record<string, unknown>) => {
    // Bind the durable submission receipt to the exact canonical intake chain, not a caller-controlled title.
    const leadId = revenueSpine.databaseReadyWrites.find(write => write.table === 'leads')?.id;
    const opportunityId = revenueSpine.databaseReadyWrites.find(write => write.table === 'opportunities')?.id;
    const canonicalDispatchId = revenueSpine.databaseReadyWrites.find(write => write.table === 'dispatches')?.id;
    const boundRecord: Record<string,unknown> = { ...record, promotion_fingerprint: fingerprint, source: 'dispatch_v2', campaign_attribution: campaignAttribution ?? null, lead_id: leadId ?? null, opportunity_id: opportunityId ?? null, canonical_dispatch_id: canonicalDispatchId ?? null };

    // A terminal write that fails leaves the key in 'processing', so a replay
    // would reclaim it after the lease and deliver again — retry before giving up.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await store.executeWrites([{
        table: idempotencyTable,
        id: idempotencyKey,
        action: 'upsert',
        record: boundRecord
      }]).catch(() => null);
      if(result?.ok){const persisted=await store.getRecord(idempotencyTable,idempotencyKey).catch(()=>undefined);if(persisted && Object.entries(boundRecord).every(([key,value])=>JSON.stringify(persisted[key])===JSON.stringify(value)))return true;}
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return false;
  };

  // Never rewrite a possibly delivered intake during recovery. The guard is
  // independent of receipt settlement and uses a distinct globally unique ID.
  const providerIntentId = `provider-${idempotencyKey}`;
  if (!reviewOnly && !localProofMode && !previewOnly) {
    try {
      if (await store.getRecord('dispatch_provider_intent', providerIntentId)) return reconciliationHold();
    } catch { return NextResponse.json({message:'Dispatch reservation unavailable.'},{status:503}); }
  }
  const writeResult = await store.executeWrites(revenueSpine.databaseReadyWrites);
  if (!writeResult.ok) return NextResponse.json({ message: 'Dispatch intake could not be recorded.', dispatchId }, { status: 503 });

  if (previewOnly) {
    // No provider branch, nurture, external notification, or live dispatch receipt.
    // The actual classification and canonical graph still use the isolated store.
    const confirmed = (await Promise.all(revenueSpine.databaseReadyWrites.map(w=>store.getRecord(w.table,w.id).catch(()=>undefined)))).every(Boolean);
    if (!confirmed) return NextResponse.json({message:'Preview graph receipt unconfirmed.',dispatchId},{status:503});
    const settled = await settleIdempotencyKey({status:'done',dispatch_id:dispatchId,delivery:'preview_canonical_only',completed_at:new Date().toISOString()});
    if (!settled) return NextResponse.json({message:'Preview receipt unconfirmed.',dispatchId},{status:503});
    return NextResponse.json({ok:true,dispatchId,delivery:'preview_canonical_only',previewOnly:true,reviewRequired:true,
      persistedExternally:false,recordLocation:'isolated_preview_canonical_store',message:'Synthetic preview record saved. No external delivery or technician dispatch.'});
  }

  if (reviewOnly) {
    // Existing canonical review record only. Never call dispatch delivery, nurture
    // conversion, Formspree or downstream notification for review-only requests.
    const settled = await settleIdempotencyKey({
      status: 'done', dispatch_id: dispatchId, delivery: 'canonical_review_only',
      completed_at: new Date().toISOString()
    });
    if (!settled) return NextResponse.json({ message: 'Review receipt not confirmed. Retry with the same key.' }, { status: 503 });
    return NextResponse.json({
      ok: true, dispatchId, delivery: 'canonical_review_only',
      recordLocation: 'canonical_service_review', reviewRequired: true,
      persistedExternally: false, message: 'Request saved for service review. No technician has been dispatched.'
    });
  }

  if (!localProofMode && !hasResend && !hasFormspree) {
    return NextResponse.json({ message: 'Dispatch delivery is unavailable. Contact dispatch@alreadyherellc.com directly.', dispatchId }, { status: 503 });
  }

  if (localProofMode) {
    if (idempotencyClaimed) {
      if(!await settleIdempotencyKey({ status: 'done', dispatch_id: dispatchId, delivery: 'local_proof_only', completed_at: new Date().toISOString() }))return NextResponse.json({message:'Proof receipt unavailable.'},{status:503});
    }
    return NextResponse.json({
      ok: true,
      dispatchId,
      recordLocation: 'revenue_command_spine_local_proof',
      delivery: 'local_proof_only',
      persistedExternally: false,
      triage,
      revenueSpine
    });
  }

  // Permanently reserve the external delivery attempt before any provider call.
  // Never reclaim after an uncertain send, including after process restart.
  try {
    const intent=await store.claimEvent('dispatch_provider_intent',providerIntentId,{source:'dispatch_v2',promotion_fingerprint:fingerprint},{leaseMs:Number.MAX_SAFE_INTEGER});
    if(intent!=='claimed')return reconciliationHold();
    const persisted=await store.getRecord('dispatch_provider_intent',providerIntentId);
    if(persisted?.status!=='processing'||persisted?.promotion_fingerprint!==fingerprint)return NextResponse.json({message:'Dispatch reservation not confirmed.'},{status:503});
  } catch { return NextResponse.json({message:'Dispatch reservation unavailable.'},{status:503}); }
  try {
    const delivery = await deliverDispatch(formData, dispatchId, hasResend, hasFormspree);
    if(!await settleIdempotencyKey({status:'done',dispatch_id:dispatchId,delivery:delivery.delivery,provider_receipt:delivery.resendEmailId,provider_confirmed:true,requester_receipt_confirmed:delivery.requesterReceiptConfirmed??null,completed_at:new Date().toISOString()}))return reconciliationHold();

    // Only a successfully delivered RFQ can advance an attributed lead.
    // This request cannot book a job or move an invoice to paid.
    const nurtureStopSent = await stopPhoenixNurtureAfterAcceptedRfq(formData, dispatchId);

    try {
      after(async () => {
        const { notifyDispatch } = await import('@/lib/profitengine');
        await notifyDispatch({
          dispatchId,
          fullName: asCleanString(formData, 'fullName'),
          company: asCleanString(formData, 'company'),
          email: asCleanString(formData, 'email'),
          phone: asCleanString(formData, 'phone'),
          siteCity: asCleanString(formData, 'siteCity'),
          serviceType: asCleanString(formData, 'serviceType'),
          message: asCleanString(formData, 'message'),
        });
      });
    } catch {
      import('@/lib/profitengine').then((m) =>
        m.notifyDispatch({
          dispatchId,
          fullName: asCleanString(formData, 'fullName'),
          company: asCleanString(formData, 'company'),
          email: asCleanString(formData, 'email'),
          phone: asCleanString(formData, 'phone'),
          siteCity: asCleanString(formData, 'siteCity'),
          serviceType: asCleanString(formData, 'serviceType'),
          message: asCleanString(formData, 'message'),
        }),
      ).catch(() => {});
    }


    return NextResponse.json({
      ok: true,
      dispatchId,
      recordLocation: delivery.delivery === 'resend' ? 'dispatch_email_json_attachment' : 'formspree_payload',
      delivery: delivery.delivery,
      failoverUsed: delivery.failoverUsed,
      providerErrors: delivery.providerErrors.length ? delivery.providerErrors : undefined,
      persistedExternally: true,
      requesterReceiptConfirmed:delivery.requesterReceiptConfirmed??null,
      nurtureStopSent,
      triage,
      revenueSpine
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Dispatch submission failed.';
    const prior=await store.getRecord(idempotencyTable,idempotencyKey).catch(()=>undefined);
    if(prior?.provider_confirmed===true && prior?.promotion_fingerprint===fingerprint) return deduplicatedResponse(prior);
    if (idempotencyClaimed) {
      // Delivery may have partially succeeded (e.g. the dispatch email was
      // accepted but the requester receipt failed). The lead is already
      // durable in the revenue spine, so mark the key done rather than let a
      // replay send the same dispatch email a second time; the error stays on
      // the record for reconciliation.
      await settleIdempotencyKey({
        status: 'done',
        dispatch_id: dispatchId,
        delivery: 'uncertain',
        last_error: message,
        completed_at: new Date().toISOString()
      });
    }
    return reconciliationHold();
  }
}

export async function GET() {
  if(isPreviewIsolation()) return NextResponse.json({ok:true,status:'ok',service:'dispatch',delivery:'preview_canonical_only',previewOnly:true,externalDeliveryEnabled:false,isolatedStoreConfigured:hasIsolatedPreviewStore()},{headers:{'Cache-Control':'no-store'}});
  const hasResend = !!process.env.RESEND_API_KEY && !!process.env.DISPATCH_TO_EMAIL;
  const hasFormspree = !!process.env.FORMSPREE_ENDPOINT;
  const delivery = hasResend ? 'resend' : hasFormspree ? 'formspree' : 'local_proof_only';
  const records = hasResend ? 'dispatch_email_json_attachment_plus_revenue_spine' : hasFormspree ? 'formspree_payload_plus_revenue_spine' : 'revenue_command_spine_local_proof';

  return NextResponse.json({
    ok: true,
    status: 'ok',
    service: 'dispatch',
    delivery,
    records,
    localProofSupported: process.env.NODE_ENV !== 'production',
    env: {
      RESEND_API_KEY: Boolean(process.env.RESEND_API_KEY),
      DISPATCH_FROM_EMAIL: Boolean(process.env.DISPATCH_FROM_EMAIL),
      DISPATCH_TO_EMAIL: Boolean(process.env.DISPATCH_TO_EMAIL),
      NEXT_PUBLIC_SITE_URL: Boolean(process.env.NEXT_PUBLIC_SITE_URL),
    },
    timestamp: new Date().toISOString(),
  });
}
