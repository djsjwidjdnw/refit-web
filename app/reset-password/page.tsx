import Link from 'next/link';
import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { BrandMark } from '../brand-mark';
import { ResetPasswordForm } from './reset-password-form';

export const metadata: Metadata = {
  title: 'Set a new password',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

// Where a recovery link ends up, one hop after /auth/callback has turned it into a
// session. By the time this renders the visitor is fully signed in, which is how
// updateUser({ password }) is allowed to work at all.
//
// The session check happens HERE, on the server, rather than in the form. Doing it in the
// client would paint the password fields first and then yank them away, and the case that
// gets it wrong is the common one: somebody opening a months-old email, or opening the
// link on a different phone from the one that asked for it. They should never see a form
// they cannot submit.
//
// This page is NOT behind the middleware gate (that only covers /dashboard and /ops), and
// it should not be: the guard it needs is "do you hold a live recovery session", which is
// exactly the getUser() below, and a middleware bounce to /login would strand somebody who
// by definition cannot sign in.
//
// TWO WAYS IN (5 Dec 2026).
//   ?token_hash=…&type=recovery  What the recovery email links to since 5 Dec (the template is
//                                 set on the Supabase project, Authentication > Emails). The
//                                 token is checked when the form is SUBMITTED, not here, for two
//                                 reasons: it works in any browser on any device (the old PKCE
//                                 link only worked in the browser that asked for it, which is
//                                 how a reset on 27 Nov dead-ended), and a mail scanner that
//                                 opens links before the reader does cannot use it up.
//   (no token)                    The old link shape, one hop after /auth/callback made a
//                                 session. Emails sent before 5 Dec still arrive this way.
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string }>;
}) {
  const { token_hash: tokenHash, type } = await searchParams;
  if (tokenHash && type === 'recovery') {
    return <ResetPasswordForm email="" tokenHash={tokenHash} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <main className="container">
        <div className="auth-wrap">
          <div style={{ marginBottom: 28 }}>
            <BrandMark height={34} href="/" priority />
          </div>
          <h1>That link didn’t work</h1>
          <p className="sub">
            It has expired or it was used already. Each reset link works once, for an hour.
          </p>
          <div className="card">
            <p style={{ margin: '0 0 18px' }}>
              Ask for a new one. Nothing is wrong with your account.
            </p>
            <Link href="/forgot-password" className="btn btn-primary btn-block">
              Send a new link
            </Link>
            <Link
              href="/login"
              className="btn btn-ghost btn-block"
              style={{ marginTop: 10 }}
            >
              Back to sign in
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return <ResetPasswordForm email={user.email ?? ''} />;
}
