export interface LegalSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  link?: { href: string; label: string };
}

export const PRIVACY_POLICY = {
  title: 'Privacy Policy for 1B Run',
  effectiveDate: 'Effective date: January 1, 2027',
  intro:
    'KovA Studios operates 1B Run, a basketball game available on the website 1brun.com and as an iPhone app. This Privacy Policy describes the information the current game actually collects and how that information is used.',
  sections: [
    {
      heading: 'Accounts and Guest Play',
      paragraphs: [
        '1B Run supports guest play and optional permanent accounts.',
        'Guest play uses an anonymous Supabase account. That account has a user identifier and can store game progress, preferences, and multiplayer activity associated with the guest session.',
        'A permanent account can be created with an email address, password, and username. The email address is used to create the account, sign in, confirm the account when required, and send password-reset messages. KovA Studios does not receive or store the Apple ID password.',
      ],
      bullets: [
        'Email address for a permanent account',
        'Username chosen for the account',
        'Anonymous or permanent user identifier',
        'Authentication session information needed to keep the player signed in',
      ],
    },
    {
      heading: 'Gameplay and Game Data',
      paragraphs: [
        'When a player uses online features, 1B Run stores gameplay information needed to run the game. Depending on the modes used, this can include:',
      ],
      bullets: [
        'Bank Money, coins, XP, levels, and related reward history',
        'Classic Run, Trivia Run, Franchise, Rivals, Bounty, Daily Shot, and other mode progress and results',
        'Leaderboard scores, personal bests, and Wall of Fame records',
        'Player Hub votes, player requests, and related review information',
        'Settings and preferences stored for the account or the device',
      ],
      trailing:
        'Some solo progress and preferences are also stored locally on the device so the game can continue if the player is offline or signed out.',
    },
    {
      heading: 'Multiplayer',
      paragraphs: [
        'Public 1v1 and private friend matches use the player’s account identifier and a display name or username. 1B Run stores lobby or room codes, ready state, draft selections, match progress, results, and related timestamps so both players can finish the same match.',
        'Invitation links contain a room code so another player can join that lobby. Anyone who has the code or link can attempt to join while the lobby is open.',
      ],
    },
    {
      heading: 'Purchases and Subscriptions',
      paragraphs: [
        'On iPhone, coin packs, the Starter Bundle, Remove Ads, and 1B Run Pro are sold through Apple In-App Purchase. Apple processes the payment. 1B Run does not collect full payment-card numbers.',
        'To grant and restore purchases, 1B Run stores the product identifier, Apple transaction identifiers, purchase environment, grant status, entitlement flags, and subscription status needed to confirm that a purchase belongs to the signed-in account.',
        'Website play can recognize entitlements already attached to a signed-in account. New App Store purchases are completed in the iPhone app.',
      ],
    },
    {
      heading: 'Advertising',
      paragraphs: [
        'The current 1B Run app and website do not include an advertising SDK and do not currently serve ads. Shop and some modes include placeholders for future rewarded ads. Those placeholders do not grant coins or other rewards.',
        'If advertising is added later, this policy and the App Store privacy information will be updated before ads collect or share information.',
      ],
    },
    {
      heading: 'How We Use Information',
      paragraphs: ['Information is used to:'],
      bullets: [
        'Create and secure guest and permanent accounts',
        'Save and restore gameplay progress, balances, and rewards',
        'Operate leaderboards, Player Hub features, and multiplayer matches',
        'Verify App Store purchases, subscriptions, and restores',
        'Send account emails such as confirmation and password reset',
        'Maintain security, prevent abuse, and keep the game working',
        'Respond to support, privacy, and deletion requests',
      ],
      trailing: 'KovA Studios does not sell users’ personal information.',
    },
    {
      heading: 'Third-Party Services',
      paragraphs: [
        '1B Run uses service providers that process information to operate the game:',
      ],
      bullets: [
        'Supabase — authentication, database storage, and multiplayer synchronization',
        'Apple — App Store distribution, In-App Purchase, and device services for the iPhone app',
        'Vercel — hosting for the 1brun.com website',
      ],
      trailing:
        'These providers process information under their own privacy policies and terms. KovA Studios does not control their independent practices.',
    },
    {
      heading: 'Local Storage',
      paragraphs: [
        '1B Run uses local device storage for preferences, settings, cached balances, completed runs, multiplayer session information, and authentication sessions. Removing the app or clearing website data can remove locally stored information. It does not by itself delete information already stored for the account on KovA Studios servers.',
      ],
    },
    {
      heading: 'Public Information',
      paragraphs: [
        'Usernames, leaderboard scores, Wall of Fame records, and some Player Hub request details can be visible to other players. Email addresses are not shown on public leaderboards.',
      ],
    },
    {
      heading: 'Data Retention and Deletion',
      paragraphs: [
        'Information is retained as reasonably necessary to operate the game, maintain security, resolve disputes, process refunds or purchase restores, and comply with applicable obligations.',
        'Players can delete the current account in Settings → Delete Account, or by contacting onebillionrun@gmail.com. In-app deletion removes the current Supabase account and associated game records stored by KovA Studios, then clears local data on that device. Guest deletion creates a new anonymous session so the game remains usable. Permanent-account deletion signs the player out of that account.',
        'Deletion does not erase purchase records that Apple keeps for the Apple ID, and it does not reverse App Store charges. Copies that remain in provider backups or logs are deleted or overwritten according to those providers’ retention practices.',
      ],
    },
    {
      heading: 'Children’s Privacy',
      paragraphs: [
        '1B Run is not directed to children under 13, and KovA Studios does not knowingly collect personal information from children under 13. If we learn that such information has been collected, we will take appropriate steps to delete it.',
      ],
    },
    {
      heading: 'Data Security',
      paragraphs: [
        'KovA Studios uses reasonable technical measures intended to protect information. However, no electronic storage or transmission system can be guaranteed to be completely secure.',
      ],
    },
    {
      heading: 'User Choices',
      paragraphs: ['Players may:'],
      bullets: [
        'Play as a guest or create a permanent account',
        'Change the account username',
        'Request a password reset for a permanent account',
        'Delete the current account through Settings → Delete Account',
        'Contact KovA Studios with privacy questions or deletion requests at onebillionrun@gmail.com',
      ],
    },
    {
      heading: 'Changes to This Policy',
      paragraphs: [
        'This Privacy Policy may be updated as 1B Run changes. The updated policy will be posted on this page with a revised effective date.',
      ],
    },
    {
      heading: 'Contact',
      paragraphs: [
        'For privacy questions, support, or data-deletion requests, contact:',
        'KovA Studios',
        'onebillionrun@gmail.com',
      ],
    },
  ] satisfies Array<
    LegalSection & { trailing?: string; link?: { href: string; label: string } }
  >,
};

export const SUPPORT_CONTENT = {
  title: 'Player Support',
  paragraphs: [
    'Need help with 1B Run, multiplayer, or your data? Contact KovA Studios at:',
    'onebillionrun@gmail.com',
    'When contacting support, describe the issue, the device you’re using, and the steps that caused the problem. Do not include passwords or sensitive personal information.',
  ],
};
