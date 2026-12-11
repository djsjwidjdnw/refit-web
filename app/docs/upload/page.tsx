import type { Metadata } from 'next';
import { UploadDoc } from './upload-doc';

export const metadata: Metadata = {
  title: 'Add a PDF | ReFitIQ',
  description: 'Add a PDF manual, drawing or data sheet to a boat or part in ReFitIQ.',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

// Opened from the ReFitIQ app ("Add a PDF"), with a one-time ticket the app got for this boat or
// part. No sign-in here: the ticket is the permission, checked again on the server.
export default async function UploadPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return <UploadDoc token={t ?? ''} />;
}
