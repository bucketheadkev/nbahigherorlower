#!/usr/bin/env node
/**
 * Franchise economy simulation using the exact rebalance table.
 * Does not change prices. Prints scenario findings only.
 */

const ACQUIRE = 25_000_000;
const BASE_DAILY = 5_000_000;
const STEPS = [
  { level: 1, cost: 30_000_000, income: 1_500_000 },
  { level: 2, cost: 40_000_000, income: 1_750_000 },
  { level: 3, cost: 55_000_000, income: 2_000_000 },
  { level: 4, cost: 75_000_000, income: 2_250_000 },
  { level: 5, cost: 100_000_000, income: 2_500_000 },
  { level: 6, cost: 150_000_000, income: 3_000_000 },
  { level: 7, cost: 225_000_000, income: 3_500_000 },
  { level: 8, cost: 350_000_000, income: 4_000_000 },
  { level: 9, cost: 550_000_000, income: 5_000_000 },
  { level: 10, cost: 850_000_000, income: 6_000_000 },
];
const CATEGORIES = 10;
const STAGES = [
  { level: 1, name: 'Community Arena', at: 0 },
  { level: 2, name: 'Local Arena', at: 5 },
  { level: 3, name: 'City Arena', at: 10 },
  { level: 4, name: 'Regional Arena', at: 20 },
  { level: 5, name: 'Metropolitan Arena', at: 30 },
  { level: 6, name: 'Professional Arena', at: 40 },
  { level: 7, name: 'All-Star Arena', at: 50 },
  { level: 8, name: 'Championship Arena', at: 65 },
  { level: 9, name: 'World-Class Arena', at: 80 },
  { level: 10, name: 'Billionaire Arena', at: 100 },
];
const GOAL = 1_000_000_000;
const MAX_DAYS = 20_000;

function dailyIncome(levels) {
  let daily = BASE_DAILY;
  for (const level of levels) {
    for (const step of STEPS) {
      if (step.level <= level) daily += step.income;
    }
  }
  return daily;
}

function upgrades(levels) {
  return levels.reduce((sum, n) => sum + n, 0);
}

function cheapestBuy(levels) {
  let best = null;
  for (let i = 0; i < levels.length; i += 1) {
    const next = levels[i] + 1;
    if (next > 10) continue;
    const step = STEPS[next - 1];
    if (!best || step.cost < best.cost) best = { index: i, cost: step.cost, level: next };
  }
  return best;
}

function fmtDays(days) {
  if (days == null) return 'never';
  if (days < 365) return `${days}d`;
  const years = Math.floor(days / 365);
  const rem = days % 365;
  return rem ? `${years}y ${rem}d` : `${years}y`;
}

function money(n) {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(3)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  return `$${Math.round(n)}`;
}

function simulate({ activePerDay, collectEveryHours, strategy }) {
  let bank = 0;
  let owned = false;
  const levels = Array(CATEGORIES).fill(0);
  let day = 0;
  let hoursSinceCollect = 0;
  let accrued = 0;
  let passiveEarned = 0;
  let upgradeSpend = 0;
  let acquireDay = null;
  const stageDays = {};
  let maxDay = null;
  let billionDay = null;
  let hoursInWindow = 0;

  const noteStages = () => {
    const total = upgrades(levels);
    for (const stage of STAGES) {
      if (stageDays[stage.level] == null && total >= stage.at && (stage.level === 1 ? owned : true)) {
        if (stage.level === 1 && !owned) continue;
        stageDays[stage.level] = day + 1;
      }
    }
    if (owned && total >= 100 && maxDay == null) maxDay = day + 1;
  };

  const reinvest = () => {
    if (!owned || strategy !== 'reinvest') return;
    let bought = true;
    while (bought) {
      bought = false;
      const next = cheapestBuy(levels);
      if (next && bank >= next.cost) {
        bank -= next.cost;
        levels[next.index] = next.level;
        upgradeSpend += next.cost;
        bought = true;
        noteStages();
      }
    }
  };

  while (day < MAX_DAYS) {
    bank += activePerDay;

    if (strategy === 'save') {
      if (bank >= GOAL && billionDay == null) billionDay = day + 1;
      day += 1;
      if (billionDay != null) break;
      continue;
    }

    if (!owned && bank >= ACQUIRE) {
      bank -= ACQUIRE;
      owned = true;
      acquireDay = day + 1;
      hoursInWindow = 0;
      accrued = 0;
      hoursSinceCollect = 0;
      noteStages();
    }

    if (owned) {
      for (let hour = 0; hour < 24; hour += 1) {
        if (hoursInWindow < 24) {
          const gain = Math.floor(dailyIncome(levels) / 24);
          accrued += gain;
          passiveEarned += gain;
          hoursInWindow += 1;
        }
        hoursSinceCollect += 1;
        if (hoursSinceCollect >= collectEveryHours) {
          bank += accrued;
          accrued = 0;
          hoursSinceCollect = 0;
          hoursInWindow = 0;
          reinvest();
        }
      }
    }

    reinvest();
    if (bank >= GOAL && billionDay == null) billionDay = day + 1;
    day += 1;
    if (maxDay != null && billionDay != null) break;
  }

  return {
    acquireDay,
    stageDays,
    maxDay,
    billionDay,
    passiveEarned,
    upgradeSpend,
    endBank: bank,
    endDaily: owned ? dailyIncome(levels) : 0,
    endUpgrades: upgrades(levels),
  };
}

const scenarios = [
  { name: 'Passive only', active: 0 },
  { name: '$25M active / day', active: 25_000_000 },
  { name: '$50M active / day', active: 50_000_000 },
  { name: '$100M active / day', active: 100_000_000 },
  { name: '$200M active / day', active: 200_000_000 },
];

const collections = [
  { name: 'collect every 24h', hours: 24 },
  { name: 'collect every 8h', hours: 8 },
  { name: 'collect every 48h', hours: 48 },
];

console.log('Franchise economy simulation — exact rebalance table, no price changes\n');

for (const scenario of scenarios) {
  console.log(`== ${scenario.name} ==`);
  const save = simulate({
    activePerDay: scenario.active,
    collectEveryHours: 24,
    strategy: 'save',
  });
  console.log(
    `  Save for $1B, no Franchise: $1B available in ${fmtDays(save.billionDay)}; passive ${money(save.passiveEarned)}; upgrade spend ${money(save.upgradeSpend)}`,
  );

  for (const collection of collections) {
    const run = simulate({
      activePerDay: scenario.active,
      collectEveryHours: collection.hours,
      strategy: 'reinvest',
    });
    const stages = STAGES.map((stage) => `${stage.level}:${fmtDays(run.stageDays[stage.level] ?? null)}`).join(' ');
    console.log(`  Reinvest, ${collection.name}`);
    console.log(`    first arena ${fmtDays(run.acquireDay)} | max upgrades ${fmtDays(run.maxDay)} | $1B available ${fmtDays(run.billionDay)}`);
    console.log(`    stages ${stages}`);
    console.log(
      `    passive ${money(run.passiveEarned)} | upgrade spend ${money(run.upgradeSpend)} | end bank ${money(run.endBank)} | end upgrades ${run.endUpgrades} | end daily ${money(run.endDaily)}`,
    );
  }
  console.log('');
}
