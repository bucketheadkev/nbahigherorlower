import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { WebPhoneShell } from '@/components/WebPhoneShell';
import { FULL_MOTION_BOOT_SCRIPT } from '@/lib/tradeup/motionPreference';
import './globals.css';
import './game-ui.css';
import './oneb-theme.css';
import './splash-intro.css';
import './oneb-economy.css';
import './franchises.css';
import './run-rewards.css';
import './xp-ui.css';
import './leaderboard.css';
import './my-runs.css';
import './trivia.css';
import './shop-ui.css';
import './perks-ui.css';
import './draft-court.css';
import './draft-arena.css';
import './onboarding.css';
import './run-home-ipad-portrait.css';
import './h2h-ipad-portrait.css';
import './web-phone.css';
import './web-responsive.css';
import './home-v2.css';
import './home-official.css';
import './home-plate.css';
import './theme-navy.css';
import './home-rh7.css';
import './home-rh9.css';
import './splash-cinematic.css';
import './rh10-system.css';
import './settings-guides.css';
import './settings-menu.css';
import './franchise-opening.css';
import './franchise-v5.css';
import './dynasty.css';
import './classic-arena.css';
import './classic-results.css';
import './classic-run-rewards.css';
import './rh11-system.css';
import './classic-gen2.css';
import './classic-g3.css';
import './classic-arena-v7.css';
import './classic-results-v7.css';
import './trivia-run.css';
import './community-voting.css';
import './shop-v12.css';
import './h2h-v2.css';
import './h2h-landing.css';
import './h2h-premium.css';
import './h2h-trivia.css';
import './progression.css';
import './account-profile.css';
import './premium-pass.css';
import './franchise-tycoon.css';
import './halfcourt-shot.css';
import './coin-balance.css';
import './progression-stage.css';
import './h2h-arena.css';
import './no-ads.css';
import './home-tiles.css';
import './home-cta.css';
import './pro.css';
import './beat-the-pro.css';
import './player-hub.css';
import './cash-cups.css';
import './game-guide.css';
import './rivals.css';
import './franchise-mode.css';
import './wall.css';
import './clipboard.css';
import './spin-3d.css';
import './perks-dock.css';
import './eval-machine.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://1brun.com'),
  title: '1B Run',
  description: 'Build your five. Reach one billion dollars.',
  applicationName: '1B Run',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: '1B Run',
  },
  openGraph: {
    title: '1B Run',
    description: 'Build your five. Reach one billion dollars.',
    type: 'website',
    url: 'https://1brun.com',
    images: [{ url: '/images/h2h-invite-og.jpg', width: 1200, height: 630, alt: '1B Run' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: '1B Run',
    description: 'Build your five. Reach one billion dollars.',
    images: ['/images/h2h-invite-og.jpg'],
  },
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  themeColor: '#010814',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
      style={{ background: '#010814' }}
    >
      <head>
        {/* Home's ball: the intro throws its own copy onto this one. */}
        <link rel="preload" as="image" href="/images/home-v11/ball.webp" />
        <link rel="preload" as="image" href="/images/1b-run-app-icon-squircle.png?v=1" />
        <link rel="preload" as="image" href="/images/1b-run-logo-cobalt.webp?v=1" />
        <link rel="preload" as="image" href="/images/arena/draft-court.jpg" media="(max-width: 767px)" />
        <meta name="theme-color" content="#010814" />
        <style
          dangerouslySetInnerHTML={{
            __html: `
html,body{background:#010814!important}
html.oneb-booting body::before{content:"";position:fixed;inset:0;z-index:10050;background:#010814;pointer-events:none}
.oneb-intro{position:fixed;inset:0;z-index:200;width:100%;height:100dvh;overflow:hidden;background:#010814;pointer-events:none;touch-action:none}
.oneb-intro.oneb-intro--run:not(.is-exiting){pointer-events:auto}
.oneb-intro.is-exiting{pointer-events:none!important;opacity:0;visibility:hidden}
.oneb-intro__veil{position:absolute;inset:0;background:#010814;z-index:0}
.oneb-intro__stage{position:absolute;inset:0;z-index:2;display:grid;place-items:center;place-content:center}
.oneb-intro__brand{justify-self:center;align-self:center;margin:0;transform-origin:center center}
.oneb-intro__studio{display:none!important}
.oneb-intro__logo-stage{opacity:0;filter:blur(20px);transform:scale(0.88);width:min(44vw,11rem);aspect-ratio:1/1}
.oneb-intro__wordmark,.oneb-intro__load{opacity:0}
.oneb-intro__ring,.oneb-intro__logo-pulse,.oneb-intro__mote{display:none!important}
.oneb-intro__logo{width:100%;height:100%;display:block;object-fit:contain;background:transparent;-webkit-touch-callout:none;user-select:none}
.run-home{position:relative;overflow:hidden;min-height:100dvh;background:#010814}
.run-home__ui{position:relative;z-index:2}
`.replace(/\n/g, ''),
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.classList.add('oneb-booting');`,
          }}
        />
        <script dangerouslySetInnerHTML={{ __html: FULL_MOTION_BOOT_SCRIPT }} />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var cap=window.Capacitor;if(cap&&cap.isNativePlatform&&cap.isNativePlatform()){document.documentElement.dataset.platform='native';return;}if(!cap){document.documentElement.dataset.platform='web';}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased" style={{ background: '#010814' }}>
        <WebPhoneShell>{children}</WebPhoneShell>
      </body>
    </html>
  );
}
