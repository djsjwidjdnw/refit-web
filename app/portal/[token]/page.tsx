import type { Metadata } from 'next';
import Link from 'next/link';
import { DECISIONS, STAGES, lineCents, loadPortal, money } from '@/lib/portal';

// Batch 3 (5c): the owner's page for one boat, from a link the shop made (the app: boat file > More >
// Owner page). Read only; the shop can stop the link at any time. Not indexed, and the token in the
// URL is kept out of analytics and the pixel (site-analytics.tsx, meta-pixel.tsx).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your boat · ReFitIQ', robots: { index: false, follow: false } };

const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
// Batch 3: a date the site's language runner re-writes in the visitor's language (site-language.tsx);
// every label is its own text so the site's dictionary can swap it.
const When = ({ at }: { at: string | null | undefined }) => (at ? <time dateTime={at} data-i18n-date="">{day(at)}</time> : null);

export default async function OwnerPortal({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const got = await loadPortal(token);
  if (!got) {
    return (
      <main className="portal">
        <div className="container portal-gone">
          <h1>This link is not open</h1>
          <p>It may have been stopped by the shop, or typed wrong. Ask the shop for a new one.</p>
          <p>
            <Link href="/">About ReFitIQ</Link>
          </p>
        </div>
      </main>
    );
  }
  const { data: d, photos, reportUrl } = got;
  const counts = STAGES.map((s) => ({ ...s, n: d.parts.filter((p) => p.stage === s.code).length }));
  const total = d.parts.length;
  const back = counts.find((c) => c.code === 'installed_commissioned')?.n ?? 0;
  const prices = d.prices?.pricing_on ? d.prices : null;
  const subtotal = prices ? prices.lines.reduce((n, l) => n + lineCents(l), 0) : 0;
  const tax = prices && (prices.tax_rate ?? 0) > 0 ? Math.round((subtotal * Number(prices.tax_rate)) / 100) : 0;
  return (
    <main className="portal">
      <div className="container">
        <header className="portal-head">
          <div className="portal-shop">{d.shop ?? 'Your shop'}</div>
          <h1>{d.boat.name}</h1>
          {d.boat.vessel ? <div className="portal-sub">{d.boat.vessel}</div> : null}
          <div className="portal-status">
            {d.boat.completed_at ? (
              <>
                <span>Finished</span> <When at={d.boat.completed_at} />
              </>
            ) : (
              <>
                <span>In the shop since</span> <When at={d.boat.started} />
              </>
            )}
            {!d.boat.completed_at && d.boat.due_date ? (
              <>
                {' · '}
                <span>due</span> <When at={d.boat.due_date} />
              </>
            ) : null}
          </div>
        </header>

        <section className="portal-progress" aria-label="Progress">
          <div className="portal-bar" role="img" aria-label={`${back} of ${total} parts back on`}>
            <span style={{ width: `${total ? Math.round((back * 100) / total) : 0}%` }} />
          </div>
          <ul className="portal-counts">
            {counts.map((c) => (
              <li key={c.code}>
                <b>{c.n}</b> {c.label}
              </li>
            ))}
          </ul>
        </section>

        {reportUrl ? (
          <section className="portal-report">
            <h2>Completion report</h2>
            <p>
              <span>Issued</span> <When at={d.report?.final_at} />.{' '}
              <a href={reportUrl} target="_blank" rel="noopener noreferrer">
                Open the PDF
              </a>
            </p>
          </section>
        ) : null}

        {prices ? (
          <section className="portal-prices">
            <h2>Prices</h2>
            <table>
              <tbody>
                {prices.lines.map((l, i) => (
                  <tr key={i}>
                    <td>{l.description}</td>
                    <td className="num">{money(lineCents(l), prices.currency)}</td>
                  </tr>
                ))}
                <tr className="sum">
                  <td>Subtotal</td>
                  <td className="num">{money(subtotal, prices.currency)}</td>
                </tr>
                {tax ? (
                  <tr className="sum">
                    <td>
                      {prices.tax_label || 'Tax'} ({prices.tax_rate}%)
                    </td>
                    <td className="num">{money(tax, prices.currency)}</td>
                  </tr>
                ) : null}
                <tr className="sum">
                  <td>
                    <b>Total</b>
                  </td>
                  <td className="num">
                    <b>{money(subtotal + tax, prices.currency)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        ) : null}

        <section>
          <h2>
            <span>The parts</span> ({total})
          </h2>
          <ul className="portal-parts">
            {d.parts.map((p) => (
              <li key={p.number}>
                {p.photo && photos[p.photo] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photos[p.photo]} alt="" loading="lazy" />
                ) : (
                  <div className="portal-nophoto" aria-hidden="true" />
                )}
                <div>
                  <div className="portal-part">
                    #{p.number} {p.label || 'Part'}
                  </div>
                  {p.area ? <div className="portal-area">{p.area}</div> : null}
                  <div className="portal-tags">
                    <span className={`portal-stage s-${p.stage ?? 'scanned'}`}>{STAGES.find((s) => s.code === p.stage)?.label ?? 'Recorded'}</span>
                    {p.disposition && DECISIONS[p.disposition] ? <span className="portal-decision">{DECISIONS[p.disposition]}</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <footer className="portal-foot">
          <Link href="/">Kept with ReFitIQ.</Link> <span>The shop can stop this link at any time.</span>
        </footer>
      </div>
    </main>
  );
}
