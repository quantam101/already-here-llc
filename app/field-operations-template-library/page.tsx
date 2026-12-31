import { Metadata } from 'next';
import { StripePaymentButton } from '@/components/StripePaymentButton';
import { siteConfig } from '@/lib/site';
import { templateCampaignMetadata } from '@/lib/dispatch-campaign-attribution';

export const metadata: Metadata = {
  alternates: { canonical: '/field-operations-template-library' },
  title: 'Field Operations Template Library',
  description: 'Professional editable field operations forms with customizable company logo, contact details and themes, print/PDF, and vendor-neutral CSV and Markdown import files.'
};

const baseUrl = siteConfig.url.replace(/\/$/, '');

const schema = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Field Operations Template Library',
  description: 'Vendor-neutral field operations templates for work orders, technician intake, asset registers, closeout, and quote-to-cash.',
  brand: { '@type': 'Brand', name: 'Already Here LLC' },
  offers: [
    {
      '@type': 'Offer',
      name: 'Starter',
      price: '49.00',
      priceCurrency: 'USD',
      priceValidUntil: '2027-08-15',
      availability: 'https://schema.org/InStock',
      url: `${baseUrl}/field-operations-template-library`
    },
    {
      '@type': 'Offer',
      name: 'Professional',
      price: '129.00',
      priceCurrency: 'USD',
      priceValidUntil: '2027-08-15',
      availability: 'https://schema.org/InStock',
      url: `${baseUrl}/field-operations-template-library`
    },
    {
      '@type': 'Offer',
      name: 'Company',
      price: '349.00',
      priceCurrency: 'USD',
      priceValidUntil: '2027-08-15',
      availability: 'https://schema.org/InStock',
      url: `${baseUrl}/field-operations-template-library`
    }
  ]
};

const files = [
  { label: 'Field service work order', slug: 'work-order-template', source: 'csv', description: 'Customer, scope, scheduling and technician assignment.' },
  { label: 'Technician intake & qualification', slug: 'technician-intake-template', source: 'csv', description: 'Skills, credentials, tools, availability and rates.' },
  { label: 'Equipment & asset record', slug: 'asset-register-template', source: 'csv', description: 'Serials, ownership, location and maintenance dates.' },
  { label: 'Field service closeout', slug: 'closeout-checklist', source: 'md', description: 'Evidence, QA, customer approval, closeout and billing.' },
  { label: 'Contractor quote-to-cash checklist', slug: 'quote-to-cash-checklist', source: 'md', description: 'Track lead, quote, delivery, invoice and payment.' }
];

const tiers = [
  {
    name: 'Starter',
    priceCents: 4900,
    stripePriceId: 'price_1UZV8GLCbDeoJgURmYvwEaqb',
    price: '$49',
    description: 'Core templates for a single operator or small crew.',
    features: ['Work order template', 'Technician intake template', 'Closeout checklist']
  },
  {
    name: 'Professional',
    priceCents: 12900,
    stripePriceId: 'price_1UZV8GLCbDeoJgURV8vhmTGh',
    price: '$129',
    description: 'Full template set plus asset register and quote-to-cash checklist.',
    features: ['All Starter files', 'Asset register template', 'Quote-to-cash checklist', 'Email support']
  },
  {
    name: 'Company',
    priceCents: 34900,
    stripePriceId: 'price_1UZV8GLCbDeoJgURPkTw9bEo',
    price: '$349',
    description: 'Multi-user license plus custom deployment guidance.',
    features: ['All Professional files', 'Multi-site license', '1-hour implementation walkthrough', '60 days of async support']
  }
];

export default async function FieldOperationsTemplateLibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const trackedMetadata = templateCampaignMetadata(await searchParams);
  return (
    <main className="min-h-screen bg-white text-ink">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />

      <section className="border-b border-borderBrand bg-soft">
        <div className="container-shell py-16 lg:py-24">
          <p className="eyebrow">Owned Digital Product</p>
          <h1 className="mt-5 max-w-4xl text-4xl font-semibold tracking-tight text-navy sm:text-5xl">Field Operations Template Library</h1>
          <p className="mt-6 max-w-3xl text-lg leading-8 text-slate-600">
            Complete, professional forms ready for your logo, company details, colors and job information. Fill them in your browser, save an editable offline copy, or print a finished PDF. Original CSV and Markdown files remain available for importing into your existing tools.
          </p>
        </div>
      </section>

      <section className="container-shell py-16 lg:py-24">
        <div className="grid gap-12 lg:grid-cols-2">
          <div className="card p-8 sm:p-10">
            <h2 className="section-title text-navy">What is included</h2>
            <ul className="mt-6 grid gap-4">
              {files.map((item) => (
                <li key={item.slug} className="rounded-2xl border border-borderBrand p-4">
                  <p className="font-semibold text-navy">{item.label}</p>
                  <p className="mt-1 text-sm leading-6 text-slate-600">{item.description}</p>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm font-semibold">
                    <a href={`/templates/field-operations/${item.slug}.html`} className="link-ring rounded-lg bg-action px-3 py-2 text-white hover:opacity-90">Open editable form</a>
                    <a href={`/templates/field-operations/${item.slug}.html`} download className="link-ring rounded-lg border border-borderBrand px-3 py-2 text-navy hover:text-action">Download template</a>
                    <a href={`/templates/field-operations/${item.slug}.${item.source}`} download className="link-ring rounded-lg px-3 py-2 text-action hover:underline">Raw {item.source === 'csv' ? 'CSV' : 'Markdown'} import</a>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-sm leading-6 text-slate-600">
              Preview the editable forms at no charge. Change the logo, company details and theme, enter your information, then save locally or print. Entries are not submitted to Already Here LLC. Paid tiers retain their existing license and support terms.
            </p>
          </div>

          <div className="card p-8 sm:p-10">
            <h2 className="section-title text-navy">How it works</h2>
            <ol className="mt-6 grid list-decimal gap-3 pl-5 text-sm text-slate-700">
              <li>Select the tier that matches your team size and support needs.</li>
              <li>Complete checkout. You will be redirected to a download page.</li>
              <li>Open a complete form, replace the logo, company information and theme, and fill in the job details.</li>
              <li>Save an editable offline copy or print a PDF. Use the raw files for import into your existing tools.</li>
            </ol>
          </div>
        </div>

        <div className="mt-16 grid gap-8 md:grid-cols-3">
          {tiers.map((tier) => (
            <div key={tier.name} className="flex flex-col rounded-3xl border border-borderBrand bg-white p-6 sm:p-8">
              <h3 className="text-xl font-semibold text-navy">{tier.name}</h3>
              <p className="mt-2 text-3xl font-semibold text-navy">{tier.price}</p>
              <p className="mt-2 text-sm text-slate-600">{tier.description}</p>
              <ul className="mt-6 flex-1 grid gap-2 text-sm text-slate-700">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <span className="text-action">&#10003;</span>
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <StripePaymentButton
                  amount={tier.priceCents}
                  priceId={tier.stripePriceId}
                  productName={`Field Operations Template Library — ${tier.name}`}
                  description={`${tier.name} tier: ${tier.features.join(', ')}`}
                  successPath="/thank-you?download=field-ops"
                  cancelPath="/field-operations-template-library"
                  metadata={{ tier: tier.name, product: 'field-operations-template-library', ...trackedMetadata }}
                >
                  Buy {tier.name} — {tier.price}
                </StripePaymentButton>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-10 text-center text-sm text-slate-500">
          All purchases are processed securely through Stripe. Prices are one-time unless otherwise noted. Templates are delivered as immediate downloads.
        </p>
      </section>
    </main>
  );
}
