'use client';

import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';

// Vercel Analytics records the page URL, query included. Links that carry a secret must not
// leave one there: an upload ticket (/docs/upload?t=), a password recovery token
// (/reset-password?token_hash=), an invite code (/join/<code>, ?join=), auth codes. The URL is
// kept with those parts taken out, so the page still counts.
const SECRET_PARAMS = ['t', 'token', 'token_hash', 'code', 'join', 'access_token', 'refresh_token'];

export function scrubUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    for (const k of SECRET_PARAMS) u.searchParams.delete(k);
    u.hash = '';
    if (u.pathname.startsWith('/join/')) u.pathname = '/join/[code]';
    // Batch 3: the owner page's link is its token
    if (u.pathname.startsWith('/portal/')) u.pathname = '/portal/[token]';
    return u.toString();
  } catch {
    return null;
  }
}

export function SiteAnalytics() {
  return (
    <Analytics
      beforeSend={(event) => {
        const url = scrubUrl(event.url);
        return url ? { ...event, url } : null;
      }}
    />
  );
}

// Speed Insights sends the page URL too: the same parts taken out (Batch 3: the owner portal's token)
export function SiteSpeedInsights() {
  return (
    <SpeedInsights
      beforeSend={(event) => {
        const url = scrubUrl(event.url);
        return url ? { ...event, url } : null;
      }}
    />
  );
}
