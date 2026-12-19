import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FranchisePropertyLab } from '@/components/dev/FranchisePropertyLab';
import { isFranchisePropertyV2Enabled } from '@/lib/tradeup/franchiseProperty/featureFlag';

export const metadata: Metadata = {
  title: 'Franchise property lab — 1B Run (dev)',
  robots: { index: false, follow: false },
};

/** Development-only. Release builds (website + Capacitor export) serve a 404 here. */
export default function FranchisePropertyLabPage() {
  if (process.env.NODE_ENV === 'production' || !isFranchisePropertyV2Enabled()) notFound();
  return <FranchisePropertyLab />;
}
