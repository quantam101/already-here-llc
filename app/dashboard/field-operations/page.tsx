import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Field Operations Forms',
  robots: { index: false, follow: false },
};

const forms = [
  { title: "Work order", stage: "Dispatch intake and assignment preparation", file: "work-order-template.html" },
  { title: "Technician intake", stage: "Applicant or partner screening; does not approve dispatch", file: "technician-intake-template.html" },
  { title: "Asset register", stage: "Equipment inventory and lifecycle evidence", file: "asset-register-template.html" },
  { title: "Closeout checklist", stage: "Work-order completion evidence and review", file: "closeout-checklist.html" },
  { title: "Quote-to-cash checklist", stage: "Quote, invoice and payment reconciliation", file: "quote-to-cash-checklist.html" },
];

export default function FieldOperationsForms() {
  return (
    <main className="container-shell py-16 lg:py-24">
      <Link href="/dashboard" className="text-action underline">Back to dashboard</Link>
      <h1 className="section-title mt-5">Field operations forms</h1>
      <p className="section-copy">Five branded, editable forms for the existing dispatch and business workflow.</p>
      <section className="mt-8 rounded-2xl border border-borderBrand bg-soft p-6">
        <h2 className="font-semibold text-navy">One operational record</h2>
        <p className="mt-2 text-sm text-slate-700">Create or verify the record in the authorized dispatch system first. Copy only the required record reference into a blank form yourself; save or print the completed document to an approved secure location. The forms do not upload data or change assignments, clearance, ticket status, invoices or payment records.</p>
        <p className="mt-2 text-sm text-slate-700">Forms open in a new tab. Download a blank copy while online if you need offline access. Do not enter sensitive information on shared or untrusted devices.</p>
      </section>
      <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {forms.map((form) => (
          <section key={form.file} className="card p-6">
            <h2 className="text-lg font-semibold text-navy">{form.title}</h2>
            <p className="mt-2 text-sm text-slate-600">{form.stage}</p>
            <a href={`/templates/field-operations/${form.file}`} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="mt-4 inline-flex rounded-full border border-action px-4 py-2 text-sm font-semibold text-action hover:bg-action/5">Open {form.title} (new tab)</a>
          </section>
        ))}
      </div>
    </main>
  );
}
