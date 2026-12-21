'use client';
// Batch 3: refit-iq.com in the visitor's language. The pages are written in English; this swaps every
// word on the page for the chosen language's (public/i18n/site/<code>.json, English -> translation),
// and keeps doing it as the page changes. The choice is the footer's picker, else the browser's
// language. Words a dictionary does not have stay in English. The head script in app/layout.tsx hides
// the page until the words are in, so English never flashes first (and shows it anyway after 1.5 s).
import { useEffect, useState } from 'react';

export const SITE_LANGS: { code: string; native: string }[] = [
  { code: 'en', native: 'English' },
  { code: 'fr', native: 'Français' },
  { code: 'es', native: 'Español' },
  { code: 'de', native: 'Deutsch' },
  { code: 'it', native: 'Italiano' },
  { code: 'nl', native: 'Nederlands' },
  { code: 'sv', native: 'Svenska' },
  { code: 'tr', native: 'Türkçe' },
  { code: 'zh-Hans', native: '简体中文' },
  { code: 'zh-Hant', native: '繁體中文' },
  { code: 'th', native: 'ไทย' },
  { code: 'hi', native: 'हिन्दी' },
];
const KEY = 'site-lang';
// the languages whose site dictionary is made (public/i18n/site/<code>.json): all eleven since 21 Dec 2026
export const SITE_READY = new Set(SITE_LANGS.map((l) => l.code));

/** The browser's languages -> ours (Chinese by script, then region); anything else is English. */
export function matchSiteLanguage(tags: readonly string[]): string {
  const codes = SITE_READY;
  for (const raw of tags) {
    const parts = String(raw || '').replace(/_/g, '-').split('-');
    const lang = parts[0].toLowerCase();
    if (lang === 'zh') {
      const rest = parts.slice(1).map((p) => p.toLowerCase());
      const zh = rest.includes('hant') || rest.some((r) => r === 'tw' || r === 'hk' || r === 'mo') ? 'zh-Hant' : 'zh-Hans';
      if (codes.has(zh)) return zh;
      continue;
    }
    if (codes.has(lang)) return lang;
  }
  return 'en';
}

export function chosenSiteLanguage(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && SITE_READY.has(saved)) return saved;
  } catch {
    /* private mode */
  }
  return matchSiteLanguage(typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []);
}

const ATTRS = ['placeholder', 'aria-label', 'alt', 'title'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'SVG']);

function translateTree(root: Node, dict: Record<string, string>) {
  const swap = (s: string): string | null => {
    const core = s.trim();
    if (!core) return null;
    const t = dict[core];
    return t ? s.replace(core, t) : null;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = walker.currentNode;
  while (n) {
    if (n.nodeType === 1) {
      const el = n as Element;
      if (SKIP.has(el.tagName) || el.closest('[data-no-translate]')) {
        n = walker.nextSibling() ?? nextOutside(walker);
        continue;
      }
      // a date marked by the page (<time dateTime data-i18n-date>) is written in the page's language
      if (el.tagName === 'TIME' && el.hasAttribute('data-i18n-date') && !el.hasAttribute('data-i18n-done')) {
        const at = new Date(el.getAttribute('datetime') ?? '');
        if (!Number.isNaN(at.getTime())) {
          try {
            el.textContent = new Intl.DateTimeFormat(document.documentElement.lang || 'en', { day: 'numeric', month: 'short', year: 'numeric' }).format(at);
            el.setAttribute('data-i18n-done', '');
          } catch {
            /* an unknown locale keeps the server's date */
          }
        }
        n = walker.nextSibling() ?? nextOutside(walker);
        continue;
      }
      for (const a of ATTRS) {
        const v = el.getAttribute(a);
        if (v) {
          const t = swap(v);
          if (t && t !== v) el.setAttribute(a, t);
        }
      }
    } else if (n.nodeType === 3 && n.nodeValue) {
      const t = swap(n.nodeValue);
      if (t && t !== n.nodeValue) n.nodeValue = t;
    }
    n = walker.nextNode();
  }
}
function nextOutside(w: TreeWalker): Node | null {
  while (w.parentNode()) {
    const s = w.nextSibling();
    if (s) return s;
  }
  return null;
}

/** Translates the page (rendered once, in the root layout). */
export function SiteLanguageRunner() {
  useEffect(() => {
    const reveal = () => document.documentElement.classList.remove('i18n-pending');
    if (/^\/(releases|ops)(\/|$)/.test(window.location.pathname)) return reveal(); // Jon's page and ops stay English
    const lang = chosenSiteLanguage();
    if (lang === 'en') return reveal();
    document.documentElement.lang = lang;
    let obs: MutationObserver | null = null;
    let busy = false;
    fetch(`/i18n/site/${lang}.json`, { cache: 'force-cache' })
      .then((r) => (r.ok ? r.json() : {}))
      .then((dict: Record<string, string>) => {
        translateTree(document.body, dict);
        reveal();
        obs = new MutationObserver((muts) => {
          if (busy) return;
          busy = true;
          for (const m of muts) {
            if (m.type === 'characterData') translateTree(m.target, dict);
            for (const a of Array.from(m.addedNodes)) translateTree(a, dict);
          }
          busy = false;
        });
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      })
      .catch(reveal);
    const t = setTimeout(reveal, 1500);
    return () => {
      clearTimeout(t);
      obs?.disconnect();
    };
  }, []);
  return null;
}

/** The footer's picker: the chosen language, kept in this browser. */
export function SiteLanguagePicker() {
  const [lang, setLang] = useState('en');
  useEffect(() => setLang(chosenSiteLanguage()), []);
  return (
    <label className="site-lang" data-no-translate>
      <span className="sr-only">Language</span>
      <select
        aria-label="Language"
        value={lang}
        onChange={(e) => {
          try {
            localStorage.setItem(KEY, e.target.value);
          } catch {
            /* private mode: this page only */
          }
          window.location.reload();
        }}>
        {SITE_LANGS.filter((l) => SITE_READY.has(l.code)).map((l) => (
          <option key={l.code} value={l.code}>
            {l.native}
          </option>
        ))}
      </select>
    </label>
  );
}
