import { NextResponse } from 'next/server';
import { gunzipSync } from 'node:zlib';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkTicket, cleanText, folderOf, isPagePath, KINDS, MAX_PAGES } from '@/lib/docs/ticket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Page = { page: number; image_path: string; width: number; height: number; text: string };
type Body = { t?: string; title?: string; kind?: string; pdf_path?: string; pdf_bytes?: number; pages?: Page[] };

// File the uploaded PDF and its pages (_document_from_ticket checks the ticket again, keeps every
// path inside the document's folder, and marks the ticket used). Pages whose own text layer is too
// thin are read later by the doc-index function.
// The browser gzips the body (x-body-encoding: gzip): a long manual's text would not fit in the
// 4.5 MB a serverless request may carry. Unpacked to at most 30 MB.
async function readBody(req: Request): Promise<Body> {
  if (req.headers.get('x-body-encoding') === 'gzip') {
    const buf = Buffer.from(await req.arrayBuffer());
    return JSON.parse(gunzipSync(buf, { maxOutputLength: 30 * 1024 * 1024 }).toString('utf8'));
  }
  return req.json();
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = await readBody(req);
  } catch {
    return NextResponse.json({ ok: false, reason: 'bad' }, { status: 400 });
  }
  const info = await checkTicket(body.t);
  if (!info.ok) return NextResponse.json(info, { status: 403 });
  const pages = Array.isArray(body.pages) ? body.pages.slice(0, MAX_PAGES) : [];
  if (!pages.length || body.pdf_path !== `${folderOf(info)}original.pdf`) {
    return NextResponse.json({ ok: false, reason: 'bad' }, { status: 400 });
  }
  const clean = pages.map((p, i) => ({
    page: Number.isInteger(p.page) && p.page >= 1 && p.page <= MAX_PAGES ? p.page : i + 1,
    image_path: isPagePath(info, p.image_path) ? p.image_path : null,
    width: Math.max(0, Math.round(Number(p.width) || 0)),
    height: Math.max(0, Math.round(Number(p.height) || 0)),
    text: cleanText(p.text),
  }));
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: 'unconfigured' }, { status: 503 });
  const kind = (KINDS as readonly string[]).includes(String(body.kind)) ? String(body.kind) : info.kind;
  const { data, error } = await admin.rpc('_document_from_ticket', {
    _token: body.t,
    _title: cleanText(body.title, 200),
    _kind: kind,
    _pdf_path: body.pdf_path,
    _pdf_bytes: Math.max(0, Math.round(Number(body.pdf_bytes) || 0)),
    _pages: clean,
  });
  if (error) return NextResponse.json({ ok: false, reason: 'file', message: error.message }, { status: 400 });
  return NextResponse.json({ ok: true, document_id: data });
}
