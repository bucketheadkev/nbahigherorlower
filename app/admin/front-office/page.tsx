import type { Metadata } from 'next';
import { FrontOfficeReview } from '@/components/tradeup/pro/FrontOfficeReview';

export const metadata: Metadata = {
  title: 'Player request review',
  robots: { index: false, follow: false },
};

export default function FrontOfficeReviewPage() {
  return <FrontOfficeReview />;
}
