import { isPreviewIsolation } from '@/lib/preview-isolation';
import type { Metadata } from 'next';
import Link from 'next/link';
import { DispatchForm } from '@/components/DispatchForm';
import { sameDayDispatchHref } from '@/lib/dispatch-campaign-attribution';
import { pricingTiers, siteConfig } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Request IT Support or Field Dispatch',
  description:
    'Request managed IT support, an MSP consultation, project work, remote technical support, or onsite field service from Already Here LLC in Phoenix.',
  alternates: { canonical: '/dispatch' }
};

const servicePaths = [
  {
    title: 'Managed IT / Recurring Support',
    body: 'For organizations evaluating ongoing IT support, administration, maintenance, vendor coordination, security, cloud, network, or systems ownership.'
  },
  {
    title: 'Remote Support / Administration',
    body: 'For user, endpoint, server, network, Microsoft 365, cloud, identity, access, configuration, troubleshooting, or escalation needs.'
  },
  {
    title: 'Projects / Migration / Remediation',
    body: 'For defined infrastructure, refresh, rollout, migration, remediation, vendor, documentation, or technology-change work.'
  },
  {
    title: 'Onsite / Same-Day Field Service',
    body: 'For smart hands, break/fix, site visits, physical troubleshooting, installations, equipment replacement, surveys, rollouts, and field closeout.'
  }
] as const;

export default async function DispatchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const urgent = params.intent === "same-day";
  const sameDayHref = sameDayDispatchHref(params);
  return (
    <div className="container-shell py-10 lg:py-14">
      <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
        <div className="lg:col-span-2">
          {isPreviewIsolation() && <p role="status" className="mb-4 rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm font-semibold text-amber-900">Isolated preview only. Use synthetic example.invalid data. No attachments, email, external notification or technician dispatch will be sent.</p>}
          <span className="eyebrow">IT support & service intake</span>
          <h1 className="section-title mt-5">Request a quote or IT support.</h1>
          <p className="section-copy">
            Tell us what you need. We will review your request, confirm availability and pricing, and route it for managed IT, remote support, project work or onsite dispatch.
          </p>

        </div>
        <div className="order-last lg:order-none">
          <section className="card p-6" aria-labelledby="service-path-heading">
            <h2 id="service-path-heading" className="grid-label mb-4">Service paths</h2>
            <div className="grid gap-3">
              {servicePaths.map((path) => (
                <div key={path.title} className="rounded-2xl border border-borderBrand bg-soft p-4">
                  <h3 className="text-sm font-semibold text-navy">{path.title}</h3>
                  <p className="mt-2 text-xs leading-6 text-slate-600">{path.body}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="mt-6 card p-6" aria-labelledby="pricing-heading">
            <h2 id="pricing-heading" className="grid-label mb-4">Onsite & project pricing</h2>
            <p className="mb-5 text-sm leading-7 text-slate-600">
              Recurring managed services are scoped separately based on the environment, users, devices, responsibilities, service requirements, and support model. The rates below apply to field and project work, where pricing varies by scope, travel, access, priority, and closeout requirements.
            </p>
            <p className="mb-5 rounded-2xl border border-borderBrand bg-white px-4 py-3 text-sm leading-6 text-navy">
              Rates do not stack: each visit is billed at one rate, the highest tier that applies, and that rate is confirmed in writing before dispatch.
            </p>
            <div className="grid gap-3">
              {pricingTiers.map((tier) => (
                <div key={tier.label} className="rounded-2xl border border-borderBrand bg-soft p-4">
                  <div className="mb-1 flex items-center justify-between gap-4">
                    <span className="text-sm font-medium text-navy">{tier.label}</span>
                    <span className="text-xs font-semibold text-action">{tier.value}</span>
                  </div>
                  <p className="text-xs text-slate-500">{tier.note}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="mt-6 rounded-3xl border border-borderBrand bg-soft p-6" aria-labelledby="urgent-heading">
            <h2 id="urgent-heading" className="grid-label mb-3">Urgent onsite requests</h2>
            <p className="mb-4 text-sm leading-7 text-slate-600">
              For urgent or same-day onsite requirements, use the rapid-dispatch path or call directly so timing and coverage can be assessed immediately.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link href={sameDayHref} className="link-ring inline-flex items-center justify-center rounded-full bg-action px-5 py-3 text-sm font-semibold text-white">Same-Day Onsite Support</Link>
              <a href={siteConfig.phoneHref} className="link-ring inline-flex items-center justify-center rounded-full border border-borderBrand bg-white px-5 py-3 text-sm font-semibold text-navy">{siteConfig.phoneDisplay}</a>
            </div>
          </section>

          <section className="mt-6 rounded-3xl border border-borderBrand bg-soft p-6" aria-labelledby="after-submit-heading">
            <h2 id="after-submit-heading" className="grid-label mb-3">After you submit</h2>
            <ul className="space-y-3 text-sm text-slate-600">
              {[
                'The request is classified as managed services, remote support, project work, or onsite field service.',
                'Scope, environment, responsibilities, timing, access needs, and service fit are reviewed.',
                'You receive confirmation, next-step questions, scheduling information, or a consultation path.',
                'Approved work proceeds with clear communication and usable technical documentation.'
              ].map((step, index) => (
                <li key={step} className="flex gap-3">
                  <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-navy text-[10px] font-bold text-white">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="min-w-0">
          <p className="mb-3 rounded-2xl border border-action/30 bg-white px-5 py-4 text-sm font-semibold leading-6 text-navy">
            Our reply target is one business hour, 7am–6pm Arizona time, Monday–Friday. Need someone onsite today? Use <Link href={sameDayHref} className="text-action underline">Same-Day Onsite Support</Link> or call {siteConfig.phoneDisplay}.
          </p>
          <p className="mb-6 rounded-2xl border border-borderBrand bg-soft px-5 py-4 text-sm leading-6 text-slate-600">
            Start with the required contact and request details. Add scheduling, access or files if they are available.
          </p>
          <DispatchForm urgent={urgent} />
        </div>
      </div>
    </div>
  );
}
