import { createAdminClient } from '@/lib/supabase/admin';

// Batch 2 #1 (ReFitIQ app): a PDF cannot be picked on the phones in the field (no document picker
// in the binaries), so the app asks the database for a one-time upload ticket
// (create_document_upload_ticket, 30 minutes) and opens /docs/upload?t=<ticket> here. These routes
// check the ticket with the service role (_document_ticket: unused, unexpired, and its owner may
// still add documents to that boat), sign direct uploads into the private `documents` bucket under
// <job>/<document>/, and file the document (_document_from_ticket). The browser never holds a
// session or the service key; the ticket is the only thing it carries.

export type TicketInfo = {
  ok: true;
  user_id: string;
  user_name: string | null;
  job_id: string;
  job_name: string;
  shop_id: string;
  capture_id: string | null;
  capture_number: number | null;
  capture_label: string | null;
  document_id: string;
  kind: string;
  expires_at: string;
};
export type TicketRefusal = { ok: false; reason: 'unknown' | 'used' | 'expired' | 'no_access' | 'bad' | 'unconfigured' };

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PAGES = 300;
export const KINDS = ['manual', 'drawing', 'installation', 'torque_specs', 'sealant', 'data_sheet', 'other'] as const;

export async function checkTicket(token: string | null | undefined): Promise<TicketInfo | TicketRefusal> {
  if (!token || !UUID_RE.test(token)) return { ok: false, reason: 'bad' };
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: 'unconfigured' };
  const { data, error } = await admin.rpc('_document_ticket', { _token: token });
  if (error || !data) return { ok: false, reason: 'unknown' };
  return data as TicketInfo | TicketRefusal;
}

export function folderOf(t: TicketInfo): string {
  return `${t.job_id}/${t.document_id}/`;
}

export function pagePath(t: TicketInfo, n: number): string {
  return `${folderOf(t)}p-${String(n).padStart(4, '0')}.jpg`;
}

/** Exactly <job>/<doc>/p-NNNN.jpg for this ticket (no "..", no other folder or name). */
export function isPagePath(t: TicketInfo, path: unknown): path is string {
  if (typeof path !== 'string' || !path.startsWith(folderOf(t))) return false;
  return /^p-[0-9]{4}[.]jpg$/.test(path.slice(folderOf(t).length));
}

export { cleanText } from './text';
