import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SoundAudition } from '@/components/dev/SoundAudition';

export const metadata: Metadata = {
  title: 'Sound audition — 1B Run (dev)',
  robots: { index: false, follow: false },
};

/** Development-only. Release builds (website + Capacitor export) serve a 404 here. */
export default function SoundAuditionPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <SoundAudition />;
}
