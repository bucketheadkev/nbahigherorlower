export type Locale = 'en' | 'es';

export type MessageKey =
  | 'nav.myRuns'
  | 'nav.rivals'
  | 'nav.playerHub'
  | 'nav.bounty'
  | 'nav.franchise'
  | 'nav.wall'
  | 'nav.play'
  | 'nav.home'
  | 'nav.challenges'
  | 'nav.leaderboard'
  | 'nav.shop'
  | 'nav.rank'
  | 'nav.main'
  | 'profile.viewAllRuns'
  | 'shop.comingSoon'
  | 'shop.comingSoonCopy'
  | 'shop.coins'
  | 'shop.perks'
  | 'shop.restore'
  | 'shop.restoring'
  | 'home.draftA'
  | 'home.oneBillion'
  | 'home.teamWord'
  | 'home.askTitle'
  | 'home.askGoal'
  | 'home.modesButton'
  | 'home.coinPlus'
  | 'lang.switchToEn'
  | 'lang.switchToEs'
  | 'lang.en'
  | 'lang.es'
  | 'home.heroTitle'
  | 'intro.eyebrow'
  | 'intro.title'
  | 'intro.goal'
  | 'intro.step1'
  | 'intro.step2'
  | 'intro.step3'
  | 'intro.valuesTitle'
  | 'intro.valuesCopy'
  | 'intro.cta'
  | 'intro.seePrices'
  | 'intro.tapTier'
  | 'intro.sum'
  | 'home.heroSubtitle'
  | 'home.classicTitle'
  | 'home.classicDesc'
  | 'home.h2hTitle'
  | 'home.h2hDesc'
  | 'home.modesLabel'
  | 'home.challengeLabel'
  | 'home.bestRunLabel'
  | 'home.bestRunEmpty'
  | 'home.bankLabel'
  | 'home.coinsLabel'
  | 'home.profileLabel'
  | 'home.wallOfFame'
  | 'home.wallOfFameBlurb'
  | 'home.tipOffHint'
  | 'xp.level'
  | 'xp.toNext'
  | 'xp.congrats'
  | 'xp.reachedLevel'
  | 'xp.rewardLabel'
  | 'xp.rewardTitle'
  | 'xp.claim'
  | 'xp.continue'
  | 'xp.skip'
  | 'xp.levelUpTitle'
  | 'home.nextMilestone'
  | 'home.nextReward'
  | 'home.nextRewardCoins'
  | 'home.wallReached'
  | 'home.circuit'
  | 'home.circuitDesc'
  | 'home.franchises'
  | 'home.franchisesDesc'
  | 'home.myFranchise'
  | 'home.playButton'
  | 'home.modes'
  | 'home.modesClose'
  | 'home.bankMoney'
  | 'home.bankMoneyTitle'
  | 'home.railNext'
  | 'home.railReady'
  | 'home.railFinal'
  | 'home.bankMoneyBefore'
  | 'home.bankMoneyAmt'
  | 'home.bankMoneyAfter'
  | 'home.bankGoal'
  | 'home.bankWallHint'
  | 'home.bankProgressLabel'
  | 'home.bankGoalLabel'
  | 'home.bankMetLabel'
  | 'home.bankBillionaire'
  | 'home.bankClose'
  | 'home.bankExplainTitle'
  | 'home.bankExplainCopy'
  | 'home.bankExplainRollover'
  | 'home.bankExplainTrivia'
  | 'home.bankExplainBoard'
  | 'home.dynastyRoad'
  | 'home.dynastyUnsigned'
  | 'home.dynastyChestReady'
  | 'home.menuPlayer'
  | 'home.menuAccount'
  | 'home.menuGuest'
  | 'home.menuProgress'
  | 'home.menuLegends'
  | 'splash.loading'
  | 'game.home'
  | 'game.goal'
  | 'game.tagline'
  | 'game.h2hGoal'
  | 'game.team'
  | 'game.era'
  | 'game.roll'
  | 'h2h.showdownReady'
  | 'h2h.startShowdown'
  | 'h2h.waitingShowdown'
  | 'h2h.nextPosition'
  | 'h2h.seeResults'
  | 'h2h.waitingHostNext'
  | 'h2h.winsPosition'
  | 'h2h.tiePosition'
  | 'runs.eyebrow'
  | 'runs.title'
  | 'runs.emptyMeta'
  | 'runs.metaOne'
  | 'runs.metaMany'
  | 'runs.waiting'
  | 'runs.emptyCopy'
  | 'runs.bestBadge'
  | 'runs.valueLabel'
  | 'runs.statBest'
  | 'runs.statCount'
  | 'runs.statWins'
  | 'runs.aboveGoal'
  | 'runs.emptyTitle'
  | 'settings.language'
  | 'settings.languageHint'
  | 'settings.title'
  | 'settings.menu'
  | 'settings.playSection'
  | 'settings.soundEffects'
  | 'settings.soundOn'
  | 'settings.soundOff'
  | 'settings.haptics'
  | 'settings.hapticsOn'
  | 'settings.hapticsOff'
  | 'settings.h2hName'
  | 'settings.h2hNameTitle'
  | 'settings.h2hNameCopy'
  | 'settings.accountName'
  | 'settings.accountNameTitle'
  | 'settings.accountNameCopy'
  | 'settings.accountUsername'
  | 'settings.h2hUsername'
  | 'settings.privacy'
  | 'settings.terms'
  | 'settings.community'
  | 'settings.support'
  | 'settings.contactUs'
  | 'settings.deleteAccount'
  | 'settings.deleteTitle'
  | 'settings.deleteCopy'
  | 'settings.deleteConfirm'
  | 'settings.deleting'
  | 'settings.deleteSuccessTitle'
  | 'settings.deleteSuccessCopy'
  | 'settings.signOut'
  | 'settings.signOutTitle'
  | 'settings.signOutCopy'
  | 'settings.signingOut'
  | 'settings.logIn'
  | 'settings.createAccount'
  | 'settings.guest'
  | 'settings.joined'
  | 'settings.signInHint'
  | 'settings.cancel'
  | 'settings.save'
  | 'settings.close'
  | 'settings.ok'
  | 'settings.nameErrorChars'
  | 'settings.nameErrorTaken'
  | 'settings.editName'
  | 'settings.socials'
  | 'settings.legal'
  | 'challenges.eyebrow'
  | 'challenges.title'
  | 'challenges.completeLabel'
  | 'challenges.intro'
  | 'challenges.done'
  | 'challenges.unlocked'
  | 'challenges.progress'
  | 'challenges.filterLabel'
  | 'challenges.filterIncomplete'
  | 'challenges.filterComplete'
  | 'challenges.emptyIncomplete'
  | 'challenges.emptyComplete'
  | 'challenges.bankLabel'
  | 'challenges.earned'
  | 'leaderboard.eyebrow'
  | 'leaderboard.title'
  | 'leaderboard.world'
  | 'leaderboard.metaTop'
  | 'leaderboard.helpLabel'
  | 'leaderboard.helpCopy'
  | 'leaderboard.loading'
  | 'leaderboard.error'
  | 'leaderboard.retry'
  | 'leaderboard.emptyKicker'
  | 'leaderboard.emptyCopy'
  | 'leaderboard.emptyWeekly'
  | 'leaderboard.emptyDaily'
  | 'leaderboard.emptyAllTime'
  | 'leaderboard.you'
  | 'leaderboard.yourRank'
  | 'leaderboard.unranked'
  | 'leaderboard.myBank'
  | 'leaderboard.myWins'
  | 'leaderboard.winsUnit'
  | 'leaderboard.metricWins'
  | 'leaderboard.metricBank'
  | 'leaderboard.boardMetric'
  | 'leaderboard.filterBoard'
  | 'leaderboard.filterMode'
  | 'leaderboard.filterTime'
  | 'leaderboard.modeClassic'
  | 'leaderboard.timeLive'
  | 'leaderboard.weekly'
  | 'leaderboard.daily'
  | 'leaderboard.allTime'
  | 'leaderboard.weeklyWins'
  | 'leaderboard.dailyWins'
  | 'leaderboard.allTimeWins'
  | 'leaderboard.periods'
  | 'leaderboard.allTimeHint'
  | 'leaderboard.resetInDays'
  | 'leaderboard.resetInHours'
  | 'leaderboard.resetInMinutes'
  | 'leaderboard.wallGoal'
  | 'leaderboard.wallReached'
  | 'leaderboard.guestHint'
  | 'leaderboard.guestCta'
  | 'leaderboard.comingKicker'
  | 'leaderboard.comingCopy'
  | 'leaderboard.rankOf'
  | 'challenge.halfway-home.blurb'
  | 'challenge.closing-in.blurb'
  | 'challenge.hit-1b.blurb'
  | 'challenge.near-miss-950m.blurb'
  | 'challenge.no-second-chances.blurb'
  | 'challenge.all-in.blurb'
  | 'challenge.two-hundred-m-club.blurb'
  | 'challenge.balanced-books.blurb'
  | 'challenge.just-enough.blurb'
  | 'challenge.hit-1-05b.blurb'
  | 'challenge.billion-and-beyond.blurb'
  | 'challenge.elite-company.blurb'
  | 'challenge.no-headliners.blurb'
  | 'challenge.five-star-portfolio.blurb'
  | 'challenge.generational-wealth.blurb'
  | 'challenge.league-tour.blurb'
  | 'challenge.double-trouble.blurb'
  | 'challenge.triple-threat.blurb'
  | 'challenge.top-of-the-market.blurb'
  | 'challenge.clutch-investment.blurb'
  | 'challenge.perfect-range.blurb'
  | 'challenge.back-to-back-billions.blurb'
  | 'challenge.three-peat.blurb'
  | 'challenge.ten-billion-runs.blurb'
  | 'challenge.h2h-first-win.blurb'
  | 'challenge.h2h-billion.blurb'
  | 'challenge.h2h-clean-sweep.blurb'
  | 'challenge.h2h-statement.blurb'
  | 'challenge.h2h-three-wins.blurb';

const EN: Record<MessageKey, string> = {
  'nav.myRuns': 'My Runs',
  'nav.rivals': 'Rivals',
  'nav.playerHub': 'Player Hub',
  'nav.bounty': 'Bounty',
  'nav.franchise': 'Franchise',
  'nav.wall': 'Wall of Fame',
  'nav.play': 'Play',
  'nav.home': 'Home',
  'nav.challenges': 'Achievements',
  'nav.leaderboard': 'Leaderboard',
  'nav.shop': 'Shop',
  'profile.viewAllRuns': 'View all My Runs',
  'shop.comingSoon': 'Coming Soon',
  'shop.comingSoonCopy': 'The Shop opens soon. Your coins stay safe.',
  'shop.coins': 'Coins',
  'shop.perks': 'Perks',
  'shop.restore': 'Restore Purchases',
  'shop.restoring': 'Restoring…',
  'home.draftA': 'BUILD A',
  'home.oneBillion': '$1 BILLION',
  'home.teamWord': 'TEAM',
  'home.askTitle': 'CAN YOU BUILD A $1 BILLION TEAM?',
  'home.askGoal': 'MAKE 1 BILLION DOLLARS.',
  'home.modesButton': 'MODES',
  'home.coinPlus': 'Open Shop',
  'nav.rank': 'My Rank',
  'nav.main': 'Main',
  'lang.switchToEn': 'Switch to English',
  'lang.switchToEs': 'Cambiar a español',
  'lang.en': 'EN',
  'lang.es': 'ES',
  'home.heroTitle': 'DRAFT A TEAM WORTH $1B',
  'intro.eyebrow': 'THE GOAL',
  'intro.title': '$1,000,000,000',
  'intro.goal': 'Draft five players.',
  'intro.step1': 'Spin',
  'intro.step2': 'Pick',
  'intro.step3': 'Add them up',
  'intro.valuesTitle': 'Prices',
  'intro.valuesCopy': 'Better players cost more.',
  'intro.cta': 'Chase the billion',
  'intro.seePrices': 'See prices',
  'intro.tapTier': 'Tap a tier',
  'intro.sum': 'Your team is those five prices added up.',
  'home.heroSubtitle': 'Bank the rewards',
  'home.classicTitle': 'CLASSIC RUN',
  'home.classicDesc': 'Solo draft · Reach $1,000,000,000',
  'home.h2hTitle': '1V1',
  'home.h2hDesc': 'Invite a friend · private match · XP',
  'home.modesLabel': 'Game modes',
  'home.challengeLabel': 'Challenge',
  'home.bestRunLabel': 'My Best Run',
  'home.bestRunEmpty': '—',
  'home.bankLabel': 'My Bank',
  'home.coinsLabel': 'Coins',
  'home.profileLabel': 'Profile',
  'home.wallOfFame': 'Wall of Fame',
  'home.wallOfFameBlurb': 'For $1B Bank holders',
  'home.tipOffHint': 'Swipe up to tip off',
  'xp.level': 'LVL',
  'xp.toNext': 'XP to next level',
  'xp.congrats': 'CONGRATULATIONS',
  'xp.reachedLevel': "YOU'VE REACHED A NEW LEVEL",
  'xp.rewardLabel': 'Coins earned',
  'xp.rewardTitle': 'Reward',
  'xp.claim': 'CLAIM',
  'xp.continue': 'CONTINUE',
  'xp.skip': 'Skip',
  'xp.levelUpTitle': 'Level up',
  'home.nextMilestone': 'Next milestone {amount}',
  'home.nextReward': 'Next reward · {label}',
  'home.nextRewardCoins': '+{coins} coins',
  'home.wallReached': 'Wall of Fame unlocked',
  'home.circuit': 'Cash Cups',
  'home.circuitDesc': 'Every 2 hours',
  'home.franchises': 'Franchises',
  'home.franchisesDesc': 'Own a team',
  'home.myFranchise': 'My Franchise',
  'home.playButton': 'PLAY',
  'home.modes': 'MODE',
  'home.modesClose': 'Close',
  'home.bankMoney': 'Road to $1 Billion · Bank Money',
  'home.bankMoneyTitle': 'Bank Money',
  'home.railNext': 'Next',
  'home.railReady': 'Ready',
  'home.railFinal': 'Wall of Fame',
  'home.bankMoneyBefore': 'Road to ',
  'home.bankMoneyAmt': '$1 Billion',
  'home.bankMoneyAfter': ' · Bank Money',
  'home.bankGoal': 'Progress to $1 Billion',
  'home.bankWallHint': 'Hit $1B → public Wall of Fame. Tap to view.',
  'home.bankProgressLabel': 'Bank Money toward $1 billion. Open Wall of Fame',
  'home.bankGoalLabel': 'Goal',
  'home.bankMetLabel': 'Bank Money past $1 billion. Open Wall of Fame',
  'home.bankBillionaire': 'Billionaire',
  'home.bankClose': 'Close',
  'home.bankExplainTitle': 'Bank Money',
  'home.bankExplainCopy':
    'Bank Money is permanent in-game cash. It is separate from Coins used for perks and rerolls.',
  'home.bankExplainRollover':
    'Finish a Classic Run above $1,000,000,000 and every dollar over $1B is banked forever.',
  'home.bankExplainTrivia':
    'After a $1B Classic Run, you can take a bonus shot for extra Bank money — Easy +$10M, Medium +$25M, Hard +$50M. A miss keeps your rollover and adds no bonus.',
  'home.bankExplainBoard':
    'Climb the Bank Money leaderboard by your highest Bank ever — spending never lowers your rank.',
  'home.dynastyRoad': 'Dynasty Road',
  'home.dynastyUnsigned': 'a $1B run is waiting to be signed',
  'home.dynastyChestReady': 'a chest is ready to open',
  'home.menuPlayer': 'Player',
  'home.menuAccount': 'Account',
  'home.menuGuest': 'Guest · Sign in',
  'home.menuProgress': 'Progress',
  'home.menuLegends': 'Legends',
  'splash.loading': 'LOADING',
  'game.home': '← Home',
  'game.goal': 'GOAL',
  'game.tagline': 'BUILD A LEGENDARY FIVE',
  'game.h2hGoal': 'Draft a better team than {name}',
  'game.team': 'TEAM',
  'game.era': 'ERA',
  'game.roll': 'SPIN',
  'h2h.showdownReady': 'Lineups Locked',
  'h2h.startShowdown': 'Start Showdown',
  'h2h.waitingShowdown': 'Waiting for host to start…',
  'h2h.nextPosition': 'Next',
  'h2h.seeResults': 'See Results',
  'h2h.waitingHostNext': 'Waiting for host…',
  'h2h.winsPosition': '{name} wins {position}',
  'h2h.tiePosition': 'Tie — {position}',
  'runs.eyebrow': 'THE $1B CLUB',
  'runs.title': 'My Runs',
  'runs.emptyMeta': 'No runs yet',
  'runs.metaOne': '1 run',
  'runs.metaMany': '{count} runs',
  'runs.waiting': 'LOADING',
  'runs.emptyCopy': 'Every Classic Run that reaches $1,000,000,000 is saved here, lineup and all.',
  'runs.bestBadge': 'Best',
  'runs.valueLabel': 'Team value',
  'runs.statBest': 'Best run',
  'runs.statCount': '$1B runs',
  'runs.statWins': '$1B wins',
  'runs.aboveGoal': '{amount} rollover',
  'runs.emptyTitle': 'No $1B runs yet',
  'settings.language': 'Language',
  'settings.languageHint': 'Game text and guides',
  'settings.title': 'Settings',
  'settings.menu': 'Menu',
  'settings.playSection': 'Play',
  'settings.soundEffects': 'Sound Effects',
  'settings.soundOn': 'Sound effects on',
  'settings.soundOff': 'Sound effects off',
  'settings.haptics': 'Haptics',
  'settings.hapticsOn': 'Haptics on',
  'settings.hapticsOff': 'Haptics off',
  'settings.h2hName': 'Head-to-Head Name',
  'settings.h2hNameTitle': 'Head-to-Head Name',
  'settings.h2hNameCopy': 'This is the name opponents will see.',
  'settings.h2hUsername': 'YOUR USERNAME',
  'settings.accountName': 'Username',
  'settings.accountNameTitle': 'Change username',
  'settings.accountNameCopy': 'This is your account name on leaderboards and Home.',
  'settings.accountUsername': 'YOUR USERNAME',
  'settings.privacy': 'Privacy Policy',
  'settings.terms': 'Terms of Use',
  'settings.community': 'Community Guidelines',
  'settings.support': 'Player Support',
  'settings.contactUs': 'Contact Us',
  'settings.deleteAccount': 'Delete Account',
  'settings.deleteTitle': 'Delete Account?',
  'settings.deleteCopy':
    'This permanently deletes this account, including its email if you signed up, username, Bank Money, coins, XP, gameplay progress, leaderboard records, multiplayer history, Wall of Fame jersey, and purchase entitlements stored by 1B Run. If you have 1B Run Pro, cancel it in Apple subscription settings first; deleting the account does not stop Apple billing. Apple keeps its own App Store purchase history. This cannot be undone.',
  'settings.deleteConfirm': 'Delete Permanently',
  'settings.deleting': 'Deleting…',
  'settings.deleteSuccessTitle': 'Your account has been deleted',
  'settings.deleteSuccessCopy': 'The account and its stored game data were removed. You can keep playing as a guest.',
  'settings.signOut': 'Sign Out',
  'settings.signOutTitle': 'Sign Out?',
  'settings.signOutCopy':
    'You’ll need to log back in to sync progress across devices. Local play still works as a guest.',
  'settings.signingOut': 'Signing out…',
  'settings.logIn': 'Log In',
  'settings.createAccount': 'Create Account',
  'settings.guest': 'Guest',
  'settings.joined': 'Joined {date}',
  'settings.signInHint': 'Sign in to save progress across devices',
  'settings.cancel': 'Cancel',
  'settings.save': 'Save',
  'settings.close': 'Close',
  'settings.ok': 'OK',
  'settings.nameErrorChars': 'Use 3–20 letters, numbers, or underscores.',
  'settings.nameErrorTaken': 'That name can’t be used.',
  'settings.editName': 'Edit username',
  'settings.socials': 'Social',
  'settings.legal': 'Legal',
  'challenges.eyebrow': 'SEASON GOALS',
  'challenges.title': 'Achievements',
  'challenges.completeLabel': 'complete',
  'challenges.intro':
    'Hit milestones as you chase $1B. Harder goals stand out more.',
  'challenges.done': 'DONE',
  'challenges.unlocked': 'Achievement completed',
  'challenges.progress': '{done}/{total} complete',
  'challenges.filterLabel': 'Challenge filter',
  'challenges.filterIncomplete': 'To earn',
  'challenges.filterComplete': 'Earned',
  'challenges.emptyIncomplete':
    'You cashed every achievement. Flip to Earned to see your haul.',
  'challenges.emptyComplete':
    'No cash earned yet. Finish an achievement to make your first deposit.',
  'challenges.bankLabel': 'My Bank',
  'challenges.earned': 'EARNED',
  'leaderboard.eyebrow': 'CLASSIC RUN',
  'leaderboard.title': 'Leaderboard',
  'leaderboard.world': 'Top winners',
  'leaderboard.metaTop': 'Top 10 daily · Top 100 all-time · Top 10 win $10M Bank',
  'leaderboard.helpLabel': 'How wins work',
  'leaderboard.helpCopy':
    'A win is a Classic Run at $1B+. Daily resets every 24 hours. Top 10 each day get $10,000,000 Bank Money. All-time never resets. Sign in so finishes count.',
  'leaderboard.loading': 'Loading…',
  'leaderboard.error': 'Could not load the board.',
  'leaderboard.retry': 'Try again',
  'leaderboard.emptyKicker': 'OPEN COURT',
  'leaderboard.emptyCopy': 'Nobody on the board yet.',
  'leaderboard.emptyWeekly': 'No wins this week yet.',
  'leaderboard.emptyDaily': 'No wins in this 24h window yet.',
  'leaderboard.emptyAllTime': 'No all-time wins yet.',
  'leaderboard.you': 'You',
  'leaderboard.yourRank': 'Your rank',
  'leaderboard.unranked': 'Unranked',
  'leaderboard.myBank': 'My Bank',
  'leaderboard.myWins': 'My Wins',
  'leaderboard.winsUnit': 'Wins',
  'leaderboard.metricWins': 'Wins',
  'leaderboard.metricBank': 'Bank',
  'leaderboard.boardMetric': 'Board metric',
  'leaderboard.filterBoard': 'Board',
  'leaderboard.filterMode': 'Mode',
  'leaderboard.filterTime': 'Time',
  'leaderboard.modeClassic': 'Classic',
  'leaderboard.timeLive': 'Live',
  'leaderboard.weekly': 'Weekly',
  'leaderboard.daily': 'Daily',
  'leaderboard.allTime': 'All Time',
  'leaderboard.weeklyWins': 'Weekly Wins',
  'leaderboard.dailyWins': 'Daily Wins',
  'leaderboard.allTimeWins': 'All-Time Wins',
  'leaderboard.periods': 'Leaderboard period',
  'leaderboard.allTimeHint': 'Career $1B finishes',
  'leaderboard.resetInDays': 'Resets in {days}d {hours}h',
  'leaderboard.resetInHours': 'Resets in {hours}h',
  'leaderboard.resetInMinutes': 'Resets in {minutes}m',
  'leaderboard.wallGoal': '{amount} to the Wall of Fame',
  'leaderboard.wallReached': 'On the Wall of Fame',
  'leaderboard.guestHint': 'Create an account so your wins hit the board.',
  'leaderboard.guestCta': 'Create account',
  'leaderboard.comingKicker': 'COMING ONLINE',
  'leaderboard.comingCopy': 'The board is almost ready.',
  'leaderboard.rankOf': '#{rank}',
  'challenge.halfway-home.blurb':
    'Finish a Classic run worth $500,000,000 or more.',
  'challenge.closing-in.blurb':
    'Finish a Classic run worth $750,000,000 or more.',
  'challenge.hit-1b.blurb': 'Finish a Classic run worth $1,000,000,000 or more.',
  'challenge.near-miss-950m.blurb':
    'Finish a Classic run worth $950,000,000 or more — knock on the billion door.',
  'challenge.no-second-chances.blurb':
    'Build a $1 billion team without using either reroll.',
  'challenge.all-in.blurb':
    'Use both rerolls and still build a $1 billion team.',
  'challenge.two-hundred-m-club.blurb':
    'Build a $1 billion team with every player worth at least $200 million.',
  'challenge.balanced-books.blurb':
    'Keep your most and least valuable players within $15 million and cross $1 billion.',
  'challenge.just-enough.blurb': 'Finish between $1 billion and $1.015 billion.',
  'challenge.hit-1-05b.blurb': 'Build a team worth $1,050,000,000 or more.',
  'challenge.billion-and-beyond.blurb': 'Build a team worth at least $1.05 billion.',
  'challenge.elite-company.blurb': 'Build a team worth at least $1.075 billion.',
  'challenge.no-headliners.blurb':
    'Cross $1 billion without drafting anyone worth more than $210 million.',
  'challenge.five-star-portfolio.blurb':
    'Build a $1 billion team with all five players valued between $195 million and $215 million.',
  'challenge.generational-wealth.blurb':
    'Build a $1 billion team using players from at least four different eras.',
  'challenge.league-tour.blurb':
    'Build a $1 billion team using players from five different NBA teams.',
  'challenge.double-trouble.blurb':
    'Draft two players worth at least $215 million in one run.',
  'challenge.triple-threat.blurb':
    'Draft three players worth at least $210 million in one run.',
  'challenge.top-of-the-market.blurb': 'Draft a player worth $220 million.',
  'challenge.clutch-investment.blurb':
    'Enter your final selection below $800 million, then cross $1 billion.',
  'challenge.perfect-range.blurb': 'Finish between $1.025 billion and $1.035 billion.',
  'challenge.back-to-back-billions.blurb':
    'Complete two successful $1 billion runs in a row.',
  'challenge.three-peat.blurb':
    'Complete three successful $1 billion runs in a row.',
  'challenge.ten-billion-runs.blurb':
    'Save 10 separate billion-dollar squads in My Runs.',
  'challenge.h2h-first-win.blurb': 'Beat an opponent in 1v1.',
  'challenge.h2h-billion.blurb': 'Finish a 1v1 with a team worth $1 billion.',
  'challenge.h2h-clean-sweep.blurb': 'Win all five positions in one 1v1.',
  'challenge.h2h-statement.blurb': 'Win a 1v1 position by $75 million or more.',
  'challenge.h2h-three-wins.blurb': 'Beat opponents in 3 separate 1v1 matches.',
};

const ES: Record<MessageKey, string> = {
  'nav.myRuns': 'Mis Partidas',
  'nav.rivals': 'Rivales',
  'nav.playerHub': 'Player Hub',
  'nav.bounty': 'Bounty',
  'nav.franchise': 'Franquicia',
  'nav.wall': 'Muro de la Fama',
  'nav.play': 'Jugar',
  'nav.home': 'Inicio',
  'nav.challenges': 'Logros',
  'nav.leaderboard': 'Clasificación',
  'nav.shop': 'Tienda',
  'profile.viewAllRuns': 'Ver todas Mis Partidas',
  'shop.comingSoon': 'Próximamente',
  'shop.comingSoonCopy': 'La tienda abre pronto. Tus monedas están seguras.',
  'shop.coins': 'Monedas',
  'shop.perks': 'Ventajas',
  'shop.restore': 'Restaurar compras',
  'shop.restoring': 'Restaurando…',
  'home.draftA': 'CONSTRUYE UN',
  'home.oneBillion': '$1 BILLÓN',
  'home.teamWord': 'EQUIPO',
  'home.askTitle': '¿PUEDES ARMAR UN EQUIPO DE $1 BILLÓN?',
  'home.askGoal': 'HAZ 1 BILLÓN DE DÓLARES.',
  'home.modesButton': 'MODOS',
  'home.coinPlus': 'Abrir tienda',
  'nav.rank': 'Mi Rango',
  'nav.main': 'Principal',
  'lang.switchToEn': 'Switch to English',
  'lang.switchToEs': 'Cambiar a español',
  'lang.en': 'EN',
  'lang.es': 'ES',
  'home.heroTitle': 'ARMA UN EQUIPO DE $1B',
  'intro.eyebrow': 'LA META',
  'intro.title': '$1,000,000,000',
  'intro.goal': 'Elige cinco jugadores.',
  'intro.step1': 'Gira',
  'intro.step2': 'Elige',
  'intro.step3': 'Súmalos',
  'intro.valuesTitle': 'Precios',
  'intro.valuesCopy': 'Los mejores cuestan más.',
  'intro.cta': 'Por el billón',
  'intro.seePrices': 'Ver precios',
  'intro.tapTier': 'Toca un nivel',
  'intro.sum': 'Tu equipo es la suma de esos cinco precios.',
  'home.heroSubtitle': 'Cobra las recompensas',
  'home.classicTitle': 'PARTIDA CLÁSICA',
  'home.classicDesc': 'Draft en solitario · Alcanza $1,000,000,000',
  'home.h2hTitle': '1V1',
  'home.h2hDesc': 'Invita a un amigo · partida privada · XP',
  'home.modesLabel': 'Modos de juego',
  'home.challengeLabel': 'Desafío',
  'home.bestRunLabel': 'Mi mejor partida',
  'home.bestRunEmpty': '—',
  'home.bankLabel': 'Mi Banco',
  'home.coinsLabel': 'Monedas',
  'home.profileLabel': 'Perfil',
  'home.wallOfFame': 'Muro de la Fama',
  'home.wallOfFameBlurb': 'Para titulares Bank $1B',
  'home.tipOffHint': 'Desliza arriba para el salto',
  'xp.level': 'NVL',
  'xp.toNext': 'XP al siguiente nivel',
  'xp.congrats': 'FELICIDADES',
  'xp.reachedLevel': 'ALCANZASTE UN NUEVO NIVEL',
  'xp.rewardLabel': 'Monedas ganadas',
  'xp.rewardTitle': 'Recompensa',
  'xp.claim': 'COBRAR',
  'xp.continue': 'CONTINUAR',
  'xp.skip': 'Saltar',
  'xp.levelUpTitle': 'Subida de nivel',
  'home.nextMilestone': 'Próxima meta {amount}',
  'home.nextReward': 'Próxima recompensa · {label}',
  'home.nextRewardCoins': '+{coins} monedas',
  'home.wallReached': 'Muro de la Fama desbloqueado',
  'home.circuit': 'Copas de efectivo',
  'home.circuitDesc': 'Cada 2 horas',
  'home.franchises': 'Franquicias',
  'home.franchisesDesc': 'Ten tu equipo',
  'home.myFranchise': 'Mi franquicia',
  'home.playButton': 'JUGAR',
  'home.modes': 'MODO',
  'home.modesClose': 'Cerrar',
  'home.bankMoney': 'Camino a $1B · Banco',
  'home.bankMoneyTitle': 'Dinero del Banco',
  'home.railNext': 'Próx.',
  'home.railReady': 'Lista',
  'home.railFinal': 'Muro de la Fama',
  'home.bankMoneyBefore': 'Camino a ',
  'home.bankMoneyAmt': '$1B',
  'home.bankMoneyAfter': ' · Banco',
  'home.bankGoal': 'Progreso a $1 mil millones',
  'home.bankWallHint': 'Llega a $1B → Muro de la Fama público. Toca para ver.',
  'home.bankProgressLabel': 'Tu Banco hacia $1B. Abrir el Muro de la Fama',
  'home.bankGoalLabel': 'Meta',
  'home.bankMetLabel': 'Tu Banco supera $1B. Abrir el Muro de la Fama',
  'home.bankBillionaire': 'Milmillonario',
  'home.bankClose': 'Cerrar',
  'home.bankExplainTitle': 'Dinero del Banco',
  'home.bankExplainCopy':
    'El Dinero del Banco es efectivo permanente del juego. Es distinto de las Monedas para perks y rerolls.',
  'home.bankExplainRollover':
    'Si terminas un Classic Run por encima de $1,000,000,000, cada dólar sobre $1B se guarda para siempre.',
  'home.bankExplainTrivia':
    'Tras un Classic Run de $1B puedes hacer un tiro extra por más dinero del Banco — Fácil +$10M, Media +$25M, Difícil +$50M. Un fallo conserva el rollover y no añade bono.',
  'home.bankExplainBoard':
    'Sube en la clasificación del Banco por tu máximo histórico — gastar no baja tu puesto.',
  'home.dynastyRoad': 'Ruta de Dinastías',
  'home.dynastyUnsigned': 'una partida de $1B espera su fichaje',
  'home.dynastyChestReady': 'un cofre está listo para abrir',
  'home.menuPlayer': 'Jugador',
  'home.menuAccount': 'Cuenta',
  'home.menuGuest': 'Invitado · Inicia sesión',
  'home.menuProgress': 'Progreso',
  'home.menuLegends': 'Leyendas',
  'splash.loading': 'CARGANDO',
  'game.home': '← Inicio',
  'game.goal': 'META',
  'game.tagline': 'ARMA UN CINCO LEGENDARIO',
  'game.h2hGoal': 'Arma un mejor equipo que {name}',
  'game.team': 'EQUIPO',
  'game.era': 'ÉPOCA',
  'game.roll': 'GIRAR',
  'h2h.showdownReady': 'Quintetos listos',
  'h2h.startShowdown': 'Empezar el showdown',
  'h2h.waitingShowdown': 'Esperando a que el anfitrión empiece…',
  'h2h.nextPosition': 'Siguiente',
  'h2h.seeResults': 'Ver resultados',
  'h2h.waitingHostNext': 'Esperando al anfitrión…',
  'h2h.winsPosition': '{name} gana {position}',
  'h2h.tiePosition': 'Empate — {position}',
  'runs.eyebrow': 'EL CLUB DE $1B',
  'runs.title': 'Mis Partidas',
  'runs.emptyMeta': 'Aún no hay partidas',
  'runs.metaOne': '1 partida',
  'runs.metaMany': '{count} partidas',
  'runs.waiting': 'CARGANDO',
  'runs.emptyCopy': 'Cada Classic Run que llegue a $1,000,000,000 se guarda aquí, con su alineación.',
  'runs.bestBadge': 'Mejor',
  'runs.valueLabel': 'Valor del equipo',
  'runs.statBest': 'Mejor partida',
  'runs.statCount': 'Partidas de $1B',
  'runs.statWins': 'Victorias $1B',
  'runs.aboveGoal': '{amount} rollover',
  'runs.emptyTitle': 'Aún no hay partidas de $1B',
  'settings.language': 'Idioma',
  'settings.languageHint': 'Textos del juego y guías',
  'settings.title': 'Ajustes',
  'settings.menu': 'Menú',
  'settings.playSection': 'Jugar',
  'settings.soundEffects': 'Efectos de sonido',
  'settings.soundOn': 'Efectos de sonido activados',
  'settings.soundOff': 'Efectos de sonido desactivados',
  'settings.haptics': 'Háptica',
  'settings.hapticsOn': 'Háptica activada',
  'settings.hapticsOff': 'Háptica desactivada',
  'settings.h2hName': 'Nombre cara a cara',
  'settings.h2hNameTitle': 'Nombre cara a cara',
  'settings.h2hNameCopy': 'Este es el nombre que verán tus rivales.',
  'settings.accountName': 'Nombre de usuario',
  'settings.accountNameTitle': 'Cambiar nombre',
  'settings.accountNameCopy': 'Este es tu nombre de cuenta en clasificaciones e Inicio.',
  'settings.accountUsername': 'TU NOMBRE',
  'settings.h2hUsername': 'TU NOMBRE DE USUARIO',
  'settings.privacy': 'Política de privacidad',
  'settings.terms': 'Términos de uso',
  'settings.community': 'Normas de la comunidad',
  'settings.support': 'Soporte al jugador',
  'settings.contactUs': 'Contáctanos',
  'settings.deleteAccount': 'Eliminar cuenta',
  'settings.deleteTitle': '¿Eliminar cuenta?',
  'settings.deleteCopy':
    'Esto elimina de forma permanente esta cuenta, incluido el correo si te registraste, el nombre de usuario, Bank Money, monedas, XP, progreso, clasificaciones, historial multijugador, la camiseta del Wall of Fame y las compras guardadas por 1B Run. Si tienes 1B Run Pro, cancélalo primero en los ajustes de suscripción de Apple; eliminar la cuenta no detiene el cobro de Apple. Apple conserva su propio historial de App Store. No se puede deshacer.',
  'settings.deleteConfirm': 'Eliminar permanentemente',
  'settings.deleting': 'Eliminando…',
  'settings.deleteSuccessTitle': 'Tu cuenta se ha eliminado',
  'settings.deleteSuccessCopy': 'La cuenta y sus datos de juego se eliminaron. Puedes seguir jugando como invitado.',
  'settings.signOut': 'Cerrar sesión',
  'settings.signOutTitle': '¿Cerrar sesión?',
  'settings.signOutCopy':
    'Tendrás que volver a iniciar sesión para sincronizar el progreso entre dispositivos. Puedes seguir jugando como invitado.',
  'settings.signingOut': 'Cerrando sesión…',
  'settings.logIn': 'Iniciar sesión',
  'settings.createAccount': 'Crear cuenta',
  'settings.guest': 'Invitado',
  'settings.joined': 'Se unió {date}',
  'settings.signInHint': 'Inicia sesión para guardar el progreso entre dispositivos',
  'settings.cancel': 'Cancelar',
  'settings.save': 'Guardar',
  'settings.close': 'Cerrar',
  'settings.ok': 'OK',
  'settings.nameErrorChars': 'Usa 3–20 letras, números o guiones bajos.',
  'settings.nameErrorTaken': 'Ese nombre no se puede usar.',
  'settings.editName': 'Editar nombre de usuario',
  'settings.socials': 'Redes',
  'settings.legal': 'Legal',
  'challenges.eyebrow': 'METAS DE TEMPORADA',
  'challenges.title': 'Logros',
  'challenges.completeLabel': 'completados',
  'challenges.intro':
    'Cumple hitos mientras buscas $1B. Las metas más difíciles destacan más.',
  'challenges.done': 'LISTO',
  'challenges.unlocked': 'Logro completado',
  'challenges.progress': '{done}/{total} completados',
  'challenges.filterLabel': 'Filtro de logros',
  'challenges.filterIncomplete': 'Por ganar',
  'challenges.filterComplete': 'Ganados',
  'challenges.emptyIncomplete':
    'Cobraste todos los logros. Cambia a Ganados para ver tu botín.',
  'challenges.emptyComplete':
    'Aún no has ganado efectivo. Completa un logro para tu primer depósito.',
  'challenges.bankLabel': 'Mi Banco',
  'challenges.earned': 'GANADO',
  'leaderboard.eyebrow': 'CLASSIC RUN',
  'leaderboard.title': 'Clasificación',
  'leaderboard.world': 'Mejores',
  'leaderboard.metaTop': 'Top 10 diario · Top 100 histórico · Top 10 gana $10M Banco',
  'leaderboard.helpLabel': 'Cómo cuentan las victorias',
  'leaderboard.helpCopy':
    'Una victoria es un Classic Run de $1B+. Lo diario se reinicia cada 24 horas. El top 10 del día gana $10,000,000 en Dinero del Banco. Lo histórico no se reinicia. Inicia sesión para que cuenten.',
  'leaderboard.loading': 'Cargando…',
  'leaderboard.error': 'No se pudo cargar el tablero.',
  'leaderboard.retry': 'Reintentar',
  'leaderboard.emptyKicker': 'CANCHA ABIERTA',
  'leaderboard.emptyCopy': 'Aún no hay nadie en el tablero.',
  'leaderboard.emptyWeekly': 'Aún no hay victorias esta semana.',
  'leaderboard.emptyDaily': 'Aún no hay victorias en estas 24 h.',
  'leaderboard.emptyAllTime': 'Aún no hay victorias históricas.',
  'leaderboard.you': 'Tú',
  'leaderboard.yourRank': 'Tu puesto',
  'leaderboard.unranked': 'Sin puesto',
  'leaderboard.myBank': 'Mi Banco',
  'leaderboard.myWins': 'Mis victorias',
  'leaderboard.winsUnit': 'Victorias',
  'leaderboard.metricWins': 'Victorias',
  'leaderboard.metricBank': 'Banco',
  'leaderboard.boardMetric': 'Métrica del tablero',
  'leaderboard.filterBoard': 'Tablero',
  'leaderboard.filterMode': 'Modo',
  'leaderboard.filterTime': 'Tiempo',
  'leaderboard.modeClassic': 'Classic',
  'leaderboard.timeLive': 'En vivo',
  'leaderboard.weekly': 'Semanal',
  'leaderboard.daily': 'Diario',
  'leaderboard.allTime': 'Histórico',
  'leaderboard.weeklyWins': 'Semanal',
  'leaderboard.dailyWins': 'Diario',
  'leaderboard.allTimeWins': 'Histórico',
  'leaderboard.periods': 'Periodo de clasificación',
  'leaderboard.allTimeHint': 'Victorias de $1B en tu carrera',
  'leaderboard.resetInDays': 'Reinicia en {days}d {hours}h',
  'leaderboard.resetInHours': 'Reinicia en {hours}h',
  'leaderboard.resetInMinutes': 'Reinicia en {minutes}m',
  'leaderboard.wallGoal': 'Faltan {amount} para el Muro de la Fama',
  'leaderboard.wallReached': 'En el Muro de la Fama',
  'leaderboard.guestHint': 'Crea una cuenta para que tus victorias entren al tablero.',
  'leaderboard.guestCta': 'Crear cuenta',
  'leaderboard.comingKicker': 'EN CAMINO',
  'leaderboard.comingCopy': 'El tablero está casi listo.',
  'leaderboard.rankOf': '#{rank}',
  'challenge.halfway-home.blurb':
    'Termina una partida Clásica de $500,000,000 o más.',
  'challenge.closing-in.blurb':
    'Termina una partida Clásica de $750,000,000 o más.',
  'challenge.hit-1b.blurb':
    'Termina una partida Clásica de $1,000,000,000 o más.',
  'challenge.near-miss-950m.blurb':
    'Termina una partida Clásica de $950,000,000 o más — toca la puerta del billón.',
  'challenge.no-second-chances.blurb':
    'Arma un equipo de $1 mil millones sin usar ningún reroll.',
  'challenge.all-in.blurb':
    'Usa ambos rerolls y aún así arma un equipo de $1 mil millones.',
  'challenge.two-hundred-m-club.blurb':
    'Arma un equipo de $1 mil millones con cada jugador de al menos $200 millones.',
  'challenge.balanced-books.blurb':
    'Mantén a tus jugadores más y menos valiosos dentro de $15 millones y supera $1 mil millones.',
  'challenge.just-enough.blurb':
    'Termina entre $1 mil millones y $1.015 mil millones.',
  'challenge.hit-1-05b.blurb': 'Arma un quinteto de $1,050,000,000 o más.',
  'challenge.billion-and-beyond.blurb':
    'Arma un equipo de al menos $1.05 mil millones.',
  'challenge.elite-company.blurb':
    'Arma un equipo de al menos $1.075 mil millones.',
  'challenge.no-headliners.blurb':
    'Supera $1 mil millones sin draftear a nadie de más de $210 millones.',
  'challenge.five-star-portfolio.blurb':
    'Arma un equipo de $1 mil millones con los cinco jugadores entre $195 y $215 millones.',
  'challenge.generational-wealth.blurb':
    'Arma un equipo de $1 mil millones con jugadores de al menos cuatro eras distintas.',
  'challenge.league-tour.blurb':
    'Arma un equipo de $1 mil millones con jugadores de cinco equipos NBA distintos.',
  'challenge.double-trouble.blurb':
    'Draftea dos jugadores de al menos $215 millones en una partida.',
  'challenge.triple-threat.blurb':
    'Draftea tres jugadores de al menos $210 millones en una partida.',
  'challenge.top-of-the-market.blurb': 'Draftea un jugador de $220 millones.',
  'challenge.clutch-investment.blurb':
    'Entra a tu última selección por debajo de $800 millones y luego supera $1 mil millones.',
  'challenge.perfect-range.blurb':
    'Termina entre $1.025 mil millones y $1.035 mil millones.',
  'challenge.back-to-back-billions.blurb':
    'Completa dos partidas Clásicas exitosas de $1 mil millones seguidas.',
  'challenge.three-peat.blurb':
    'Completa tres partidas Clásicas exitosas de $1 mil millones seguidas.',
  'challenge.ten-billion-runs.blurb':
    'Guarda 10 quintetos distintos de mil millones en Mis Partidas.',
  'challenge.h2h-first-win.blurb': 'Vence a un rival en 1v1.',
  'challenge.h2h-billion.blurb': 'Termina un 1v1 con un equipo de $1 mil millones.',
  'challenge.h2h-clean-sweep.blurb': 'Gana las cinco posiciones en un 1v1.',
  'challenge.h2h-statement.blurb': 'Gana una posición de 1v1 por $75 millones o más.',
  'challenge.h2h-three-wins.blurb': 'Vence a rivales en 3 partidos 1v1 distintos.',
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  en: EN,
  es: ES,
};

export const LOCALE_STORAGE_KEY = 'oneb-run-locale';

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'es';
}

export function readStoredLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : 'en';
  } catch {
    return 'en';
  }
}

export function formatMessage(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    vars[key] !== undefined ? String(vars[key]) : `{${key}}`,
  );
}
