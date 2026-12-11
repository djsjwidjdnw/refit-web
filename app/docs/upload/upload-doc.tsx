'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { cleanText } from '@/lib/docs/text';
import { BrandMark } from '../../brand-mark';

// The browser does the heavy part so no server has to: pdf.js renders every page to a JPEG (the app
// shows pages as images, and a page can become a boat layout) and reads the PDF's own text layer
// (free; only scanned pages are read by AI later). Files go straight to storage on one-use signed
// upload tokens; the server files the document.

const KIND_LABELS: Record<string, string> = {
  manual: 'Manual',
  drawing: 'Drawing',
  installation: 'Installation instructions',
  torque_specs: 'Torque specs',
  sealant: 'Sealant requirements',
  data_sheet: 'Data sheet',
  other: 'Other',
};
const REASONS: Record<string, string> = {
  bad: 'This link is not complete. Start again from the app.',
  unknown: 'This link is not valid. Start again from the app.',
  used: 'This link has already been used. Start again from the app to add another PDF.',
  expired: 'This link has expired (they last 30 minutes). Start again from the app.',
  no_access: 'You can no longer add documents to this boat.',
  unconfigured: 'Uploads are not available right now. Please try again later.',
};
const MAX_PAGES = 300;
const MAX_BYTES = 100 * 1024 * 1024;
// iOS Safari refuses a canvas over about 16.7 million pixels; a page is drawn at 12 million at most.
const MAX_PIXELS = 12_000_000;

/** The page's scale: about 1400 px wide, never past the canvas limit (a long or huge page shrinks). */
function pageScale(width: number, height: number): number {
  const fit = Math.max(0.5, Math.min(2.5, 1400 / width));
  return Math.min(fit, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)));
}

/** The final step's body, gzipped when the browser can (a long manual's text is several MB). */
async function postComplete(body: unknown) {
  const raw = JSON.stringify(body);
  const CS = (globalThis as { CompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> }).CompressionStream;
  if (!CS) return postJson('/api/docs/complete', body);
  const gz = await new Response(new Blob([raw]).stream().pipeThrough(new CS('gzip'))).arrayBuffer();
  const r = await fetch('/api/docs/complete', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-body-encoding': 'gzip' }, body: gz });
  const j = await r.json().catch(() => ({ ok: false, reason: 'bad' }));
  if (!r.ok || !j.ok) throw new Error(REASONS[j.reason] ?? j.message ?? 'Something went wrong. Please try again.');
  return j;
}

type Ticket = { job_name: string; capture_number: number | null; capture_label: string | null; kind: string; user_name: string | null };

async function postJson(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, reason: 'bad' }));
  if (!r.ok || !j.ok) throw new Error(REASONS[j.reason] ?? j.message ?? 'Something went wrong. Please try again.');
  return j;
}

export function UploadDoc({ token }: { token: string }) {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('manual');
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [allPages, setAllPages] = useState<number | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // The ticket is a one-time permission: keep it out of the address bar (history, screenshots,
    // anything that reads the URL later). It stays in memory for this visit.
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    fetch(`/api/docs/ticket?t=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) setError(REASONS[j.reason] ?? REASONS.unknown);
        else {
          setTicket(j);
          if (j.kind && KIND_LABELS[j.kind]) setKind(j.kind);
        }
      })
      .catch(() => setError('No connection. Try again when you have signal.'));
  }, [token]);

  function onPick(f: File | null) {
    setError(null);
    if (!f) return setFile(null);
    if (f.type && f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) return setError('Choose a PDF file.');
    if (f.size > MAX_BYTES) return setError('That PDF is over 100 MB. Split it, or add the pages you need as photos.');
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 200));
  }

  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    let task: ReturnType<(typeof import('pdfjs-dist/legacy/build/pdf.mjs'))['getDocument']> | null = null;
    try {
      // Safari before 17.4 has no Promise.withResolvers, which pdf.js uses.
      const P = Promise as unknown as { withResolvers?: unknown };
      if (!P.withResolvers) {
        (Promise as unknown as { withResolvers: () => unknown }).withResolvers = function () {
          let resolve: unknown, reject: unknown;
          const promise = new Promise((res, rej) => {
            resolve = res;
            reject = rej;
          });
          return { promise, resolve, reject };
        };
      }
      setProgress('Opening the PDF…');
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
      // pdf.js takes the bytes over (it moves them to its worker); the upload sends `file` itself.
      task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      const doc = await task.promise;
      const n = Math.min(doc.numPages, MAX_PAGES);
      setAllPages(doc.numPages);
      const sign = await postJson('/api/docs/sign', { t: token, pages: n });
      const supabase = createClient();
      setProgress('Uploading the PDF…');
      const up = await supabase.storage.from('documents').uploadToSignedUrl(sign.pdf.path, sign.pdf.token, file, { contentType: 'application/pdf' });
      if (up.error) throw new Error(`Upload failed: ${up.error.message}`);
      const pages: { page: number; image_path: string; width: number; height: number; text: string }[] = [];
      for (let i = 1; i <= n; i++) {
        setProgress(`Page ${i} of ${n}…`);
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: pageScale(base.width, base.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('This browser cannot draw the pages.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not save a page.'))), 'image/jpeg', 0.82));
        const slot = sign.pages[i - 1];
        const pu = await supabase.storage.from('documents').uploadToSignedUrl(slot.path, slot.token, blob, { contentType: 'image/jpeg' });
        if (pu.error) throw new Error(`Page ${i} did not upload: ${pu.error.message}`);
        const tc = await page.getTextContent();
        const text = cleanText(
          tc.items
            .map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : ''))
            .join('')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim(),
        );
        pages.push({ page: i, image_path: slot.path, width: canvas.width, height: canvas.height, text });
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }
      setProgress('Saving…');
      await postComplete({ t: token, title: title.trim() || file.name, kind, pdf_path: sign.pdf.path, pdf_bytes: file.size, pages });
      setDone(n);
      setProgress('');
    } catch (e) {
      setError((e as Error).message || 'Something went wrong. Please try again.');
      setProgress('');
    } finally {
      setBusy(false);
      task?.destroy().catch(() => {});
    }
  }

  const where = ticket
    ? ticket.capture_number != null
      ? `#${ticket.capture_number}${ticket.capture_label ? ` ${ticket.capture_label}` : ''} on ${ticket.job_name}`
      : ticket.job_name
    : '';

  return (
    <main className="container">
      <div className="auth-wrap">
        <div style={{ marginBottom: 28 }}>
          <BrandMark height={34} href="/" priority />
        </div>
        <h1>Add a PDF</h1>
        {done != null ? (
          <>
            <p className="sub">
              Added to {where}: {done} {done === 1 ? 'page' : 'pages'}. Go back to the ReFitIQ app; it is in the documents list now.
            </p>
            {allPages != null && allPages > done ? (
              <p className="sub">
                The PDF has {allPages} pages; the first {done} were added. Add the rest as a second PDF if you need them.
              </p>
            ) : null}
            <p className="sub">Text in scanned pages is read in the next few minutes so search can find it.</p>
          </>
        ) : (
          <>
            <p className="sub">{ticket ? `To ${where}.` : error ? '' : 'Checking the link…'}</p>
            {ticket ? (
              <>
                <div className="field">
                  <label htmlFor="pdf">PDF file</label>
                  <input id="pdf" className="input" type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
                </div>
                <div className="field">
                  <label htmlFor="title">Title</label>
                  <input id="title" className="input" value={title} maxLength={200} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="kind">Type</label>
                  <select id="kind" className="input" value={kind} disabled={busy} onChange={(e) => setKind(e.target.value)}>
                    {Object.entries(KIND_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="btn btn-primary btn-block" type="button" disabled={!file || busy} onClick={upload}>
                  {busy ? progress || 'Working…' : 'Add PDF'}
                </button>
                <p className="sub" style={{ marginTop: 16 }}>
                  Up to {MAX_PAGES} pages and 100 MB. The pages are prepared on this device, so a long manual takes a minute.
                </p>
              </>
            ) : null}
          </>
        )}
        {error ? (
          <p role="alert" style={{ color: '#ff6b6b', marginTop: 12 }}>
            {error}
          </p>
        ) : null}
      </div>
    </main>
  );
}
