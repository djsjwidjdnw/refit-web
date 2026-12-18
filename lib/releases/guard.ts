import { createClient } from '@/lib/supabase/server';

// Overnight 18 Dec 2026 (item 1d): refit-iq.com/releases talks to the release-guard edge function
// with the SIGNED-IN person's own token. The function checks is_release_admin() again and holds the
// Expo credential; this site never sees it.

export type GuardRuntime = {
  runtime: string;
  current: { group: string; message: string | null; createdAt: string; when: string; rollout: number | null } | null;
  undoGoesTo: { group?: string; message?: string | null; createdAt?: string; when?: string; endRollout?: boolean } | null;
  undoNote: string | null;
  error?: string;
};
export type GuardAction = {
  created_at: string;
  actor: 'auto' | 'person' | 'pipeline';
  actor_user_id: string | null;
  action: string;
  channel: string;
  runtime_version: string | null;
  from_group: string | null;
  to_group: string | null;
  ok: boolean;
  reason: string | null;
};
export type GuardStatus = {
  ok: boolean;
  message?: string;
  channel: string;
  runtimes: GuardRuntime[];
  guard: { armed: boolean; changed_at: string; reason: string | null } | null;
  actions: GuardAction[];
  emailOn: boolean;
  expoOn: boolean;
};

/** Is the signed-in person Jon or Chase (release_admins)? Revalidated session, the database decides. */
export async function releaseAdmin(): Promise<{ id: string; email: string } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.rpc('is_release_admin');
  return data === true ? { id: user.id, email: user.email ?? '' } : null;
}

export async function callGuard<T = unknown>(action: 'status' | 'undo' | 'arm', channel: string): Promise<T> {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in first.');
  const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/release-guard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
    body: JSON.stringify({ action, channel }),
    cache: 'no-store',
  });
  return (await r.json()) as T;
}
