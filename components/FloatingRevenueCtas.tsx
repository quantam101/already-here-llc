'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { siteConfig } from '@/lib/site';

export function FloatingRevenueCtas() {
  const pathname = usePathname();
  const [dismissed, setDismissed] = useState(false);
  // Only marketing landing routes, never intake/admin/portal/confirmation screens.
  // The fixed mobile actions are compact; desktop navigation already contains the CTA.
  if (dismissed || !pathname || !['/', '/services', '/who-we-serve', '/coverage', '/project-gallery', '/capability-statement', '/industries'].includes(pathname)) return null;

  return (
    <div data-testid="mobile-quick-actions" className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-white/20 bg-[#071B34] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-lg md:hidden">
      <a href={siteConfig.phoneHref} className="link-ring flex min-h-11 flex-1 items-center justify-center rounded-xl border border-white/35 px-3 py-2 text-sm font-semibold text-white">Call</a>
      <Link href="/dispatch" className="link-ring flex min-h-11 flex-1 items-center justify-center rounded-xl bg-[#1B66FF] px-3 py-2 text-sm font-semibold text-white">Request quote</Link>
      <button type="button" aria-label="Dismiss quick actions" onClick={() => setDismissed(true)} className="link-ring min-h-11 min-w-11 rounded-xl text-white">×</button>
    </div>
  );
}
