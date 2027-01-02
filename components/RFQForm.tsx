'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { RFQTimelinePicker } from './RFQTimelinePicker';

const acceptedFileTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxFileSize = 10 * 1024 * 1024;
const rfqMessageLimit = 3000; // matches maxFieldLengths.message in app/api/dispatch/route.ts

type SubmitState = { error: string | null; success: boolean };

export function RFQForm() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [state, setState] = useState<SubmitState>({ error: null, success: false });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ error: null, success: false });

    const form = event.currentTarget;
    const sourceData = new FormData(form);

    if (String(sourceData.get('website') || '').trim()) {
      setState({ error: 'Submission rejected.', success: false });
      return;
    }

    const required = ['fullName', 'company', 'email', 'projectLocation', 'projectScope'];
    for (const field of required) {
      if (!String(sourceData.get(field) || '').trim()) {
        setState({ error: 'Complete all required RFQ fields before submitting.', success: false });
        return;
      }
    }

    const timeline = String(sourceData.get('timeline') || '').trim();
    if (!timeline) {
      setState({ error: 'Choose a valid timeline date and time or start–end project period.', success: false });
      return;
    }

    const email = String(sourceData.get('email') || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setState({ error: 'Use a valid business email address.', success: false });
      return;
    }

    const attachment = sourceData.get('attachment');
    if (attachment instanceof File && attachment.size > 0) {
      if (!acceptedFileTypes.includes(attachment.type)) {
        setState({ error: 'Attachment must be a PDF, JPG, or PNG file.', success: false });
        return;
      }
      if (attachment.size > maxFileSize) {
        setState({ error: 'Attachment must be 10 MB or smaller.', success: false });
        return;
      }
    }

    const campaignParams = new URLSearchParams(window.location.search);
    const attributedLeadId = (campaignParams.get('lead_id') || '').trim();
    const validCampaignLeadId = /^AH-CBL-[0-9a-f-]{36}$/.test(attributedLeadId) ? attributedLeadId : '';
    const utmSource = (campaignParams.get('utm_source') || '').slice(0, 100);
    const cleanParam = (name: string) => {
      const value = (campaignParams.get(name) || '').trim();
      return /^[A-Za-z0-9_.-]{1,120}$/.test(value) ? value : '';
    };
    const utmCampaign = cleanParam('utm_campaign');
    const utmContent = cleanParam('utm_content');
    const adClickId = cleanParam('gclid');

    const adTrackingLines = [
      ...(utmCampaign ? [`RFQ campaign: ${utmCampaign}${utmContent ? ` (${utmContent})` : ''}`] : []),
      ...(adClickId ? [`Google Ads click ID: ${adClickId}`] : [])
    ];

    const buildMessage = (tracking: string[]) => [
      'RFQ / Project-based bid request',
      ...(validCampaignLeadId ? [`Attributed Phoenix cabling guide lead: ${validCampaignLeadId}`] : []),
      ...(utmSource ? [`RFQ referral source: ${utmSource}`] : []),
      ...tracking,
      '',
      `Project scope: ${String(sourceData.get('projectScope') || '').trim()}`,
      `Timeline / bid deadline: ${String(sourceData.get('timeline') || '').trim()}`,
      `Locations / site count: ${String(sourceData.get('projectLocation') || '').trim()}`,
      `Estimated site count: ${String(sourceData.get('siteCount') || '').trim() || 'Not specified'}`,
      `Required closeout: ${String(sourceData.get('closeoutRequirements') || '').trim() || 'Not specified'}`,
      `Access constraints: ${String(sourceData.get('accessConstraints') || '').trim() || 'Not specified'}`,
      `Budget / rate guidance: ${String(sourceData.get('budget') || '').trim() || 'Not specified'}`,
      '',
      `Additional notes: ${String(sourceData.get('notes') || '').trim() || 'None'}`
    ].join('\n');
    // Ad tracking must never push a customer's request past the dispatch
    // message limit; drop the tracking lines rather than reject the RFQ.
    const trackedMessage = buildMessage(adTrackingLines);
    const message = trackedMessage.length <= rfqMessageLimit ? trackedMessage : buildMessage([]);

    const dispatchData = new FormData();
    dispatchData.set('fullName', String(sourceData.get('fullName') || '').trim());
    dispatchData.set('company', String(sourceData.get('company') || '').trim());
    dispatchData.set('email', email);
    dispatchData.set('phone', String(sourceData.get('phone') || '').trim());
    dispatchData.set('siteCity', String(sourceData.get('projectLocation') || '').trim());
    dispatchData.set('siteZip', '');
    dispatchData.set('serviceType', 'RFQ / project-based bid');
    // Only an exact PROJECT START is a requested onsite date, never a bid deadline.
    // Range and deadline details remain complete in requestedWindow/message.
    const isExactStart = sourceData.get('timelineMode') === 'exact';
    dispatchData.set('requestedDate', isExactStart ? String(sourceData.get('timelineStartDate') || '') : '');
    dispatchData.set('requestedTime', isExactStart ? String(sourceData.get('timelineStartTime') || '') : '');
    dispatchData.set('requestedWindow', String(sourceData.get('timeline') || '').trim());
    dispatchData.set('ticketNumber', String(sourceData.get('rfqNumber') || '').trim());
    dispatchData.set('message', message);

    if (attachment instanceof File && attachment.size > 0) {
      dispatchData.set('attachment', attachment, attachment.name);
    }

    setIsSubmitting(true);

    try {
      const response = await fetch('/api/dispatch', { method: 'POST', body: dispatchData });
      const payload = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) throw new Error(payload?.message || 'RFQ request could not be submitted.');
      form.reset();
      setState({ error: null, success: true });
      router.push('/thank-you');
    } catch (error) {
      setState({ error: error instanceof Error ? error.message : 'RFQ request could not be submitted.', success: false });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="card p-6 sm:p-8" onSubmit={handleSubmit} encType="multipart/form-data" noValidate>
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <div className="grid gap-6 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-navy"><span>Full name <span className="text-action">*</span></span><input name="fullName" required autoComplete="name" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy"><span>Company <span className="text-action">*</span></span><input name="company" required autoComplete="organization" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy"><span>Business email <span className="text-action">*</span></span><input name="email" type="email" required autoComplete="email" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy">Phone<input name="phone" type="tel" autoComplete="tel" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy"><span>Project location / sites <span className="text-action">*</span></span><input name="projectLocation" required placeholder="City, market, region, or list of sites" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy">Estimated site count<input name="siteCount" inputMode="numeric" placeholder="1, 5, 20+, TBD" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
        <RFQTimelinePicker />
        <label className="grid gap-2 text-sm font-medium text-navy">RFQ / project reference<input name="rfqNumber" placeholder="Optional PO, RFQ, ticket, or bid reference" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
      </div>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy"><span>Project scope <span className="text-action">*</span></span><textarea name="projectScope" required rows={6} placeholder="Work type, equipment, deliverables, assumptions, travel needs, and what must be priced." className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink" /></label>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-navy">Closeout requirements<textarea name="closeoutRequirements" rows={4} placeholder="Photos, labels, serials, signoff, test results, ticket notes." className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink" /></label>
        <label className="grid gap-2 text-sm font-medium text-navy">Access constraints<textarea name="accessConstraints" rows={4} placeholder="After-hours access, escort, badge, lift, ladder, parking, site contact." className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink" /></label>
      </div>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">Budget / rate guidance<input name="budget" placeholder="Optional target rate, NTE, or pricing model" className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink" /></label>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">Additional notes<textarea name="notes" rows={4} className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink" /></label>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">Attachment<input name="attachment" type="file" accept=".pdf,.jpg,.jpeg,.png" className="link-ring rounded-2xl border border-dashed border-borderBrand bg-slate-50 px-4 py-3 text-sm text-slate-600 file:mr-4 file:rounded-full file:border-0 file:bg-navy file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white" /><span className="text-xs font-normal text-slate-500">Accepted: PDF, JPG, JPEG, PNG. Max 10 MB.</span></label>
      {state.error ? <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</div> : null}
      {state.success ? <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">RFQ submitted successfully.</div> : null}
      <div className="mt-8 flex flex-col gap-4 border-t border-borderBrand pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm leading-6 text-slate-500">RFQs route through the same dispatch record system and receive a dispatch ID for tracking.</p>
        <button type="submit" disabled={isSubmitting} className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3 text-sm font-semibold text-white transition hover:bg-navy disabled:cursor-not-allowed disabled:opacity-70">{isSubmitting ? 'Submitting...' : 'Submit RFQ'}</button>
      </div>
    </form>
  );
}
