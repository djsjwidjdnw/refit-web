import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { replayPendingJoin } from '@/lib/join';
import { SignOutButton } from './sign-out-button';
import { CreateShop } from './create-shop';
import { PlanPicker } from './plan-picker';
import { NextSteps } from './next-steps';
import { BrandMark } from '../brand-mark';

export const metadata: Metadata = {
  title: 'Your shop | ReFitIQ',
  description: 'Your ReFitIQ shop: plan, billing and next steps.',
};


export const dynamic = 'force-dynamic';

type MemberRow = { shop_id: string; role: string; shops: any };
type Entitlement = {
  shop_id: string;
  plan: string;
  subscription_status: string;
  seats_included: number;
  seats_used: number;
  add_on_seats: number;
  trial_ends_at: string | null;
  grace_started_at: string | null;
  stripe_customer_id: string | null;
};

// Days left in the 14-day payment-failure grace window (null if not past_due / no anchor).
function graceDaysLeft(ent: Entitlement | undefined): number | null {
  if (!ent || ent.subscription_status !== 'past_due' || !ent.grace_started_at) return null;
  return Math.ceil(
    (new Date(ent.grace_started_at).getTime() + 14 * 86_400_000 - Date.now()) / 86_400_000,
  );
}

function shopName(m: MemberRow): string {
  const s = m.shops;
  return (Array.isArray(s) ? s[0]?.name : s?.name) ?? 'Unnamed shop';
}
function trialDaysLeft(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { checkout } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // If they signed up via an invite while email confirmation was on, the join code was
  // stashed in metadata — submit it now (idempotent) before deciding what to render.
  await replayPendingJoin(supabase, user);

  const { data: membersData } = await supabase
    .from('shop_members')
    .select('shop_id, role, shops(name)')
    .eq('user_id', user.id);
  const members = (membersData ?? []) as MemberRow[];

  // Platform operators are shop-less by design — never funnel them into customer onboarding
  // (create-shop). If a shop-less operator lands here, send them to their cockpit. (An operator
  // who also has a shop keeps the normal dashboard; this only triggers when shop-less.)
  if (members.length === 0) {
    const { data: isOperator } = await supabase.rpc('is_platform_operator');
    if (isOperator === true) redirect('/ops');
  }

  // No shop yet → either a pending join request (waiting for approval) or the create-shop
  // CTA. A tech who used an invite has a pending request and must NOT see create-shop.
  let pendingJoin: { shop_name: string } | null = null;
  if (members.length === 0) {
    const { data: pj } = await supabase.rpc('my_pending_join');
    pendingJoin = (Array.isArray(pj) ? pj[0] : null) as { shop_name: string } | null;
  }
  // Signed up via an invite? Then even if the request hasn't landed (invalid/expired code,
  // or a transient replay failure) they are joining a shop, not creating one — never show
  // the create-shop CTA to them.
  const invitedButUnresolved =
    members.length === 0 &&
    !pendingJoin &&
    !!(user.user_metadata as { pending_join_code?: string } | null)?.pending_join_code;

  const shopIds = members.map((m) => m.shop_id);
  const entMap = new Map<string, Entitlement>();
  if (shopIds.length) {
    const { data: entData } = await supabase
      .from('shop_entitlements')
      .select(
        'shop_id, plan, subscription_status, seats_included, seats_used, add_on_seats, trial_ends_at, grace_started_at, stripe_customer_id',
      )
      .in('shop_id', shopIds);
    for (const e of (entData ?? []) as Entitlement[]) entMap.set(e.shop_id, e);
  }

  const signupMeta = user.user_metadata as { shop_name?: string; shop_industry?: string } | null;
  const shopNameHint = signupMeta?.shop_name;
  // Replayed for the same reason as the name: a user who picked Automotive at signup and
  // then hit the email-confirmation gap must not come back through this card as marine.
  const shopIndustryHint = signupMeta?.shop_industry;

  // A shop still on trial has almost certainly not got the crew into the app yet — that,
  // not billing, is the next thing they need from this page.
  const anyTrialing = [...entMap.values()].some((e) => e.subscription_status === 'trialing');

  return (
    <>
      <header className="container">
        <div className="dash-header">
          <BrandMark lockup="compact" height={24} href="/" className="nav-brand" />
          <div className="row">
            <span className="dash-email" style={{ color: 'var(--text-muted)', fontSize: 14 }}>
              <EmailText email={user.email ?? ''} />
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <main className="container">
        {members.length === 0 ? (
          pendingJoin ? (
            // Joined via invite: waiting on an admin — do NOT show the create-shop CTA.
            <>
              <h1 style={{ fontSize: 26, fontWeight: 900, margin: '8px 0 4px' }}>Request sent</h1>
              <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
                Waiting for an admin at <strong>{pendingJoin.shop_name}</strong> to approve you.
                You&apos;ll get access as soon as they do. Nothing else is needed.
              </p>
            </>
          ) : invitedButUnresolved ? (
            // Joined via an invite but the request hasn't landed (invalid/expired code or a
            // transient hiccup). They're a joiner, not an owner — don't offer create-shop.
            <>
              <h1 style={{ fontSize: 26, fontWeight: 900, margin: '8px 0 4px' }}>Almost there</h1>
              <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
                We couldn&apos;t confirm your shop invite. Refresh this page, or ask your shop
                admin to send you a fresh invite link.
              </p>
            </>
          ) : (
            // Step-4 guard: signed in but no shop yet → create-shop state (not an error).
            <>
              <h1 style={{ fontSize: 26, fontWeight: 900, margin: '8px 0 4px' }}>Create your shop</h1>
              <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
                You&apos;re signed in. Name your shop and the 14-day trial starts.
              </p>
              <CreateShop defaultName={shopNameHint} defaultIndustry={shopIndustryHint} />
            </>
          )
        ) : (
          <>
            <h1 style={{ fontSize: 26, fontWeight: 900, margin: '8px 0 4px' }}>Your shop</h1>
            <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>
              Plan, seats and billing. The work itself happens in the app.
            </p>
            {anyTrialing && <NextSteps />}
            {checkout === 'success' && (
              <div className="trial-banner" style={{ marginTop: 12 }}>
                Your plan is being activated. It may take a moment to appear here.
              </div>
            )}
            {checkout === 'cancelled' && (
              <p className="note" style={{ textAlign: 'left', marginTop: 8 }}>
                Checkout cancelled. Your trial is unchanged.
              </p>
            )}
            <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
              {members.map((m) => {
                const ent = entMap.get(m.shop_id);
                const totalSeats = ent ? ent.seats_included + ent.add_on_seats : null;
                const days = ent ? trialDaysLeft(ent.trial_ends_at) : null;
                const trialing = ent?.subscription_status === 'trialing';
                const status = ent?.subscription_status;
                const graceLeft = graceDaysLeft(ent);
                // read-only once past_due's 14-day grace elapses (or when canceled).
                const pastDueReadOnly =
                  status === 'past_due' && ent?.grace_started_at != null && (graceLeft ?? 1) <= 0;
                return (
                  <div key={m.shop_id} className="card">
                    {trialing && (
                      <div className="trial-banner">
                        {days != null && days > 0
                          ? `${days} day${days === 1 ? '' : 's'} left in your trial`
                          : 'Trial ended. Choose a plan to keep going'}
                      </div>
                    )}
                    {status === 'past_due' && (
                      <div className="trial-banner">
                        {pastDueReadOnly
                          ? 'Payment failed. Your shop is read-only. Update your payment method below to restore full access.'
                          : `Payment failed. Update your payment method${
                              graceLeft && graceLeft > 0 ? ` within ${graceLeft} day${graceLeft === 1 ? '' : 's'}` : ''
                            } to keep full access.`}
                      </div>
                    )}
                    {status === 'canceled' && (
                      <div className="trial-banner">
                        Subscription canceled. Your shop is read-only. Reactivate below to restore
                        full access.
                      </div>
                    )}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 12,
                      }}
                    >
                      <div style={{ fontSize: 19, fontWeight: 800 }}>{shopName(m)}</div>
                      <span className="pill pill-accent">{m.role}</span>
                    </div>
                    <div className="kv">
                      <span className="k">Plan</span>
                      <span className="v" style={{ textTransform: 'capitalize' }}>
                        {ent && ent.plan !== 'none'
                          ? ent.plan
                          : trialing
                            ? 'Free trial'
                            : 'Not chosen yet'}
                      </span>
                    </div>
                    <div className="kv">
                      <span className="k">Subscription</span>
                      <span className="v">
                        <span className="pill">{ent ? ent.subscription_status : 'not set up'}</span>
                      </span>
                    </div>
                    <div className="kv">
                      <span className="k">Seats used</span>
                      <span className="v">
                        {/* A trial shop has seats_included = 0 until a plan is picked, and
                            "0 / 0" reads as "you cannot invite anyone" — which is not what
                            it means. Show the count without a misleading denominator. */}
                        {!ent
                          ? 'Not set'
                          : totalSeats && totalSeats > 0
                            ? `${ent.seats_used} / ${totalSeats}`
                            : `${ent.seats_used} (unlimited during the trial)`}
                      </span>
                    </div>
                    <PlanPicker
                      shopId={m.shop_id}
                      canManage={m.role === 'admin'}
                      // Portal manages a LIVE subscription. A canceled/none shop has no
                      // resumable subscription, so show plan/Checkout buttons instead (Checkout
                      // reuses the retained Stripe customer). Otherwise they'd be stranded in
                      // read-only with only a dead-end "Manage billing" button.
                      hasCustomer={
                        !!ent?.stripe_customer_id &&
                        status !== 'canceled' &&
                        status !== 'none'
                      }
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}

        <p className="note" style={{ marginTop: 32 }}>
          <Link href="/" style={{ color: 'var(--accent)' }}>
            ← Back to home
          </Link>
        </p>
      </main>
    </>
  );
}

// An address wraps after the @ or not at all: at 360 px it broke inside the domain
// ("play.reviewer@refit-" / "iq.com") on the hyphen (visual QA, 11 Dec 2026).
function EmailText({ email }: { email: string }) {
  const at = email.lastIndexOf('@');
  if (at < 0) return <>{email}</>;
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      <span style={{ whiteSpace: 'nowrap' }}>{email.slice(at + 1)}</span>
    </>
  );
}
