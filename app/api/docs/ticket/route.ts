import { NextResponse } from 'next/server';
import { checkTicket } from '@/lib/docs/ticket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// What an upload ticket is for (the boat, the part), or why it cannot be used.
export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t');
  const info = await checkTicket(t);
  if (!info.ok) return NextResponse.json(info, { status: 200 });
  return NextResponse.json({
    ok: true,
    job_name: info.job_name,
    capture_number: info.capture_number,
    capture_label: info.capture_label,
    kind: info.kind,
    user_name: info.user_name,
    expires_at: info.expires_at,
  });
}
