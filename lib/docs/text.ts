// Shared by the upload page (browser) and the complete route (server): no server imports here.

/**
 * Text Postgres can store: no NUL (pdf.js returns U+0000 for glyphs it cannot map, and jsonb
 * refuses it), no other control characters but tab and newline, no unpaired surrogate halves.
 */
export function cleanText(s: unknown, max = 20000): string {
  const noCtl = String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  let out = '';
  for (const ch of noCtl) {
    const c = ch.codePointAt(0)!;
    out += c >= 0xd800 && c <= 0xdfff ? String.fromCharCode(0xfffd) : ch;
  }
  return out.slice(0, max);
}
