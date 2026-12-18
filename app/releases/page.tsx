import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { callGuard, releaseAdmin, type GuardStatus } from '@/lib/releases/guard';
import { ReleasesView } from './releases-view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'App updates', robots: { index: false, follow: false } };

// Overnight 18 Dec 2026 (item 1d): Jon's page. Only the people in release_admins (Jon and Chase) get
// past this check (the session is revalidated with Supabase and the database decides), and the
// release-guard function checks again before it does anything. Everyone else is sent home.
export default async function ReleasesPage({ searchParams }: { searchParams: Promise<{ channel?: string }> }) {
  const me = await releaseAdmin();
  if (!me) {
    const { createClient } = await import('@/lib/supabase/server');
    const { data } = await (await createClient()).auth.getUser();
    redirect(data.user ? '/' : '/login?next=/releases');
  }
  const { channel: asked } = await searchParams;
  const channel = asked === 'safety-test' ? 'safety-test' : 'production';
  let status: GuardStatus | null = null;
  let problem: string | null = null;
  try {
    status = await callGuard<GuardStatus>('status', channel);
    if (!status.ok) problem = status.message ?? 'The server said no.';
  } catch (e) {
    problem = (e as Error).message;
  }
  return <ReleasesView channel={channel} status={status?.ok ? status : null} problem={problem} />;
}
