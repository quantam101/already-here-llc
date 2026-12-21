'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { dispatchTypes } from '@/lib/site';
import { confirmsDispatchReceipt, getDispatchQueueDepth, newDispatchIdempotencyKey, queueDispatchSubmission, replayDispatchQueue } from '@/lib/dispatch-offline-queue';
import { trackAnalyticsEvent } from '@/lib/analytics';

type SubmitState = {
  error: string | null;
  success: boolean;
  queued: boolean;
  queueDepth: number;
};

const acceptedFileTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxFileSize = 10 * 1024 * 1024;

export function DispatchForm() {
  const router = useRouter();
  const intentKey = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [state, setState] = useState<SubmitState>({ error: null, success: false, queued: false, queueDepth: 0 });
  const acceptedList = useMemo(() => '.pdf,.jpg,.jpeg,.png', []);

  useEffect(() => {
    let active = true;

    async function replay() {
      if (!navigator.onLine) {
        if (active) updateDepth();
        return;
      }

      const result = await replayDispatchQueue().catch(() => null);
      if (!active) return;
      setState((current) => ({
        ...current,
        queueDepth: result?.remaining ?? getDispatchQueueDepth(),
        queued: (result?.remaining ?? getDispatchQueueDepth()) > 0
      }));
    }

    function updateDepth() {
      const queueDepth = getDispatchQueueDepth();
      setState((current) => ({ ...current, queueDepth, queued: queueDepth > 0 }));
    }

    void replay();
    window.addEventListener('online', replay);
    window.addEventListener('storage', updateDepth);
    return () => {
      active = false;
      window.removeEventListener('online', replay);
      window.removeEventListener('storage', updateDepth);
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ error: null, success: false, queued: false, queueDepth: getDispatchQueueDepth() });

    const form = event.currentTarget;
    const formData = new FormData(form);
    const requiredFields = ['fullName', 'company', 'email', 'siteCity', 'serviceType', 'message'];

    if (typeof formData.get('website') === 'string' && String(formData.get('website')).trim().length > 0) {
      setState({ error: 'Submission rejected.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
      return;
    }

    for (const field of requiredFields) {
      const value = formData.get(field);
      if (typeof value !== 'string' || value.trim().length === 0) {
        setState({ error: 'Complete all required dispatch fields before submitting.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
    }

    const email = formData.get('email');
    if (typeof email === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setState({ error: 'Use a valid business email address.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
      return;
    }

    const attachment = formData.get('attachment');
    if (attachment instanceof File && attachment.size > 0) {
      if (!acceptedFileTypes.includes(attachment.type)) {
        setState({ error: 'Attachment must be a PDF, JPG, or PNG file.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
      if (attachment.size > maxFileSize) {
        setState({ error: 'Attachment must be 10 MB or smaller.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
    }

    setIsSubmitting(true);
    // Re-clicking Send without editing is a retry of the same intent.
    // Keep the server and the local queue on the same key.
    const key = intentKey.current ??= newDispatchIdempotencyKey();
    formData.set('idempotencyKey', key);

    try {
      const response = await fetch('/api/dispatch', { method: 'POST', body: formData, redirect: 'error' });
      const payload = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!confirmsDispatchReceipt(response, payload, key)) {
        throw new Error(payload?.message || 'The server did not confirm this dispatch.');
      }
      trackAnalyticsEvent('generate_lead', {
        form_name: 'dispatch_intake',
        lead_source: 'website',
        service_type: String(formData.get('serviceType') ?? 'unspecified')
      });
      form.reset();
      intentKey.current = null;
      setState({ error: null, success: true, queued: false, queueDepth: getDispatchQueueDepth() });
      router.push('/thank-you');
    } catch (error) {
      const result = await queueDispatchSubmission(formData);
      const queued = result.status === 'saved' ? result.record : null;
      const queueDepth = getDispatchQueueDepth();
      setState({
        error: queued
          ? `Dispatch could not reach the server, so it was saved locally for replay. ${queued.fileNotice ?? ''}`.trim()
          : result.status === 'full'
            ? 'The offline queue is full. This request was not saved. Existing requests were kept. Keep this form open and try again after reconnecting.'
            : `${error instanceof Error ? error.message : 'Dispatch not confirmed.'} This request was not saved locally. Keep this form open and try again when connected.`,
        success: false,
        queued: Boolean(queued),
        queueDepth
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="card p-6 sm:p-8" onSubmit={handleSubmit} onChange={() => { intentKey.current = null; }} encType="multipart/form-data" noValidate>
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <div className="grid gap-6 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Full name <span className="text-action">*</span></span>
          <input name="fullName" autoComplete="name" required maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Primary onsite contact" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Company <span className="text-action">*</span></span>
          <input name="company" autoComplete="organization" required maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Vendor, MSP, operator, or client company" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Business email <span className="text-action">*</span></span>
          <input name="email" type="email" autoComplete="email" required maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="you@company.com" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          Phone
          <input name="phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={40} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Direct callback number" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Site city <span className="text-action">*</span></span>
          <input name="siteCity" required maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Phoenix, Chandler, Mesa, etc." />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          Site ZIP
          <input name="siteZip" inputMode="numeric" pattern="[0-9]{5}" maxLength={20} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Optional ZIP" />
        </label>
        <label className="grid content-start gap-2 text-sm font-medium text-navy">
          <span>Service type <span className="text-action">*</span></span>
          <select name="serviceType" required defaultValue="" className="link-ring rounded-2xl border border-borderBrand bg-white px-4 py-3 text-sm text-ink">
            <option value="" disabled>Select a service type</option>
            {dispatchTypes.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </label>
        <div className="grid gap-3 text-sm font-medium text-navy">
          Requested date / time window
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              Date
              <input name="requestedDate" type="date" className="link-ring rounded-2xl border border-borderBrand bg-white px-4 py-3 text-sm text-ink" />
            </label>
            <label className="grid gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              Time
              <input name="requestedTime" type="time" className="link-ring rounded-2xl border border-borderBrand bg-white px-4 py-3 text-sm text-ink" />
            </label>
          </div>
          <input name="requestedWindow" maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Optional: time window, due-by requirement, or access note" />
        </div>
      </div>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        Scope / ticket number
        <input name="ticketNumber" maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="WO / dispatch / ticket reference" />
      </label>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        <span>Scope, scheduling notes, and site details <span className="text-action">*</span></span>
        <textarea name="message" required rows={7} maxLength={3000} className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink placeholder:text-slate-400" placeholder="Scope summary, arrival instructions, site conditions, hardware details, and anything that affects dispatch planning." />
      </label>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        Attachment
        <input name="attachment" type="file" accept={acceptedList} className="link-ring rounded-2xl border border-dashed border-borderBrand bg-slate-50 px-4 py-3 text-sm text-slate-600 file:mr-4 file:rounded-full file:border-0 file:bg-navy file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white" />
        <span className="text-xs font-normal text-slate-500">Accepted: PDF, JPG, JPEG, PNG. Max 10 MB.</span>
      </label>
      {state.error ? <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</div> : null}
      {state.queued ? <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Local replay queue depth: {state.queueDepth}. Keep this browser available until the request replays.</div> : null}
      {state.success ? <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">Dispatch request submitted successfully.</div> : null}
      <div className="mt-8 flex flex-col gap-4 border-t border-borderBrand pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm leading-6 text-slate-500">Submit scope, scheduling requirements, site details, and supporting files. Commercial dispatches are reviewed for coverage fit before confirmation.</p>
        <button type="submit" disabled={isSubmitting} className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3 text-sm font-semibold text-white transition hover:bg-navy disabled:cursor-not-allowed disabled:opacity-70">{isSubmitting ? 'Submitting...' : 'Send Scope'}</button>
      </div>
    </form>
  );
}
