import Link from 'next/link';
import { isPreviewIsolation } from '@/lib/preview-isolation';

interface Props {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

function getParam(params: { [key: string]: string | string[] | undefined }, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

export default async function ThankYouPage({ searchParams }: Props) {
  const params = await searchParams;
  const download = getParam(params, 'download');
  const offer = getParam(params, 'offer');
  const previewOnly = isPreviewIsolation() && getParam(params,'intake') === 'preview';
  const reviewOnly = getParam(params, 'intake') === 'review';
  const paymentSucceeded = getParam(params, 'payment') === 'success';
  const receiptHint=getParam(params,'receipt');
  const previewReceipt=previewOnly&&receiptHint&&/^AH-[A-Za-z0-9]{26,40}$/.test(receiptHint)?receiptHint:null;
  const testReturn=isPreviewIsolation()&&['complete','cancelled'].includes(getParam(params,'service_test')??'');

  const fieldOpsDownloads = download === 'field-ops' ? [
    { label: 'Field service work order', slug: 'work-order-template', source: 'csv' },
    { label: 'Technician intake & qualification', slug: 'technician-intake-template', source: 'csv' },
    { label: 'Equipment & asset record', slug: 'asset-register-template', source: 'csv' },
    { label: 'Field service closeout', slug: 'closeout-checklist', source: 'md' },
    { label: 'Contractor quote-to-cash checklist', slug: 'quote-to-cash-checklist', source: 'md' }
  ] : null;

  const heading = testReturn ? 'Stripe sandbox checkout returned.' : previewOnly ? 'Synthetic preview request recorded.' : fieldOpsDownloads
    ? 'Your field operations templates.'
    : offer === 'field-operations-workflow-review' || offer === 'equipment-lifecycle-assessment'
      ? 'Scope received.'
      : paymentSucceeded
        ? 'Payment received.'
        : reviewOnly ? 'Request received for service review.' : 'Submission received.';

  const body = testReturn ? 'This page does not prove payment. Return to the protected booking portal and verify the real Stripe test event. No live payment is recorded.' : previewOnly ? 'This record was saved in the isolated preview. No email, external action, customer request, or technician dispatch was sent.' : fieldOpsDownloads
    ? 'Open each ready-to-use form, replace the company logo, details and theme, enter your record, and save an editable copy or print a PDF. Raw import files are still available. Your Stripe receipt, not this download link, confirms any purchase.'
    : paymentSucceeded && !offer
      ? 'Thank you. Your payment went through, and Stripe will email your receipt. Already Here LLC will follow up to confirm scheduling and next steps.'
      : reviewOnly ? 'Your request was saved for a team member to confirm the correct service. No technician has been dispatched. Keep any original attachments until the reviewer requests them.'
      : 'The dispatch request has been submitted. If the coverage fit and schedule alignment are workable, the next step is dispatch confirmation.';

  const eyebrow = testReturn ? 'Test only' : previewOnly ? 'Preview only' : fieldOpsDownloads ? 'Template library' : paymentSucceeded && !offer ? 'Payment confirmed' : 'Submission received';

  return (
    <div className="container-shell py-20 lg:py-28">
      <div className="mx-auto max-w-3xl card p-8 text-center sm:p-12">
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="mt-6 text-4xl font-semibold tracking-tight text-navy">{heading}</h1>
        <p className="mt-5 text-base leading-7 text-slate-600">{body}</p>
        {previewReceipt&&<p className="mt-4 break-all rounded border p-3 text-sm" aria-label="Preview request reference">Request reference: {previewReceipt}<br/><span className="text-xs text-slate-600">Verify this reference in the protected booking workflow.</span></p>}
        {testReturn&&<p className="mt-4 text-sm"><Link href="/command-center/service-bookings" className="underline">Return to operator booking</Link></p>}

        {fieldOpsDownloads ? (
          <div className="mt-8 text-left">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Downloads</h2>
            <ul className="mt-3 grid gap-3">
              {fieldOpsDownloads.map((item) => (
                <li key={item.slug} className="rounded-2xl border border-borderBrand bg-white px-4 py-3">
                  <p className="text-sm font-semibold text-navy">{item.label}</p>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
                    <a href={`/templates/field-operations/${item.slug}.html`} className="link-ring font-semibold text-action hover:underline">Open editable form</a>
                    <a href={`/templates/field-operations/${item.slug}.html`} download className="link-ring text-navy hover:underline">Download template</a>
                    <a href={`/templates/field-operations/${item.slug}.${item.source}`} download className="link-ring text-navy hover:underline">Raw {item.source === 'csv' ? 'CSV' : 'Markdown'}</a>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link href="/services" className="link-ring inline-flex items-center justify-center rounded-full border border-borderBrand px-6 py-3 text-sm font-semibold text-navy">
            View Services
          </Link>
          <Link href="/" className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3 text-sm font-semibold text-white">
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
