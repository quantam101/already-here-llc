import { randomUUID } from 'node:crypto';
import { canonicalId, normalizeEmail } from './canonical-ids';
import type { CanonicalStore, DatabaseReadyWrite } from './canonical-store';

export const MEDIA_COOKIE = 'ah_media_visit';
export const MEDIA_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MEDIA_ORIGIN = 'https://www.alreadyherellc.com';

// Fixed, verified owned destinations. No arbitrary redirects or price promises.
export const MEDIA_OFFERS = {
  'ai-lead-capture': '/ai-lead-capture',
  'msp-rfq': '/rfq',
  'field-ops-templates': '/field-operations-template-library',
  'operations-products': '/operations-products',
  'arizona-field-guide': '/content/ebooks/arizona-field-coverage-guide/',
} as const;
export type MediaOffer = keyof typeof MEDIA_OFFERS;
export const MEDIA_CHANNELS = ['blog', 'social', 'video', 'newsletter', 'course', 'book', 'carousel'] as const;
const campaignPattern = /^[0-9a-f]{32}$/;
const visitPattern = /^media_visit_[0-9a-f]{32}$/;

export function mediaDestination(url: URL) {
  const campaign = url.searchParams.get('campaign') || '';
  const offer = url.searchParams.get('offer') || '';
  const channel = url.searchParams.get('channel') || '';
  const language = url.searchParams.get('lang') || '';
  if (!campaignPattern.test(campaign) || !Object.hasOwn(MEDIA_OFFERS, offer) ||
    !MEDIA_CHANNELS.some(item => item === channel) || !['en', 'es'].includes(language)) return null;
  const destination = new URL(MEDIA_OFFERS[offer as MediaOffer], MEDIA_ORIGIN);
  destination.searchParams.set('utm_source', 'already_here_media');
  destination.searchParams.set('utm_medium', channel);
  destination.searchParams.set('utm_campaign', campaign);
  return { campaign, offer: offer as MediaOffer, channel, language, destination };
}

export function trackingOptOut(request: Request): boolean {
  return request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1';
}

function cookieVisit(request: Request): string {
  const cookie = request.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(MEDIA_COOKIE + '='));
  const id = cookie?.slice(MEDIA_COOKIE.length + 1) || '';
  return visitPattern.test(id) ? id : '';
}

export interface MediaVisit {
  id: string;
  campaign: string;
  offer: MediaOffer;
  channel: string;
  language: string;
}

async function lookupVisit(store: CanonicalStore, id: unknown, checkExpiry: boolean): Promise<MediaVisit | null> {
  if (typeof id !== 'string' || !visitPattern.test(id)) return null;
  const row = await store.getRecord('media_visits', id);
  if (!row || typeof row.campaign !== 'string' || !campaignPattern.test(row.campaign) ||
    typeof row.offer !== 'string' || !Object.hasOwn(MEDIA_OFFERS, row.offer) ||
    typeof row.channel !== 'string' || !MEDIA_CHANNELS.some(item => item === row.channel) ||
    typeof row.language !== 'string' || !['en', 'es'].includes(row.language) ||
    (checkExpiry && !(Number(row.expires_at_ms) > Date.now()))) return null;
  return { id, campaign: row.campaign, offer: row.offer as MediaOffer, channel: row.channel, language: row.language };
}

export async function readMediaVisit(store: CanonicalStore, request: Request): Promise<MediaVisit | null> {
  if (trackingOptOut(request)) return null;
  return lookupVisit(store, cookieVisit(request), true);
}

export async function recordMediaVisit(store: CanonicalStore, request: Request, input: NonNullable<ReturnType<typeof mediaDestination>>): Promise<MediaVisit | null> {
  if (trackingOptOut(request)) return null;
  const previous = await readMediaVisit(store, request);
  if (previous && previous.campaign === input.campaign && previous.offer === input.offer &&
    previous.channel === input.channel && previous.language === input.language) return previous;
  const id = 'media_visit_' + randomUUID().replaceAll('-', '');
  const now = new Date().toISOString();
  const result = await store.executeWrites([{
    table: 'media_visits', id, action: 'insert', record: {
      source: 'media_link', campaign: input.campaign, offer: input.offer, channel: input.channel,
      language: input.language, created_at: now, expires_at_ms: Date.now() + MEDIA_TTL_SECONDS * 1000
    }
  }]);
  if (!result.ok) throw new Error('Media visit write failed');
  return { id, campaign: input.campaign, offer: input.offer, channel: input.channel, language: input.language };
}

function fields(visit: MediaVisit): Record<string, string> {
  return { media_visit_id: visit.id, media_campaign: visit.campaign, media_offer: visit.offer, media_channel: visit.channel, media_language: visit.language };
}

// Bind the browser's observed last-touch visit to the canonical lead/contact written
// by the existing intake. Store no duplicate email/phone in the tracking tables.
export async function attachMediaLead(store: CanonicalStore, request: Request, writes: DatabaseReadyWrite[], publicId: string, allowedOffers: MediaOffer[]): Promise<void> {
  const lead = writes.find(write => write.table === 'leads');
  const contact = writes.find(write => write.table === 'contacts');
  if (!lead || !contact) return;
  const id = canonicalId('media_lead', publicId);
  // Keep original attribution immutable on retries; do not use a new cookie to
  // overwrite an existing lead's attribution.
  const prior = await store.getRecord('media_leads', id);
  if (prior) {
    const previous = await lookupVisit(store, prior.media_visit_id, false);
    if (previous) Object.assign(lead.record, fields(previous));
    return;
  }
  const visit = await readMediaVisit(store, request);
  if (!visit || !allowedOffers.includes(visit.offer)) return;
  Object.assign(lead.record, fields(visit));
  writes.push({ table: 'media_leads', id, action: 'insert', record: {
    source: 'media_lead_intake', public_lead_id: publicId, lead_id: lead.id,
    contact_id: contact.id, ...fields(visit), created_at: new Date().toISOString()
  } });
}

// Never trust caller-supplied UTM/lead metadata as a verified conversion.
// An existing lead may be used on a later checkout only if email matches.
export async function checkoutMediaMetadata(store: CanonicalStore, request: Request, publicLeadId: unknown, customerEmail: unknown): Promise<Record<string, string>> {
  if (trackingOptOut(request)) return {};
  if (typeof publicLeadId === 'string' && publicLeadId.length <= 120) {
    const id = canonicalId('media_lead', publicLeadId);
    const lead = await store.getRecord('media_leads', id);
    if (lead && typeof lead.contact_id === 'string') {
      const contact = await store.getRecord('contacts', lead.contact_id);
      const email = normalizeEmail(customerEmail);
      const visit = await lookupVisit(store, lead.media_visit_id, false);
      if (email && email === normalizeEmail(contact?.email) && visit) {
        return { ah_media_visit: visit.id, ah_media_lead: id };
      }
    }
  }
  const visit = await readMediaVisit(store, request);
  return visit ? { ah_media_visit: visit.id } : {};
}

// Only the server checkout code can set these reserved Stripe metadata names.
// Re-resolve durable visit and lead instead of trusting metadata campaign strings.
export async function paymentMediaFields(store: CanonicalStore, metadata: Record<string, unknown> | null | undefined): Promise<Record<string, string>> {
  const visit = await lookupVisit(store, metadata?.ah_media_visit, false);
  if (!visit) return {};
  const leadId = metadata?.ah_media_lead;
  if (typeof leadId === 'string' && /^media_lead_[0-9a-f]{16}$/.test(leadId)) {
    const lead = await store.getRecord('media_leads', leadId);
    if (lead?.media_visit_id === visit.id) return { ...fields(visit), media_lead_id: leadId };
  }
  return fields(visit);
}
