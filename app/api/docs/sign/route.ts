import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkTicket, folderOf, pagePath, MAX_PAGES } from '@/lib/docs/ticket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Signed direct uploads for the PDF and each rendered page, all inside the ticket's own
// <job>/<document>/ folder. A serverless function takes at most 4.5 MB per request, so the files go
// straight from the browser to storage; only these one-use tokens pass through here. Signed 10 at a
// time (storage is in Sydney: 300 one by one took over a minute).
export async function POST(req: Request) {
  let body: { t?: string; pages?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: 'bad' }, { status: 400 });
  }
  const info = await checkTicket(body.t);
  if (!info.ok) return NextResponse.json(info, { status: 403 });
  const pages = Math.floor(Number(body.pages));
  if (!Number.isFinite(pages) || pages < 1 || pages > MAX_PAGES) {
    return NextResponse.json({ ok: false, reason: 'bad' }, { status: 400 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: 'unconfigured' }, { status: 503 });
  const bucket = admin.storage.from('documents');
  const sign = async (path: string) => {
    const { data, error } = await bucket.createSignedUploadUrl(path, { upsert: true });
    if (error || !data) throw new Error(error?.message ?? 'sign failed');
    return { path, token: data.token };
  };
  try {
    const pdf = await sign(`${folderOf(info)}original.pdf`);
    const list: { path: string; token: string }[] = [];
    for (let n = 1; n <= pages; n += 10) {
      const batch = Array.from({ length: Math.min(10, pages - n + 1) }, (_, k) => sign(pagePath(info, n + k)));
      list.push(...(await Promise.all(batch)));
    }
    return NextResponse.json({ ok: true, pdf, pages: list });
  } catch (e) {
    return NextResponse.json({ ok: false, reason: 'sign', message: String((e as Error).message) }, { status: 500 });
  }
}
