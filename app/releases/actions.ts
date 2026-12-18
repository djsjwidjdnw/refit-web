'use server';

import { revalidatePath } from 'next/cache';
import { callGuard, releaseAdmin } from '@/lib/releases/guard';

const CHANNELS = ['production', 'safety-test'];
const pick = (c: string) => (CHANNELS.includes(c) ? c : 'production');

export type UndoResult = { ok: boolean; message: string };

// Every action checks the person again (the page's check is not enough on its own: a server action
// is a public endpoint), then the function checks a third time.
export async function undoLastUpdate(channel: string): Promise<UndoResult> {
  if (!(await releaseAdmin())) return { ok: false, message: 'Only Jon and Chase can do this.' };
  try {
    const r = await callGuard<{ ok: boolean; results?: { runtime: string; ok: boolean; reason?: string }[]; message?: string }>('undo', pick(channel));
    revalidatePath('/releases');
    if (!r.results) return { ok: false, message: r.message ?? 'Nothing was changed.' };
    const done = r.results.filter((x) => x.ok).length;
    if (!done) return { ok: false, message: `Nothing was changed. ${r.results.map((x) => x.reason).filter(Boolean)[0] ?? ''}`.trim() };
    return { ok: true, message: `Done. ${done} of ${r.results.length} app versions are back on the last good update. Phones get it the next time they open the app. Chase has been told.` };
  } catch (e) {
    return { ok: false, message: `Could not reach the server: ${(e as Error).message}` };
  }
}

export async function turnAutoUndoOn(): Promise<UndoResult> {
  if (!(await releaseAdmin())) return { ok: false, message: 'Only Jon and Chase can do this.' };
  try {
    const r = await callGuard<{ ok: boolean }>('arm', 'production');
    revalidatePath('/releases');
    return r.ok ? { ok: true, message: 'Automatic undo is on again.' } : { ok: false, message: 'Could not turn it on.' };
  } catch (e) {
    return { ok: false, message: `Could not reach the server: ${(e as Error).message}` };
  }
}
