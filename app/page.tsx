import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { SiteFaq } from '@/components/SiteFaq';
import { representativeWork, siteConfig } from '@/lib/site';
import { defaultOgImage } from '@/lib/og';

const pageDescription =
  'Phoenix MSP with 30+ years of IT experience: managed IT support, help desk, Microsoft 365 and cloud, security hardening, and onsite technical support.';

export const metadata: Metadata = {
  title: 'Phoenix Managed IT Services | MSP, Security & Onsite Support',
  description: pageDescription,
  applicationName: siteConfig.name,
  keywords: [
    'Phoenix managed IT services',
    'Phoenix MSP',
    'managed service provider Phoenix',
    'business IT support Phoenix',
    'IT help desk Phoenix',
    'remote IT support',
    'network administration',
    'systems administration',
    'Microsoft 365 support',
    'cloud IT support',
    'IT security services',
    'endpoint management',
    'firewall support',
    'Wi-Fi support',
    'onsite IT support Phoenix',
    'technical field operations',
    'multi-site IT support'
  ],
  alternates: { canonical: 'https://www.alreadyherellc.com' },
  openGraph: {
    images: [defaultOgImage],
    title: 'Phoenix Managed IT Services | Already Here LLC',
    description: pageDescription,
    url: 'https://www.alreadyherellc.com',
    siteName: siteConfig.name,
    type: 'website'
  },
  twitter: {
    images: [defaultOgImage],
    card: 'summary_large_image',
    title: 'Phoenix Managed IT Services | Already Here LLC',
    description: pageDescription
  }
};

const coreServices = [
  {
    title: 'Managed IT & Help Desk',
    body: 'Remote user support, endpoint and systems administration, monitoring, maintenance, lifecycle work, documentation, and technical escalation.',
    href: '/services#managed-it'
  },
  {
    title: 'Cybersecurity & Risk Reduction',
    body: 'Security hardening, identity and access support, MFA, firewall and network security, secure configuration, troubleshooting, and remediation.',
    href: '/services#security'
  },
  {
    title: 'Microsoft 365, Cloud & Identity',
    body: 'Administration and support for Microsoft 365, cloud services, accounts, permissions, identity, collaboration, migrations, and change.',
    href: '/services#cloud'
  },
  {
    title: 'Network & Infrastructure',
    body: 'LAN, switching, routing, VLAN, Wi-Fi, firewall, server, storage, endpoint, and infrastructure administration and troubleshooting.',
    href: '/services#infrastructure'
  },
  {
    title: 'IT Strategy, Projects & Vendors',
    body: 'Technology planning, standards, documentation, vendor coordination, infrastructure projects, migrations, refreshes, and remediation.',
    href: '/services#strategy'
  },
  {
    title: 'Onsite IT & Field Operations',
    body: 'Smart hands, break/fix, deployments, rollouts, surveys, retail technology, multi-site work, and structured closeout when physical access is required.',
    href: '/services#field-operations'
  }
] as const;

const audiences = [
  { title: 'Businesses & internal IT teams', body: 'Get managed IT, security and hands-on support without juggling multiple vendors.', link: '/who-we-serve', action: 'Find your IT solution' },
  { title: 'MSPs, vendors & integrators', body: 'Extend your team with Phoenix-area smart hands, white-label dispatch and documented closeout.', link: '/partner-with-us', action: 'Explore MSP partnerships' },
  { title: 'Multi-site operators', body: 'Coordinate network, retail, infrastructure and equipment deployments by approved scope.', link: '/rollout-support', action: 'Plan a rollout' },
] as const;

const workflow = [
  ['Share your request', 'Tell us the location, issue, timing and desired outcome.'],
  ['Confirm scope', 'We assess coverage, access and requirements and agree on pricing in writing.'],
  ['Coordinate the work', 'Approved requests are routed to the appropriate technical resources.'],
  ['Document completion', 'Receive the agreed notes, photos and sign-off; escalate unresolved items.'],
] as const;

export default function HomePage() {
  return (
    <>
      <section className="border-b border-borderBrand">
        <div className="container-shell grid items-center gap-8 py-10 sm:py-14 lg:grid-cols-[1.05fr_0.95fr] lg:py-16">
          <div>
            <span className="eyebrow">Phoenix managed IT & onsite field services</span>
            <h1 className="mt-4 max-w-3xl text-4xl font-bold leading-tight tracking-tight text-navy sm:text-5xl lg:text-[3.4rem]">
              IT support that keeps your business running.
            </h1>
            <p className="mt-4 max-w-xl text-lg leading-7 text-slate-600">
              One accountable partner for remote IT, cybersecurity, networks and onsite technical support. For Phoenix businesses, internal IT teams and MSP partners.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link href="/dispatch" className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-navy">Request a Quote</Link>
              <Link href="/dispatch?intent=same-day#request-form" className="link-ring inline-flex items-center justify-center rounded-full border border-borderBrand px-6 py-3.5 text-sm font-semibold text-navy transition hover:border-action">Need a technician today?</Link>
            </div>
            <p className="mt-4 text-sm text-slate-600">Onsite availability and pricing are confirmed before dispatch. Call <a className="link-ring font-semibold underline" href={siteConfig.phoneHref}>{siteConfig.phoneDisplay}</a>.</p>
          </div>
          <figure className="card overflow-hidden">
            <div className="relative aspect-[16/10]">
              <Image src="/images/gallery-professional/hpe-infrastructure.jpg" alt="Representative server infrastructure environment" fill preload sizes="(min-width: 1024px) 45vw, 100vw" className="object-cover" />
            </div>
            <figcaption className="px-5 py-4 text-sm leading-6 text-slate-600">
              Representative infrastructure imagery. <Link href="/project-gallery" className="link-ring font-semibold text-action underline">Explore field-work examples.</Link>
            </figcaption>
          </figure>
        </div>
        <div className="proof-light border-y border-borderBrand">
          <div className="container-shell grid grid-cols-2 gap-3 py-4 text-center sm:grid-cols-5">
            {['30+ years IT experience', 'Operating since 2013', 'Veteran-owned', 'Commercially insured'].map((badge) => (
              <div key={badge} className="rounded-2xl border border-borderBrand p-3 text-xs font-bold sm:text-sm">{badge}</div>
            ))}
            <a href="https://www.bbb.org/us/az/phoenix/profile/information-technology-services/already-here-llc-1126-1000113680" className="link-ring rounded-2xl border border-borderBrand p-3 text-xs font-bold underline sm:text-sm">A+ BBB rating <span className="block text-xs font-normal">Not BBB accredited</span></a>
          </div>
        </div>
      </section>

      <section className="container-shell py-10 sm:py-14" aria-labelledby="audience-heading">
        <span className="eyebrow">Who we serve</span>
        <h2 id="audience-heading" className="section-title mt-4">The right support for your team.</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {audiences.map((item) => (
            <Link key={item.title} href={item.link} className="card link-ring p-5 transition hover:border-action">
              <h3 className="text-xl font-semibold text-navy">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{item.body}</p>
              <span className="mt-4 inline-flex text-sm font-semibold text-action">{item.action} →</span>
            </Link>
          ))}
        </div>
        <p className="mt-5 text-sm text-slate-600">Field technician or partner company applying for work? <Link href="/technician-network" className="link-ring font-semibold text-action underline">Join the technician network.</Link> Applications are screened before assignments are approved.</p>
      </section>

      <section className="proof-light border-y border-borderBrand" aria-labelledby="proof-heading">
        <div className="container-shell py-10 sm:py-14">
          <p className="grid-label">Representative execution history</p>
          <h2 id="proof-heading" className="section-title mt-3">Experience behind the work.</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {representativeWork.slice(0, 3).map(({ tag, client, scope }) => (
              <article key={scope} className="rounded-2xl border border-borderBrand p-5">
                <p className="proof-label text-xs font-bold uppercase tracking-wide">{tag}</p>
                <h3 className="mt-2 text-lg font-semibold">{client}</h3>
                <p className="proof-muted mt-2 text-sm leading-6">{scope}</p>
              </article>
            ))}
          </div>
          <p className="proof-muted mt-4 text-xs leading-5">Project references describe execution history; they do not imply current preferred-vendor, channel-partner or certification status.</p>
          <div className="mt-4 flex flex-wrap gap-5 text-sm font-semibold">
            <Link href="/project-gallery" className="link-ring text-action underline">Project gallery</Link>
            <Link href="/capability-statement" className="link-ring text-action underline">Capability statement</Link>
          </div>
        </div>
      </section>

      <section className="container-shell py-10 sm:py-14" aria-labelledby="services-heading">
        <span className="eyebrow">Managed IT capabilities</span>
        <h2 id="services-heading" className="section-title mt-4">Support from the help desk to the physical site.</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {coreServices.map((service) => (
            <Link key={service.title} href={service.href} className="card link-ring p-5 transition hover:border-action">
              <h3 className="text-lg font-semibold text-navy">{service.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{service.body}</p>
              <span className="mt-4 inline-flex text-sm font-semibold text-action">Explore service →</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="proof-light border-y border-borderBrand" aria-labelledby="workflow-heading">
        <div className="container-shell py-10 sm:py-14">
          <p className="grid-label">How it works</p>
          <h2 id="workflow-heading" className="section-title mt-3">From request to documented closeout.</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {workflow.map(([title, body], index) => (
              <li key={title} className="rounded-2xl border border-borderBrand p-5">
                <span className="proof-label text-sm font-bold">0{index + 1}</span>
                <h3 className="mt-2 text-lg font-semibold">{title}</h3>
                <p className="proof-muted mt-2 text-sm leading-6">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="container-shell py-10 sm:py-14">
        <div className="card grid gap-5 p-6 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <h2 className="section-title">Ready to discuss your IT needs?</h2>
            <p className="section-copy">Phoenix metro is our core service area. Broader remote and project coverage is assessed by scope. <Link href="/coverage" className="link-ring text-action underline">View coverage.</Link></p>
          </div>
          <div className="flex flex-col gap-3">
            <Link href="/dispatch" className="link-ring inline-flex items-center justify-center rounded-full bg-action px-6 py-3 text-sm font-semibold text-white">Request a Quote</Link>
            <Link href="/rfq" className="link-ring inline-flex items-center justify-center rounded-full border border-borderBrand px-6 py-3 text-sm font-semibold text-navy">Request Project RFQ</Link>
          </div>
        </div>
      </section>
      <SiteFaq />
    </>
  );
}
