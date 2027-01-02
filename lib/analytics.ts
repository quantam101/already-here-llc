'use client';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

type AnalyticsParameters = Record<string, string | number | boolean | undefined>;

// Routes that must load no analytics/tracking at all (TrafficTracker,
// Google Analytics, Umami). The Milo privacy policy promises no tracking,
// so its own page must not be tracked either.
const TRACKING_EXCLUDED_PATHS = new Set(['/milo/privacy']);

export function isTrackingExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return TRACKING_EXCLUDED_PATHS.has(normalized);
}

function dispatch(command: unknown[]) {
  if (typeof window === 'undefined') return;
  if (typeof window.gtag === 'function') {
    window.gtag(...command);
    return;
  }

  window.setTimeout(() => {
    if (typeof window.gtag === 'function') window.gtag(...command);
  }, 500);
}

export function trackPageView(path: string) {
  if (isTrackingExcludedPath(path)) return;
  dispatch(['event', 'page_view', {
    page_path: path,
    page_location: window.location.href,
    page_title: document.title
  }]);
}

export function trackAnalyticsEvent(name: string, parameters: AnalyticsParameters = {}) {
  dispatch(['event', name, parameters]);
}
