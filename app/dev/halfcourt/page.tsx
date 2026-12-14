import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HalfCourtDevEntry } from '@/components/tradeup/halfcourt/HalfCourtDevEntry';

export const metadata: Metadata = {
  title: 'Half-Court Shot — 1B Run (dev)',
  robots: { index: false, follow: false },
};

/** Development-only playable surface. Production builds 404. */
export default function HalfCourtDevPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HalfCourtDevEntry />;
}
