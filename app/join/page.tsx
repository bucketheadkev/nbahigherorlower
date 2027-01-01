import type { Metadata } from 'next';
import { JoinInviteScreen } from '@/components/tradeup/h2h/JoinInviteScreen';
import './invite.css';

const TITLE = '1B Run — 1v1 Invite';
const DESCRIPTION = "You've been challenged to a 1v1. Tap to join.";
const IMAGE = 'https://1brun.com/images/h2h-invite-og.jpg';

export const metadata: Metadata = {
  metadataBase: new URL('https://1brun.com'),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    type: 'website',
    url: 'https://1brun.com/join',
    siteName: '1B Run',
    images: [{ url: IMAGE, width: 1200, height: 630, alt: '1B Run 1v1 invite' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [IMAGE],
  },
};

export default function JoinPage() {
  return <JoinInviteScreen />;
}
