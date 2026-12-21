import { createPublicClient } from '@/lib/supabase/public';
import { createAdminClient } from '@/lib/supabase/admin';

// Batch 3 (5c): the owner portal's data. The token is checked by the database (owner_portal_view, 0118),
// which returns only this boat's parts and its final report; the service role then signs exactly the
// paths that came back (photos and the report), nothing else. No staff names, no notes; prices only
// where the link allows them.

export type PortalPart = { number: number; label: string | null; area: string | null; stage: string | null; disposition: string | null; photo: string | null };
export type PortalData = {
  boat: { name: string; vessel: string | null; status: string | null; due_date: string | null; completed_at: string | null; started: string | null };
  shop: string | null;
  label: string;
  parts: PortalPart[];
  report: { pdf_path: string | null; final_at: string | null; recommendations: string | null } | null;
  prices: { pricing_on: boolean; lines: { kind?: string; description?: string; qty?: number; unit_price?: number }[]; tax_label: string | null; tax_rate: number | null; currency: string | null; priced_pdf_path: string | null } | null;
};

export const STAGES: { code: string; label: string }[] = [
  { code: 'scanned', label: 'Recorded' },
  { code: 'removed_decommissioned', label: 'Removed' },
  { code: 'ready_for_install', label: 'Ready to go back' },
  { code: 'installed_commissioned', label: 'Back on' },
];
export const DECISIONS: Record<string, string> = {
  do_not_remove: 'Stays on',
  refurbish: 'Refurbished',
  replace: 'Replaced',
  remove_and_reinstall: 'Off and back on',
};

const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;

export async function loadPortal(token: string): Promise<{ data: PortalData; photos: Record<string, string>; reportUrl: string | null } | null> {
  if (!TOKEN.test(token)) return null;
  const { data, error } = await createPublicClient().rpc('owner_portal_view', { _token: token });
  if (error || !data) return null;
  const d = data as PortalData;
  const admin = createAdminClient();
  const photos: Record<string, string> = {};
  let reportUrl: string | null = null;
  if (admin) {
    // one small picture per part (a thumbnail transform needs one signed URL each)
    const paths = [...new Set(d.parts.map((p) => p.photo).filter((p): p is string => !!p))].slice(0, 300);
    for (let i = 0; i < paths.length; i += 12) {
      await Promise.all(
        paths.slice(i, i + 12).map(async (p) => {
          const { data: s } = await admin.storage.from('photos').createSignedUrl(p, 3600, { transform: { width: 480, quality: 70 } });
          if (s?.signedUrl) photos[p] = s.signedUrl;
        }),
      );
    }
    const pdf = (d.prices?.pricing_on && d.prices.priced_pdf_path) || d.report?.pdf_path || null;
    if (pdf) {
      const { data: s } = await admin.storage.from('reports').createSignedUrl(pdf, 3600);
      reportUrl = s?.signedUrl ?? null;
    }
  }
  return { data: d, photos, reportUrl };
}

/** Cents to "$12.50 CAD". Price lines hold dollars (unit_price); totals are added up in cents, like the app. */
export function money(cents: number, currency: string | null): string {
  const c = currency && /^[A-Z]{3}$/.test(currency) ? currency : 'CAD';
  return `$${(cents / 100).toFixed(2)} ${c}`;
}
export function lineCents(l: { qty?: number; unit_price?: number }): number {
  const q = Number.isFinite(Number(l.qty)) ? Number(l.qty) : 0;
  const u = Number.isFinite(Number(l.unit_price)) ? Math.round(Number(l.unit_price) * 100) : 0;
  return Math.round(q * u);
}
