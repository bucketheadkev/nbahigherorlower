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
        'Username chosen for the account, which is shown on leaderboards and other public game surfaces',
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
        'Wall of Fame induction and any custom jersey name, number, and team the player saves',
        'Settings and preferences stored for the account or the device',
      ],
      trailing:
        'Some solo progress and preferences are also stored locally on the device so the game can continue if the player is offline or signed out.',
    },
    {
      heading: 'Multiplayer',
      paragraphs: [
        'Public 1v1 and private friend matches use the player’s account identifier and a display name or username. 1B Run stores lobby or room codes, ready state, draft selections, match progress, results, emoji reactions, and related timestamps so both players can finish the same match.',
        'Invitation links contain a room code so another player can join that lobby. Anyone who has the code or link can attempt to join while the lobby is open.',
        'Usernames, Wall of Fame jerseys, and Player Hub requests are visible to other players. Objectionable usernames and jersey names are filtered. Players can report offensive public content to onebillionrun@gmail.com.',
      ],
    },
    {
      heading: 'Purchases and Subscriptions',
      paragraphs: [
        'On iPhone, coin packs, the Starter Bundle, Remove Ads, and 1B Run Pro are sold through Apple In-App Purchase. Apple processes the payment. 1B Run does not collect full payment-card numbers.',
        'Coins and Bank Money are virtual items used only inside 1B Run. They have no cash value and cannot be redeemed for money.',
        '1B Run Pro is an auto-renewing monthly subscription. Apple charges the Apple ID, renews the subscription unless it is cancelled at least 24 hours before the end of the current period, and provides restore and cancellation through Apple subscription settings.',
        'To grant and restore purchases, 1B Run stores the product identifier, Apple transaction identifiers, purchase environment, grant status, entitlement flags, and subscription status needed to confirm that a purchase belongs to the signed-in account.',
        'Website play can recognize entitlements already attached to a signed-in account. New App Store purchases are completed in the iPhone app.',
        'Rivals can award randomized Bank Money, coins, or an exclusive avatar. The current published ranges and avatar odds are shown in the in-game Rivals guide.',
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
        'Usernames, 1v1 display names, leaderboard scores, Wall of Fame records, custom jersey names and numbers, and some Player Hub request details can be visible to other players. Email addresses are not shown on public leaderboards.',
      ],
    },
    {
      heading: 'Data Retention and Deletion',
      paragraphs: [
        'Information is retained as reasonably necessary to operate the game, maintain security, resolve disputes, process refunds or purchase restores, and comply with applicable obligations.',
        'Players can delete the current account in Settings → Delete Account, or by contacting onebillionrun@gmail.com. In-app deletion removes the current Supabase account and associated game records stored by KovA Studios, including username, Wall of Fame jersey, public profile marks, and that account’s Player Hub votes, then clears local data on that device. Anonymous weekly Player Hub vote totals can remain so weekly history stays complete. After deletion, the game starts a new guest session so play can continue.',
        'If the account has 1B Run Pro, cancel the subscription in Apple settings before or after deletion. Deleting the 1B Run account does not cancel Apple billing.',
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

export const TERMS_OF_USE = {
  title: 'Terms of Use for 1B Run',
  effectiveDate: 'Effective date: January 1, 2027',
  intro:
    'These Terms of Use apply to 1B Run, operated by KovA Studios on 1brun.com and in the iPhone app. By playing, you agree to these terms and to the Privacy Policy.',
  sections: [
    {
      heading: 'The Game',
      paragraphs: [
        '1B Run is a basketball game. Classic, Franchise, Trivia, Half-Court Shot, Rivals, Bounty, Player Hub, and 1v1 matches are entertainment features. Scores, Bank Money, coins, and ranks exist only inside the game.',
        'We may update game features, reward amounts, and availability. Existing App Store purchases stay attached to the account that received them, subject to Apple’s purchase rules.',
      ],
    },
    {
      heading: 'Accounts',
      paragraphs: [
        'You can play as a guest or create a permanent account with an email address, password, and username. You are responsible for the activity on your account and for keeping your password private.',
        'Usernames are public. They must follow the Community Guidelines. We may refuse or reset a username that is blocked or already taken.',
      ],
    },
    {
      heading: 'Virtual Currency and Digital Items',
      paragraphs: [
        'Coins and Bank Money are virtual items. They have no cash value, cannot be redeemed for money, and cannot be transferred outside 1B Run except as the game itself allows through normal play.',
        'Buying a coin pack, Starter Bundle, Remove Ads, or 1B Run Pro is a purchase of a digital item or subscription through Apple. Apple processes the payment. Website play can use entitlements already attached to a signed-in account. New App Store purchases are completed in the iPhone app.',
        'The $49.99 coin pack uses product identifier com.1brun.coins.17000 and grants 30,000 coins after Apple confirms the purchase.',
      ],
    },
    {
      heading: '1B Run Pro Subscription',
      paragraphs: [
        '1B Run Pro is an auto-renewing monthly subscription sold through Apple. The current price is shown in the app before you subscribe.',
        'Payment is charged to your Apple ID. The subscription renews unless you cancel at least 24 hours before the end of the current period. You can manage or cancel it in Apple subscription settings. Unused portions of a period are handled by Apple’s refund rules.',
        'Deleting a 1B Run account does not cancel the Apple subscription. Restore Purchases reconnects an eligible Apple purchase to the signed-in 1B Run account.',
      ],
    },
    {
      heading: 'Randomized Rewards',
      paragraphs: [
        'Rivals can award randomized Bank Money, coins, or an exclusive avatar. The published Bank ranges, coin chances, and avatar odds are shown in the in-game Rivals guide. Other modes may also use random spins or matchmaking. None of these rewards are real-money prizes.',
      ],
    },
    {
      heading: 'User Content and Conduct',
      paragraphs: [
        'Usernames, Wall of Fame jersey names, Player Hub requests, and 1v1 reactions can be visible to other players. Do not post illegal, hateful, sexual, harassing, or otherwise objectionable content.',
        'Jersey names and public usernames are filtered for blocked terms. To report offensive content, email onebillionrun@gmail.com with the username or other details needed to find it. We may remove content or restrict accounts that break these rules.',
      ],
    },
    {
      heading: 'Account Deletion',
      paragraphs: [
        'You can delete the current account in Settings → Delete Account. Deletion removes the KovA Studios game account and associated game records described in the Privacy Policy, then starts a new guest session. Apple keeps its own App Store purchase history.',
      ],
    },
    {
      heading: 'Acceptable Use',
      paragraphs: [
        'Do not cheat, exploit bugs to create value, interfere with other players, or attempt to access accounts or systems you do not own. We may suspend access when needed to protect the game and other players.',
      ],
    },
    {
      heading: 'Apple Licensed Application',
      paragraphs: [
        'If you use the iPhone app, Apple’s Licensed Application End User License Agreement also applies. These Terms are between you and KovA Studios, not Apple. Apple is not responsible for the game or its content.',
      ],
    },
    {
      heading: 'Contact',
      paragraphs: [
        'Questions about these terms: KovA Studios, onebillionrun@gmail.com.',
      ],
    },
  ] satisfies Array<LegalSection & { trailing?: string }>,
};

export const COMMUNITY_GUIDELINES = {
  title: 'Community Guidelines',
  effectiveDate: 'Effective date: January 1, 2027',
  intro:
    '1B Run includes public names and a few player-submitted details. These guidelines keep those surfaces playable for everyone.',
  sections: [
    {
      heading: 'Public Content',
      paragraphs: [
        'Other players can see usernames, leaderboard scores, Wall of Fame records, custom jersey names and numbers, some Player Hub requests, and 1v1 display names.',
      ],
    },
    {
      heading: 'Not Allowed',
      paragraphs: ['Do not use public names or requests to:'],
      bullets: [
        'Harass, threaten, or impersonate another person',
        'Post hate speech, slurs, or sexual content',
        'Share personal information about yourself or anyone else',
        'Advertise scams or attempt to move the conversation off the game for abuse',
      ],
    },
    {
      heading: 'Filtering and Reports',
      paragraphs: [
        'Wall of Fame jersey names and public usernames are checked against a blocked-term list. A blocked name is rejected.',
        'To report a username, jersey, Player Hub request, or other public content, email onebillionrun@gmail.com. Include the name as it appears in the game and a short description of the problem. Do not include passwords.',
      ],
    },
    {
      heading: 'Enforcement',
      paragraphs: [
        'KovA Studios may reset a name, remove submitted content, or restrict an account that breaks these guidelines.',
      ],
    },
  ] satisfies Array<LegalSection & { trailing?: string }>,
};

export const SUPPORT_CONTENT = {
  title: 'Player Support',
  paragraphs: [
    'Need help with 1B Run, multiplayer, or your data? Contact KovA Studios at:',
    'onebillionrun@gmail.com',
    'When contacting support, describe the issue, the device you’re using, and the steps that caused the problem. Do not include passwords or sensitive personal information. To report a username, Wall of Fame jersey, or other public content, include the name as it appears in the game.',
  ],
};
