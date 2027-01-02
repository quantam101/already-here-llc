'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { isTrackingExcludedPath } from '@/lib/analytics';

function isGa4MeasurementId(value: string | undefined): value is string {
  return Boolean(value && /^G-[A-Z0-9]+$/i.test(value.trim()));
}

export function GoogleAnalytics() {
  const pathname = usePathname();
  const measurementId = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID?.trim();

  if (isTrackingExcludedPath(pathname) || !isGa4MeasurementId(measurementId)) {
    return null;
  }

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`}
        strategy="afterInteractive"
      />
      <Script id="already-here-ga4" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${measurementId}', {
  send_page_view: false,
  transport_type: 'beacon'
});`}
      </Script>
    </>
  );
}
