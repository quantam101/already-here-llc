'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { isTrackingExcludedPath } from '@/lib/analytics';

export function UmamiAnalytics() {
  const pathname = usePathname();
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;

  if (isTrackingExcludedPath(pathname) || !websiteId) {
    return null;
  }

  return (
    <Script
      defer
      src={process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL ?? 'https://cloud.umami.is/script.js'}
      data-website-id={websiteId}
      strategy="afterInteractive"
    />
  );
}
