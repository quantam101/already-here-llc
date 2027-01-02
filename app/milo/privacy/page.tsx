import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Milo Privacy Policy',
  description: 'Privacy policy for the Milo learning app by Already Here LLC. Milo collects no personal data.',
  alternates: {
    canonical: '/milo/privacy'
  }
};

export default function MiloPrivacyPage() {
  return (
    <div className="container-shell py-16 lg:py-24">
      <span className="eyebrow">Milo Privacy Policy</span>
      <h1 className="section-title mt-5">Milo Privacy Policy</h1>
      <div className="mt-10 card p-8 sm:p-10">
        <div className="space-y-8 text-sm leading-7 text-slate-600">
          <p>Effective January 2, 2027. Milo is designed for children and families.</p>
          <section>
            <h2 className="text-lg font-semibold text-navy">Data collection</h2>
            <p className="mt-3">
              Milo collects no personal data. There is no child account, no advertising, no chat, no analytics or
              tracking SDK, no location, camera, microphone, contacts, or advertising ID use.
            </p>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-navy">On-device storage</h2>
            <p className="mt-3">
              Progress, Milo customization, habit check-offs, and parent settings are stored only on the device.
              Journal choice is a routine check-off only; journal content is not transmitted. A parent can export or
              reset local progress in the Grown-ups area.
            </p>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-navy">Sharing and sale</h2>
            <p className="mt-3">No data is shared or sold because no personal data is collected.</p>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-navy">Children</h2>
            <p className="mt-3">
              The app is built to comply with Google Play Families policy and COPPA principles: no personal
              information collection from children, no personalized advertising, and parent controls behind a grown-up
              gate.
            </p>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-navy">Contact</h2>
            <p className="mt-3">
              Already Here LLC, 429 N 18th Dr, Phoenix, AZ 85007 — dispatch@alreadyherellc.com — (602) 882-2920.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
