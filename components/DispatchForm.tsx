'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { dispatchTypes } from '@/lib/site';
import { confirmsDispatchReceipt, deferDispatchQueueForRateLimit, dispatchQueueChangeEvent, getDispatchQueueDepth, getDispatchQueueStats, newDispatchIdempotencyKey, queueDispatchSubmission, replayDispatchQueue, retryExhaustedDispatches } from '@/lib/dispatch-offline-queue';
import { recordFirstPartyAnalytics } from '@/lib/analytics-client';
import { readDispatchCampaign, writeDispatchCampaign } from '@/lib/dispatch-campaign-attribution';

type SubmitState = {
  error: string | null;
  success: boolean;
  queued: boolean;
  queueDepth: number;
};

const acceptedFileTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxFileSize = 10 * 1024 * 1024;

export function DispatchForm({ urgent = false }: { urgent?: boolean }) {
  const router = useRouter();
  const intentKey = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [initialUrgent] = useState(urgent);
  const priorUrgent = useRef(urgent);
  const touched = useRef(new Set<string>());
  const analyticsStarted=useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [queueStats, setQueueStats] = useState<ReturnType<typeof getDispatchQueueStats>>({
    queued: 0, dead: 0, blockedAttachments: [], blockedConflicts: [], nextRetryAt: null, unavailable: false
  });
  const [state, setState] = useState<SubmitState>({ error: null, success: false, queued: false, queueDepth: 0 });
  const acceptedList = useMemo(() => '.pdf,.jpg,.jpeg,.png', []);

  useEffect(() => {
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function updateDepth() {
      const stats = getDispatchQueueStats();
      if (active) {
        setQueueStats(stats);
        setState((current) => ({ ...current, queueDepth: stats.queued, queued: stats.queued > 0 }));
      }
      return stats;
    }

    function schedule(minDelay = 250) {
      clearTimeout(timer);
      const stats = updateDepth();
      if (!active || running || !navigator.onLine || stats.unavailable || !stats.queued) return;
      const due = stats.nextRetryAt ? Date.parse(stats.nextRetryAt) - Date.now() : 0;
      timer = setTimeout(() => void replay(), Math.min(2_147_483_647, Math.max(minDelay, due)));
    }

    async function replay() {
      if (!active || running || !navigator.onLine) return;
      running = true;
      let failed = false;
      try {
        await replayDispatchQueue();
      } catch {
        // Lock/storage failures leave requests untouched. Avoid a tight loop.
        failed = true;
      } finally {
        running = false;
        if (active) schedule(failed ? 30_000 : 250);
      }
    }

    function queueChanged() { schedule(); }
    function disconnected() { clearTimeout(timer); if (active) updateDepth(); }

    schedule();
    window.addEventListener('online', queueChanged);
    window.addEventListener('offline', disconnected);
    window.addEventListener('storage', queueChanged);
    window.addEventListener(dispatchQueueChangeEvent, queueChanged);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('online', queueChanged);
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('storage', queueChanged);
      window.removeEventListener(dispatchQueueChangeEvent, queueChanged);
    };
  }, []);

  useEffect(() => {
    if (priorUrgent.current === urgent) return;
    priorUrgent.current = urgent;
    // The in-page CTA changes intent, not the user's draft. Never mutate an
    // attempted request (its idempotency key may already have been accepted).
    // Preserve explicit choices, including a manually cleared timing field.
    const form = formRef.current;
    if (!form || intentKey.current) return;
    const service = form.elements.namedItem('serviceType');
    const timing = form.elements.namedItem('requestedWindow');
    const date = form.elements.namedItem('requestedDate');
    const time = form.elements.namedItem('requestedTime');
    if (service instanceof HTMLSelectElement && !touched.current.has('serviceType')) {
      service.value = urgent ? 'Onsite smart hands / break-fix' : '';
    }
    if (timing instanceof HTMLInputElement && !touched.current.has('requestedWindow') &&
        !(date instanceof HTMLInputElement && date.value) &&
        !(time instanceof HTMLInputElement && time.value) &&
        !touched.current.has('requestedDate') && !touched.current.has('requestedTime')) {
      timing.value = urgent ? 'Same-day onsite requested' : '';
    }
  }, [urgent]);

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
        void recordFirstPartyAnalytics('form_invalid');
        setState({ error: 'Complete all required dispatch fields before submitting.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
    }

    const email = formData.get('email');
    if (typeof email === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      void recordFirstPartyAnalytics('form_invalid');
      setState({ error: 'Use a valid business email address.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
      return;
    }

    const selection = String(formData.get('serviceType') ?? '');
    if (!dispatchTypes.some(type => type === selection)) {
      void recordFirstPartyAnalytics('form_invalid');
      setState({ error: 'Choose a listed service type or Not sure.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
      return;
    }
    const attachment = formData.get('attachment');
    if (attachment instanceof File && attachment.size > 0) {
      if (selection === 'Not sure — route for me' || selection === 'Procurement / government contracting support') {
        void recordFirstPartyAnalytics('form_invalid');
      setState({ error: 'Submit text for review without the attachment. Keep your original file.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
      if (!acceptedFileTypes.includes(attachment.type)) {
        void recordFirstPartyAnalytics('form_invalid');
      setState({ error: 'Attachment must be a PDF, JPG, or PNG file.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
      if (attachment.size > maxFileSize) {
        void recordFirstPartyAnalytics('form_invalid');
      setState({ error: 'Attachment must be 10 MB or smaller.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
    }

    setIsSubmitting(true);
    // Re-clicking Send without editing is a retry of the same intent.
    // Keep the server and the local queue on the same key.
    const key = intentKey.current ??= newDispatchIdempotencyKey();
    formData.set('idempotencyKey', key);
    void recordFirstPartyAnalytics('form_submit',key);
    // FormData carries the validated hint through the real offline/replay queue.
    writeDispatchCampaign(formData, readDispatchCampaign(new URLSearchParams(window.location.search)));

    let serverMessage: string | null = null;
    try {
      if (!navigator.onLine) throw new Error('No network connection.');
      const response = await fetch('/api/dispatch', { method: 'POST', body: formData, redirect: 'error' });
      if (response.status === 429) await deferDispatchQueueForRateLimit(response);
      const payload = (await response.json().catch(() => null)) as { message?: string; dispatchId?: string; deduplicated?: boolean; reviewRequired?: boolean; previewOnly?: boolean; code?: string } | null;
      if (response.status === 400 || payload?.code === 'submission_key_conflict') {
        void recordFirstPartyAnalytics('form_invalid');
        setState({ error: payload?.message || 'Please check your service request.', success: false, queued: false, queueDepth: getDispatchQueueDepth() });
        return;
      }
      if (!confirmsDispatchReceipt(response, payload, key)) {
        serverMessage = payload?.message || 'The server did not confirm this dispatch.';
        throw new Error(serverMessage);
      }
      void recordFirstPartyAnalytics('form_confirmed',key);
      form.reset();
      analyticsStarted.current=false;
      intentKey.current = null;
      setState({ error: null, success: true, queued: false, queueDepth: getDispatchQueueDepth() });
      router.push(payload?.previewOnly ? '/thank-you?intake=preview&receipt='+encodeURIComponent(payload.dispatchId??'') : payload?.reviewRequired ? '/thank-you?intake=review' : '/thank-you');
    } catch (error) {
      const result = await queueDispatchSubmission(formData);
      const queued = result.status === 'saved' ? result.record : null;
      if(queued) void recordFirstPartyAnalytics('form_queued',key);
      const queueDepth = getDispatchQueueDepth();
      setQueueStats(getDispatchQueueStats());
      const failureReason = serverMessage
        ? `The server responded but did not confirm delivery: ${serverMessage.replace(/[.!\s]+$/, '')}.`
        : 'Dispatch could not reach the server.';
      setState({
        error: queued
          ? `${failureReason} It was saved locally for replay. ${queued.fileNotice ?? ''}`.trim()
          : result.status === 'full'
            ? 'The offline queue is full. This request was not saved. Existing requests were kept. Keep this form open and try again after reconnecting.'
            : result.status === 'attachment-required'
              ? 'This request includes an attachment and was NOT saved to the offline queue. Keep this page open with the original file selected. When connected, press Send request again without changing the request. Do not close the page until you have a confirmed receipt.'
              : `${error instanceof Error ? error.message : 'Dispatch not confirmed.'} This request was not saved locally. Keep this form open and try again when connected.`,
        success: false,
        queued: Boolean(queued),
        queueDepth
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function retryExhausted() {
    if (isRetrying) return;
    setRetryError(null);
    setIsRetrying(true);
    try {
      await retryExhaustedDispatches();
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : 'Retry not confirmed; stored requests were retained.');
    } finally {
      const stats = getDispatchQueueStats();
      setQueueStats(stats);
      setState((current) => ({ ...current, queueDepth: stats.queued, queued: stats.queued > 0 }));
      setIsRetrying(false);
    }
  }

  return (
    <form ref={formRef} id="request-form" className="card scroll-mt-28 p-4 sm:p-6" onSubmit={handleSubmit} onChange={(event) => { if(!analyticsStarted.current){analyticsStarted.current=true;void recordFirstPartyAnalytics('form_start');} intentKey.current = null; if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) touched.current.add(event.target.name); }} encType="multipart/form-data" noValidate>
      {urgent ? <p className="mb-4 rounded-2xl border border-action/30 bg-white px-4 py-3 text-sm text-navy">Same-day onsite request: $175/hr, $350 minimum, subject to availability and written confirmation. Edit timing below.</p> : null}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <p className="mb-4 text-sm font-semibold text-navy">Contact and service details <span className="text-slate-500">(required fields marked *)</span></p>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Full name <span className="text-action">*</span></span>
          <input name="fullName" autoComplete="name" required maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Your name" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Company <span className="text-action">*</span></span>
          <input name="company" autoComplete="organization" required maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Your organization" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Business email <span className="text-action">*</span></span>
          <input name="email" type="email" autoComplete="email" required maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="you@company.com" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          Phone
          <input name="phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={40} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Optional callback number" />
        </label>
        <label className="grid gap-2 text-sm font-medium text-navy">
          <span>Site city <span className="text-action">*</span></span>
          <input name="siteCity" required maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Phoenix, Chandler, Mesa, etc." />
        </label>
        <label className="grid content-start gap-2 text-sm font-medium text-navy">
          <span>Service type <span className="text-action">*</span></span>
          <select name="serviceType" required defaultValue={initialUrgent ? "Onsite smart hands / break-fix" : ""} className="link-ring rounded-2xl border border-borderBrand bg-white px-4 py-3 text-sm text-ink">
            <option value="" disabled>Select a service type</option>
            {dispatchTypes.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
          <span className="text-xs text-slate-600">Not sure? A human will confirm the service before dispatch.</span>
        </label>
      </div>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        <span>What do you need help with? <span className="text-action">*</span></span>
        <textarea name="message" required rows={4} maxLength={3000} className="link-ring rounded-3xl border border-borderBrand px-4 py-3 text-sm leading-6 text-ink placeholder:text-slate-400" placeholder="Describe the issue, desired outcome or scope." />
      </label>
      <label className="mt-5 grid gap-2 text-sm font-medium text-navy">
        Requested timing / urgency (optional)
        <input name="requestedWindow" aria-label="Requested timing / urgency (optional)" defaultValue={initialUrgent ? "Same-day onsite requested" : ""} maxLength={160} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Timing, due-by requirement or access note" />
      </label>
      <details className="mt-5 rounded-2xl border border-borderBrand p-4">
        <summary className="link-ring cursor-pointer text-sm font-semibold text-navy">Add optional scheduling, ticket reference or attachment</summary>
        <div className="mt-4 grid gap-4">
        <label className="grid gap-2 text-sm font-medium text-navy">
          Site ZIP
          <input name="siteZip" inputMode="numeric" pattern="[0-9]{5}" maxLength={20} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="Optional ZIP" />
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

        </div>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        Scope / ticket number
        <input name="ticketNumber" maxLength={120} className="link-ring rounded-2xl border border-borderBrand px-4 py-3 text-sm text-ink placeholder:text-slate-400" placeholder="WO / dispatch / ticket reference" />
      </label>
      <label className="mt-6 grid gap-2 text-sm font-medium text-navy">
        Attachment
        <input name="attachment" type="file" accept={acceptedList} className="link-ring rounded-2xl border border-dashed border-borderBrand bg-slate-50 px-4 py-3 text-sm text-slate-600 file:mr-4 file:rounded-full file:border-0 file:bg-navy file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white" />
        <span className="text-xs font-normal text-slate-500">Accepted: PDF, JPG, JPEG, PNG. Max 10 MB.</span>
      </label>
        </div>
      </details>
      {state.error ? <div role="alert" className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</div> : null}
      {state.queued ? <div role="status" className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Local replay queue depth: {state.queueDepth}. Keep this browser available until the request replays.</div> : null}
      {queueStats.dead > 0 ? (
        <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          <p>{queueStats.dead} saved dispatch request(s) exhausted automatic attempts. They have NOT been confirmed or removed.</p>
          <button type="button" onClick={() => void retryExhausted()} disabled={isRetrying} className="mt-2 font-semibold underline disabled:opacity-50">{isRetrying ? 'Retrying saved dispatches…' : 'Retry exhausted dispatches now'}</button>
        </div>
      ) : null}
      {retryError ? <p className="mt-3 text-sm text-red-700" role="alert">{retryError}</p> : null}
      {queueStats.unavailable ? <p className="mt-3 text-sm text-red-700" role="alert">Stored dispatch queue cannot be read safely. Do not clear browser storage; contact dispatch for recovery.</p> : null}
      {queueStats.blockedConflicts.length > 0 ? (
        <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <p>These saved requests conflict with earlier or unverifiable receipts. They will not retry automatically. Keep them and contact <a href="mailto:dispatch@alreadyherellc.com" className="underline">dispatch@alreadyherellc.com</a> to reconcile before sending again.</p>
          <ul className="mt-2 list-disc pl-5">{queueStats.blockedConflicts.map(row=><li key={row.dispatchId}>{row.dispatchId}</li>)}</ul>
        </div>
      ) : null}
      {queueStats.blockedAttachments.length > 0 ? (
        <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <p>Earlier browser versions saved these requests without their attachment files. They will NOT replay automatically, and are not confirmed. Keep the saved records and contact <a href="mailto:dispatch@alreadyherellc.com" className="underline">dispatch@alreadyherellc.com</a> with the reference and original file to reconcile any previous submission before sending again.</p>
          <ul className="mt-2 list-disc pl-5">{queueStats.blockedAttachments.map((row) => <li key={row.dispatchId}>{row.dispatchId}: {row.fileNotice}</li>)}</ul>
        </div>
      ) : null}
      {state.success ? <div role="status" className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">Dispatch request submitted successfully.</div> : null}
      <div className="mt-8 flex flex-col gap-4 border-t border-borderBrand pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm leading-6 text-slate-500">Submitting a request does not authorize a dispatch. Scope, coverage and pricing are reviewed before confirmation.</p>
        <button type="submit" disabled={isSubmitting} className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3 text-sm font-semibold text-white transition hover:bg-navy disabled:cursor-not-allowed disabled:opacity-70">{isSubmitting ? 'Submitting...' : 'Send request'}</button>
      </div>
    </form>
  );
}
