import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { buildTechnicianRecords, type TechnicianInput } from '@/lib/technician';
import { getCanonicalStore, getCanonicalStoreMode, isCanonicalStoreDurable } from '@/lib/canonical-store';
import { canonicalId } from '@/lib/canonical-ids';
import { buildFollowUpRecord } from '@/lib/followups';
import { readAdAttribution } from '@/lib/youtube-video-campaign';

export const runtime = 'nodejs';

const applicantFromEmail = 'Applicants <dispatch@alreadyherellc.com>';
const applicantMailbox = 'dispatch@alreadyherellc.com';
const acceptedResumeTypes = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];
const maxResumeSize = 5 * 1024 * 1024;
const rateLimitWindowMs = 60_000;
const rateLimitMax = 4;
const rateLimit = new Map<string, { count: number; resetAt: number }>();

const requiredFields = [
  'fullName',
  'email',
  'phone',
  'city',
  'state',
  'workerPath',
  'skills',
  'availability',
  'travelRadiusMiles',
  'transportation',
  'consentContact',
  'consentData',
  'consentTruth'
];

const maxFieldLengths: Record<string, number> = {
  fullName: 120,
  email: 160,
  phone: 40,
  city: 120,
  state: 40,
  zipCode: 20,
  workerPath: 40,
  skills: 3000,
  certifications: 2000,
  tools: 2000,
  availability: 1000,
  transportation: 500,
  hourlyRate: 120
};

function getClientKey(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim()
    || 'unknown';
}

function isRateLimited(key: string): boolean {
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'resume';
}

function getResume(formData: FormData): File | null {
  const resume = formData.get('resume');
  return resume instanceof File && resume.size > 0 ? resume : null;
}

type ApplicantDocumentType = 'resume' | 'certificate_of_insurance' | 'tax_form' | 'certification' | 'supporting_document';

function classifyApplicantDocument(file: File): ApplicantDocumentType {
  const name = sanitizeFilename(file.name).toLowerCase();
  if (/\b(coi|certificate[_-]?of[_-]?insurance|insurance|liability)\b/.test(name)) return 'certificate_of_insurance';
  if (/\b(w[-_]?9|w9|tax)\b/.test(name)) return 'tax_form';
  if (/\b(certification|certificate|credential)\b/.test(name)) return 'certification';
  if (/\b(resume|cv|curriculum)\b/.test(name)) return 'resume';
  return 'supporting_document';
}

function readYearsExperience(formData: FormData): number | null {
  const raw = asCleanString(formData, 'yearsExperience');
  return raw ? Number(raw) : null;
}

function splitApplicantIdentity(formData: FormData): { contactName: string; companyName: string } {
  const submittedName = asCleanString(formData, 'fullName');
  if (asCleanString(formData, 'workerPath') !== 'partner_company') {
    return { contactName: submittedName, companyName: '' };
  }
  const parts = submittedName.split(/\s+[—–]\s+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { contactName: parts[0], companyName: parts.slice(1).join(' — ') };
  }
  return { contactName: submittedName, companyName: submittedName };
}

function generateApplicantId(): string {
  const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `APP-${stamp}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function validate(formData: FormData): string | null {
  if (asCleanString(formData, 'website')) return 'Submission rejected.';

  for (const field of requiredFields) {
    if (!asCleanString(formData, field)) return `Missing required field: ${field}`;
  }

  for (const [field, maxLength] of Object.entries(maxFieldLengths)) {
    if (asCleanString(formData, field).length > maxLength) return `${field} is too long.`;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(asCleanString(formData, 'email'))) return 'Invalid email address.';

  const phoneDigits = asCleanString(formData, 'phone').replace(/\D/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 15) return 'Invalid phone number.';

  const zipCode = asCleanString(formData, 'zipCode');
  if (zipCode && !/^\d{5}(?:-\d{4})?$/.test(zipCode)) return 'Invalid ZIP code.';

  const workLanes = formData.getAll('workLanes').filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  if (workLanes.length === 0) return 'Select at least one work lane.';

  const travelRadius = Number(asCleanString(formData, 'travelRadiusMiles'));
  if (!Number.isFinite(travelRadius) || travelRadius < 0 || travelRadius > 3000) return 'Travel radius is invalid.';

  const years = asCleanString(formData, 'yearsExperience');
  if (years) {
    const value = Number(years);
    if (!Number.isFinite(value) || value < 0 || value > 70) return 'Years of experience is invalid.';
  }

  const resume = getResume(formData);
  if (resume) {
    if (!acceptedResumeTypes.includes(resume.type)) return 'Uploaded document must be PDF, DOC, or DOCX.';
    if (resume.size > maxResumeSize) return 'Uploaded document must be 5 MB or smaller.';
  }

  return null;
}

function buildTechnicianInput(applicantId: string, formData: FormData, submittedAt: string): TechnicianInput {
  const identity = splitApplicantIdentity(formData);
  return {
    fullName: identity.contactName,
    companyName: identity.companyName || undefined,
    email: asCleanString(formData, 'email'),
    phone: asCleanString(formData, 'phone'),
    city: asCleanString(formData, 'city'),
    state: asCleanString(formData, 'state'),
    zipCode: asCleanString(formData, 'zipCode'),
    workerPath: asCleanString(formData, 'workerPath'),
    workLanes: formData.getAll('workLanes').filter((value): value is string => typeof value === 'string').map((value) => value.trim()),
    skills: asCleanString(formData, 'skills'),
    certifications: asCleanString(formData, 'certifications'),
    tools: asCleanString(formData, 'tools'),
    availability: asCleanString(formData, 'availability'),
    travelRadiusMiles: Number(asCleanString(formData, 'travelRadiusMiles')),
    transportation: asCleanString(formData, 'transportation'),
    yearsExperience: readYearsExperience(formData),
    hourlyRate: asCleanString(formData, 'hourlyRate'),
    source: 'website_applicant_form',
    sourceId: applicantId,
    submittedAt,
    consentContact: asCleanString(formData, 'consentContact') === 'true',
    consentData: asCleanString(formData, 'consentData') === 'true',
    consentTruth: asCleanString(formData, 'consentTruth') === 'true'
  };
}

function buildRecord(applicantId: string, formData: FormData, submittedAt: string) {
  const uploadedDocument = getResume(formData);
  const documentType = uploadedDocument ? classifyApplicantDocument(uploadedDocument) : null;
  const identity = splitApplicantIdentity(formData);
  const sanitizedDocumentName = uploadedDocument ? sanitizeFilename(uploadedDocument.name) : '';

  return {
    applicantId,
    status: 'received',
    source: 'website_applicant_form',
    adAttribution: readAdAttribution((key) => formData.get(key)),
    submittedAt,
    submittedName: asCleanString(formData, 'fullName'),
    fullName: identity.contactName,
    companyName: identity.companyName,
    email: asCleanString(formData, 'email'),
    phone: asCleanString(formData, 'phone'),
    city: asCleanString(formData, 'city'),
    state: asCleanString(formData, 'state'),
    zipCode: asCleanString(formData, 'zipCode'),
    workerPath: asCleanString(formData, 'workerPath'),
    workLanes: formData.getAll('workLanes').filter((value): value is string => typeof value === 'string').map((value) => value.trim()),
    skills: asCleanString(formData, 'skills'),
    certifications: asCleanString(formData, 'certifications'),
    tools: asCleanString(formData, 'tools'),
    availability: asCleanString(formData, 'availability'),
    travelRadiusMiles: Number(asCleanString(formData, 'travelRadiusMiles')),
    transportation: asCleanString(formData, 'transportation'),
    yearsExperience: readYearsExperience(formData),
    hourlyRate: asCleanString(formData, 'hourlyRate'),
    preferredContact: 'email_or_phone',
    resume: uploadedDocument && documentType === 'resume' ? {
      received: true,
      filename: sanitizedDocumentName,
      mimeType: uploadedDocument.type,
      sizeBytes: uploadedDocument.size,
      delivery: 'attached_to_applicant_email'
    } : {
      received: false,
      delivery: 'none'
    },
    documents: uploadedDocument ? [{
      documentType,
      filename: sanitizedDocumentName,
      mimeType: uploadedDocument.type,
      sizeBytes: uploadedDocument.size,
      delivery: 'attached_to_applicant_email'
    }] : [],
    consent: {
      contact: asCleanString(formData, 'consentContact') === 'true',
      dataProcessing: asCleanString(formData, 'consentData') === 'true',
      truthfulInformation: asCleanString(formData, 'consentTruth') === 'true'
    },
    review: {
      fitScore: 0,
      reviewedBy: '',
      reviewedAt: '',
      notes: '',
      nextAction: 'screen applicant',
      nextFollowUpDate: ''
    }
  };
}

function rows(record: ReturnType<typeof buildRecord>): string {
  const data: Array<[string, string]> = [
    ['Applicant ID', record.applicantId],
    ['Name', record.fullName],
    ['Company', record.companyName || 'Not stated'],
    ['Email', record.email],
    ['Phone', record.phone],
    ['Location', `${record.city}, ${record.state} ${record.zipCode}`.trim()],
    ['Work relationship', record.workerPath],
    ['Work lanes', record.workLanes.join(', ')],
    ['Years experience', record.yearsExperience === null ? 'Not stated' : String(record.yearsExperience)],
    ['Travel radius', `${record.travelRadiusMiles} miles`],
    ['Transportation', record.transportation],
    ['Availability', record.availability],
    ['Rate preference', record.hourlyRate || 'Not stated'],
    ['Certifications', record.certifications || 'Not stated'],
    ['Tools', record.tools || 'Not stated'],
    ['Uploaded document', record.documents[0]?.documentType || 'None'],
    ['Skills', record.skills]
  ];

  return data.map(([label, value]) => `<tr><td style="padding:7px 12px;font-weight:700;color:#071B34;vertical-align:top;width:34%">${escapeHtml(label)}</td><td style="padding:7px 12px;color:#334155;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`).join('');
}

async function sendResend(payload: Record<string, unknown>): Promise<void> {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(error.message || 'Applicant email delivery failed.');
  }
}

async function deliverApplicant(record: ReturnType<typeof buildRecord>, formData: FormData): Promise<void> {
  const uploadedDocument = getResume(formData);
  const attachments: Array<{ filename: string; content: string }> = [
    {
      filename: `${record.applicantId}-applicant-record.json`,
      content: Buffer.from(JSON.stringify(record, null, 2)).toString('base64')
    }
  ];

  if (uploadedDocument) {
    attachments.push({
      filename: sanitizeFilename(uploadedDocument.name),
      content: Buffer.from(await uploadedDocument.arrayBuffer()).toString('base64')
    });
  }

  const to = process.env.APPLICANT_TO_EMAIL || process.env.DISPATCH_TO_EMAIL || applicantMailbox;
  const subjectIdentity = record.companyName ? `${record.fullName} — ${record.companyName}` : record.fullName;
  const body = `<div style="font-family:Arial,sans-serif;max-width:720px;margin:0 auto;border:1px solid #DDE5EF;border-radius:14px;overflow:hidden"><div style="background:#071B34;padding:24px 32px;color:#fff"><h1 style="margin:0;font-size:20px">New Applicant — ${escapeHtml(record.applicantId)}</h1></div><div style="padding:24px 32px"><table style="width:100%;border-collapse:collapse;font-size:14px">${rows(record)}</table></div></div>`;

  await sendResend({
    from: applicantFromEmail,
    to: [to],
    reply_to: record.email,
    subject: `[${record.applicantId}] Applicant — ${subjectIdentity} — ${record.city}, ${record.state}`,
    html: body,
    attachments
  });

  await sendResend({
    from: applicantFromEmail,
    to: [record.email],
    reply_to: applicantMailbox,
    subject: `Application received — ${record.applicantId}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto"><h1>Application received</h1><p>Already Here LLC received your application. Your reference number is <strong>${escapeHtml(record.applicantId)}</strong>.</p><p>This confirmation does not create an employment, contractor, vendor, or assignment relationship. We will contact you if additional information or an interview is requested.</p></div>`
  });

  const webhook = process.env.APPLICANT_DATABASE_WEBHOOK_URL;
  if (webhook) {
    const response = await fetch(webhook, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': record.applicantId
      },
      body: JSON.stringify(record)
    });
    if (!response.ok) {
      throw new Error(`Applicant database webhook failed with status ${response.status}.`);
    }
  }
}

export async function POST(request: Request) {
  if (isRateLimited(getClientKey(request))) {
    return NextResponse.json({ message: 'Too many submissions. Try again shortly.' }, { status: 429 });
  }

  const formData = await request.formData();
  const validationError = validate(formData);
  if (validationError) return NextResponse.json({ message: validationError }, { status: 400 });

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json({ message: 'Applicant delivery is temporarily unavailable.' }, { status: 503 });
  }

  const applicantId = generateApplicantId();
  const submittedAt = new Date().toISOString();
  const record = buildRecord(applicantId, formData, submittedAt);
  const technicianInput = buildTechnicianInput(applicantId, formData, submittedAt);
  const canonicalWrites = buildTechnicianRecords(technicianInput);
  const storeMode = getCanonicalStoreMode();
  const durablePersistence = isCanonicalStoreDurable();

  let store: ReturnType<typeof getCanonicalStore> | null = null;
  let canonicalError = '';
  let canonicalRecordCount = 0;

  try {
    store = getCanonicalStore();
    const applicantWrite = {
      table: 'applicants',
      id: applicantId,
      action: 'insert' as const,
      record: {
        ...record,
        ingestion_state: 'parsed',
        canonical_store_mode: storeMode,
        durable_persistence: durablePersistence,
        created_at: submittedAt,
        updated_at: submittedAt
      }
    };
    const documentWrites = record.documents.map((document) => ({
      table: 'applicant_documents',
      id: canonicalId('appdoc', applicantId, document.filename),
      action: 'upsert' as const,
      record: {
        applicant_id: applicantId,
        ...document,
        verification_status: 'received_unverified',
        created_at: submittedAt,
        updated_at: submittedAt,
        source: 'website_applicant_form'
      }
    }));
    const allWrites = [applicantWrite, ...canonicalWrites, ...documentWrites];
    const writeResult = await store.executeWrites(allWrites);
    if (!writeResult.ok) {
      throw new Error(writeResult.failed.map((item) => `${item.table}:${item.id} ${item.error}`).join('; '));
    }
    canonicalRecordCount = allWrites.length;

    const organizationId = canonicalWrites.find((w) => w.table === 'organizations')?.id;
    const contactId = canonicalWrites.find((w) => w.table === 'contacts')?.id;
    const technicianId = canonicalWrites.find((w) => w.table === 'technicians')?.id;
    if (organizationId) {
      const followUp = buildFollowUpRecord({
        source: 'applicant_form',
        sourceId: applicantId,
        organizationId,
        contactId,
        relatedRecordType: 'applicant',
        relatedRecordId: applicantId,
        lane: 'technician_recruiting',
        purpose: `Screen applicant ${record.fullName}${record.companyName ? ` / ${record.companyName}` : ''} — ${record.city}, ${record.state}`,
        channel: 'email',
        offer: record.workLanes.join(', '),
        notes: technicianId ? `Technician profile: ${technicianId}` : undefined,
        status: 'open'
      });
      const followUpResult = await store.executeWrites([followUp]);
      if (!followUpResult.ok) {
        throw new Error(followUpResult.failed.map((item) => item.error).join('; '));
      }
      canonicalRecordCount += 1;
    }
  } catch (error) {
    canonicalError = error instanceof Error ? error.message : String(error);
    console.error('[applicants] canonical persistence failed', { applicantId, storeMode, error: canonicalError });
  }

  let deliveryError = '';
  try {
    await deliverApplicant(record, formData);
  } catch (error) {
    deliveryError = error instanceof Error ? error.message : String(error);
    console.error('[applicants] delivery failed', { applicantId, error: deliveryError });
  }

  const ingestionState = canonicalError
    ? 'email_fallback_required'
    : durablePersistence
      ? 'processed'
      : 'email_fallback_queued';

  if (store) {
    const ingestionWrite = {
      table: 'applicant_ingestions',
      id: canonicalId('applicant_ingestion', applicantId),
      action: 'upsert' as const,
      record: {
        applicant_id: applicantId,
        ingestion_state: ingestionState,
        canonical_store_mode: storeMode,
        durable_persistence: durablePersistence,
        canonical_error: canonicalError || null,
        delivery_error: deliveryError || null,
        source: 'website_applicant_form',
        created_at: submittedAt,
        updated_at: new Date().toISOString()
      }
    };
    const ingestionResult = await store.executeWrites([ingestionWrite]).catch(() => null);
    if (ingestionResult?.ok) canonicalRecordCount += 1;
  }

  if (canonicalError && deliveryError) {
    return NextResponse.json(
      { message: 'Application could not be durably captured. Please try again.', applicantId },
      { status: 502 }
    );
  }

  if (deliveryError) {
    return NextResponse.json(
      {
        ok: true,
        applicantId,
        ingestionState,
        canonicalRecordCount,
        storeMode,
        durablePersistence,
        message: 'Application was captured, but confirmation delivery is delayed.'
      },
      { status: 202 }
    );
  }

  if (canonicalError || !durablePersistence) {
    return NextResponse.json(
      {
        ok: true,
        applicantId,
        ingestionState,
        canonicalRecordCount,
        storeMode,
        durablePersistence,
        message: 'Application received and queued for durable synchronization.'
      },
      { status: 202 }
    );
  }

  return NextResponse.json(
    { ok: true, applicantId, ingestionState, canonicalRecordCount, storeMode, durablePersistence },
    { status: 201 }
  );
}
