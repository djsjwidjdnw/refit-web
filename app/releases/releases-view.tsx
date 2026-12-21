'use client';

import { useState, useTransition } from 'react';
import type { GuardAction, GuardStatus } from '@/lib/releases/guard';
import { turnAutoUndoOn, undoLastUpdate, type UndoResult } from './actions';

// Plain words, big type, one big button (Jon, 18 Dec 2026). Nothing here decides anything: the
// release-guard function does the undo and checks who is asking.

function actionText(a: GuardAction): string {
  const when = new Date(a.created_at).toLocaleString('en-GB', { timeZone: 'America/Vancouver', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const who = a.actor === 'auto' ? 'Automatic undo' : a.actor === 'pipeline' ? 'The fixer' : 'Someone';
  const app = a.runtime_version ? ` (app ${a.runtime_version})` : '';
  if (a.action === 'undo') return `${when}: ${who} ${a.ok ? 'put back the last good update' : 'tried to undo, but could not'}${app}.`;
  if (a.action === 'pause') return `${when}: Automatic undo paused itself after acting.`;
  if (a.action === 'arm') return `${when}: Automatic undo was turned back on.`;
  if (a.action === 'alert') return `${when}: People hit an error${app}; automatic undo was paused, so it only told you.`;
  return `${when}: ${a.action}${app}.`;
}

export function ReleasesView({ channel, status, problem }: { channel: string; status: GuardStatus | null; problem: string | null }) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'done'>('idle');
  const [result, setResult] = useState<UndoResult | null>(null);
  const [busy, start] = useTransition();
  // the newest app version that has an update (1.8.0 from 21 Dec 2026, else 1.7.0)
  const main = status?.runtimes.find((r) => r.runtime === '1.8.0' && r.current) ?? status?.runtimes.find((r) => r.runtime === '1.7.0') ?? status?.runtimes.find((r) => r.current);
  const back = main?.undoGoesTo;
  const paused = status?.guard && !status.guard.armed;

  return (
    <main className="rel">
      {channel !== 'production' ? <p className="rel-test">TEST CHANNEL ({channel}): nobody&apos;s phone gets this one.</p> : null}
      <h1>The app on everyone&apos;s phones</h1>
      {problem ? <p className="rel-problem">Could not load this page: {problem}</p> : null}
      {main?.current ? (
        <section className="rel-card">
          <p className="rel-label">Latest update</p>
          <p className="rel-big">{(main.current.message ?? 'No description').replace(/\s*\[put back by [^\]]*\]$/, '')}</p>
          {/\[put back by /.test(main.current.message ?? '') ? <p className="rel-small">Put back by {/automatic/.test(main.current.message ?? '') ? 'the automatic undo' : 'Undo last update'}.</p> : null}
          <p>Went out {main.current.when}{main.current.rollout != null && main.current.rollout < 100 ? `, to ${main.current.rollout}% of phones so far` : ''}.</p>
        </section>
      ) : null}

      {step === 'idle' ? (
        <section className="rel-card">
          <button type="button" className="rel-undo" disabled={!status || busy} onClick={() => setStep('confirm')}>
            Undo last update
          </button>
          <p>
            {back?.when
              ? `This puts back the update from ${back.when}. Phones get it the next time they open the app.`
              : back?.endRollout
                ? 'This stops the update that is going out and puts back the one before it.'
                : main?.undoNote ?? 'There is nothing to undo right now.'}
          </p>
        </section>
      ) : null}

      {step === 'confirm' ? (
        <section className="rel-card rel-confirm">
          <p className="rel-big">Undo the last update?</p>
          <p>Every phone goes back to the update before it, the next time the app is opened. Chase is told.</p>
          <div className="rel-row">
            <button
              type="button"
              className="rel-undo"
              disabled={busy}
              onClick={() =>
                start(async () => {
                  setResult(await undoLastUpdate(channel));
                  setStep('done');
                })
              }>
              {busy ? 'Undoing…' : 'Yes, undo it'}
            </button>
            <button type="button" className="rel-keep" disabled={busy} onClick={() => setStep('idle')}>
              No, keep it
            </button>
          </div>
        </section>
      ) : null}

      {step === 'done' && result ? (
        <section className={`rel-card ${result.ok ? 'rel-ok' : 'rel-problem'}`}>
          <p className="rel-big">{result.ok ? 'Done' : 'Not done'}</p>
          <p>{result.message}</p>
          <button type="button" className="rel-keep" onClick={() => location.reload()}>
            Show the page again
          </button>
        </section>
      ) : null}

      <section className="rel-card">
        <p className="rel-label">Automatic undo</p>
        {paused ? (
          <>
            <p>Paused since {new Date(status!.guard!.changed_at).toLocaleString('en-GB', { timeZone: 'America/Vancouver', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}: {status!.guard!.reason}.</p>
            <button type="button" className="rel-keep" disabled={busy} onClick={() => start(async () => setResult(await turnAutoUndoOn()))}>
              Turn it back on
            </button>
          </>
        ) : (
          <p>On. If 3 or more people hit &ldquo;Something went wrong&rdquo; on a new update within 30 minutes, it puts the last good one back by itself and tells you.</p>
        )}
        {!status?.emailOn ? <p className="rel-small">Alerts go to the app as notifications. Email alerts are not set up yet.</p> : null}
      </section>

      {status?.actions?.length ? (
        <section className="rel-card">
          <p className="rel-label">What happened lately</p>
          <ul className="rel-list">
            {status.actions.slice(0, 8).map((a, i) => (
              <li key={i}>{actionText(a)}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {status ? (
        <details className="rel-details">
          <summary>Details for each app version</summary>
          <ul className="rel-list">
            {status.runtimes.map((r) => (
              <li key={r.runtime}>
                App {r.runtime}: {r.error ? `could not read (${r.error})` : r.current ? `${r.current.message ?? ''} (${r.current.when}), update ${r.current.group.slice(0, 8)}` : 'no update'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </main>
  );
}
