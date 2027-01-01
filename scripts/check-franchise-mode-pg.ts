/**
 * Franchise rules, money and season engine against an in-memory Postgres (nothing remote).
 *
 *   npm run check:franchise            rules, schedule, standings, bracket, rewards
 *   npm run check:franchise -- 60      also plays 60 seasons per drafting style and reports the balance
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const SEASONS = Number(process.argv[2] ?? 0);
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const P = '00000000-0000-4000-8000-00000000000c';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
};

// The driver prints its whole bundle on an uncaught error; the message is what matters.
process.on('uncaughtException', (e: any) => { console.error(e.message, e.where ?? '', e.position ?? ''); process.exit(1); });

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
  CREATE TABLE auth.users (id uuid PRIMARY KEY);
  INSERT INTO auth.users VALUES ('${A}'), ('${B}'), ('${P}');
  CREATE FUNCTION public._require_permanent_uid() RETURNS uuid LANGUAGE plpgsql STABLE AS $$ BEGIN
    IF nullif(current_setting('t.uid', true), '') IS NULL THEN RAISE EXCEPTION 'PERMANENT_ACCOUNT_REQUIRED'; END IF; RETURN current_setting('t.uid')::uuid; END $$;
  CREATE FUNCTION public._user_xact_lock(p uuid) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended(p::text, 1)) $$;
  CREATE FUNCTION public._is_pro(p uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT p = '${P}'::uuid $$;
  CREATE TABLE public.coin_accounts (user_id uuid PRIMARY KEY, balance bigint NOT NULL DEFAULT 0);
  CREATE TABLE public.bank_accounts (user_id uuid PRIMARY KEY, balance bigint NOT NULL DEFAULT 0);
  CREATE TABLE public.coin_ledger (user_id uuid, amount bigint, kind text, source_ref text, metadata jsonb, UNIQUE (user_id, kind, source_ref), CONSTRAINT coin_ledger_kind_check CHECK (kind IN ('seed', 'rivals_reward')));
  CREATE TABLE public.bank_ledger (user_id uuid, amount bigint, kind text, source_ref text, metadata jsonb, UNIQUE (user_id, kind, source_ref), CONSTRAINT bank_ledger_kind_check CHECK (kind IN ('rollover', 'rivals_reward')));
  CREATE TABLE public.xp_t (user_id uuid, xp integer, kind text, ref text, UNIQUE (user_id, ref));
  CREATE FUNCTION public.coin_post(u uuid, a bigint, k text, r text, m jsonb DEFAULT '{}') RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO coin_ledger VALUES (u, a, k, r, m) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO coin_accounts VALUES (u, 0) ON CONFLICT DO NOTHING;
    UPDATE coin_accounts SET balance = balance + a WHERE user_id = u AND balance + a >= 0;
    IF NOT FOUND THEN RAISE EXCEPTION 'insufficient_coins' USING ERRCODE = 'P0001'; END IF; RETURN true; END $$;
  CREATE FUNCTION public.bank_post(u uuid, a bigint, k text, r text, m jsonb DEFAULT '{}') RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO bank_ledger VALUES (u, a, k, r, m) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO bank_accounts VALUES (u, a) ON CONFLICT (user_id) DO UPDATE SET balance = bank_accounts.balance + a; RETURN true; END $$;
  CREATE FUNCTION public._xp_grant(u uuid, x integer, k text, r text) RETURNS integer LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO xp_t VALUES (u, x, k, r) ON CONFLICT DO NOTHING; RETURN CASE WHEN FOUND THEN x ELSE 0 END; END $$;
  CREATE FUNCTION public.xp_total_for(u uuid) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(xp), 0)::integer FROM xp_t WHERE user_id = u $$;
  SELECT coin_post('${A}', 200, 'seed', 'a'), coin_post('${B}', 24, 'seed', 'b'), coin_post('${P}', 100, 'seed', 'c');
`);
await db.exec(read('supabase/migrations/20270102_1_franchise_mode_players.sql'));
const engine = read('supabase/migrations/20270102_2_franchise_mode.sql');
await db.exec(engine);
await db.exec(engine);
const five = read('supabase/migrations/20270102_3_franchise_five.sql');
await db.exec(five);
await db.exec(five);
const prices = read('supabase/migrations/20270102_4_franchise_prices.sql');
// One unfinished franchise on the old prices, and one that already signed a player on them.
await db.exec(`INSERT INTO fran_runs (user_id, seed, status, team, arena, coach, config, budget_left, roster)
  SELECT v.u::uuid, 1, 'draft', 'BOS', 'elite', 'elite', c.config, 475000000, v.roster::jsonb
  FROM fran_config c, (VALUES ('${A}', '{}'), ('${B}', '{"PG":"x"}')) v(u, roster)`);
await db.exec(prices);
await db.exec(prices);
const roles = read('supabase/migrations/20270103_1_franchise_role_players.sql');
await db.exec(roles);
await db.exec(roles);
await db.exec(`UPDATE fran_config SET config = config
  || '{"entry_coins":50}'::jsonb
  || jsonb_build_object('rewards', jsonb_build_object(
    'miss', (config->'rewards'->'miss') || '{"coins":0}'::jsonb,
    'playin', (config->'rewards'->'playin') || '{"coins":0}'::jsonb,
    'r1', (config->'rewards'->'r1') || '{"coins":0}'::jsonb,
    'r2', (config->'rewards'->'r2') || '{"coins":5}'::jsonb,
    'cf', (config->'rewards'->'cf') || '{"coins":15}'::jsonb,
    'finals', (config->'rewards'->'finals') || '{"coins":40}'::jsonb,
    'champion', (config->'rewards'->'champion') || '{"coins":90}'::jsonb
  ))`);
{
  const rows = (await db.query<{ u: string; left: number; team: number; v: number }>(`SELECT user_id::text AS u, budget_left::float8 AS left, (config ->> 'team_price')::float8 AS team, version AS v FROM fran_runs`)).rows;
  const fresh = rows.find((r) => r.u === A)!;
  const signed = rows.find((r) => r.u === B)!;
  check('an unsigned franchise moves to the new prices, once', fresh.left === 750_000_000 && fresh.team === 100_000_000 && fresh.v === 2, fresh);
  check('a franchise with a signed player keeps the prices it paid', signed.left === 475_000_000 && signed.team === 300_000_000 && signed.v === 1, signed);
  await db.exec('DELETE FROM fran_runs');
}
check('migrations apply, and apply again', true);
// From here on, any statement that gives a franchise money back stops the script.
await db.exec(`CREATE FUNCTION never_up() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.budget_left > OLD.budget_left THEN RAISE EXCEPTION 'BUDGET WENT UP from % to %', OLD.budget_left, NEW.budget_left; END IF; RETURN NEW; END $$;
  CREATE TRIGGER never_up BEFORE UPDATE ON fran_runs FOR EACH ROW EXECUTE FUNCTION never_up()`);

const one = async <T = any>(sql: string, args: unknown[] = []): Promise<T> => ((await db.query(sql, args)).rows[0] as { r: T }).r;
const as = (uid: string) => db.exec(`SET t.uid = '${uid}'`);
/** Called as the app would be: signed in, with no rights beyond the public functions. */
const rpc = async (sql: string): Promise<any> => {
  await db.exec('SET ROLE authenticated');
  try {
    return await one(`SELECT public.${sql} AS r`);
  } catch (e) {
    return { error: (e as Error).message };
  } finally {
    await db.exec('RESET ROLE');
  }
};
const money = async (uid: string) => ({
  coins: Number(await one(`SELECT coalesce((SELECT balance FROM coin_accounts WHERE user_id = '${uid}'), 0) AS r`)),
  bank: Number(await one(`SELECT coalesce((SELECT balance FROM bank_accounts WHERE user_id = '${uid}'), 0) AS r`)),
  xp: Number(await one(`SELECT xp_total_for('${uid}') AS r`)),
});

const FIVE = ['PG', 'SG', 'SF', 'PF', 'C'];
const TEN = [...FIVE, 'BPG', 'BSG', 'BSF', 'BPF', 'BC'];
let SLOTS = FIVE;
const pos = (s: string) => (s.length > 1 && s[0] === 'B' ? s.slice(1) : s);

// ---------------------------------------------------------------- access

await as(A);
check('players, runs and results cannot be read directly', /permission denied/.test((await rpc(`fran_rules() FROM public.fran_sims`)).error ?? ''));
check('internal functions are closed to the app', /permission denied/.test((await rpc(`_fran_season('BOS','elite','elite','{}','{}',1)`)).error ?? ''));
check('rules are readable before signing in', (await rpc('fran_rules()')).config.entry_coins === 50);
await as(B);
check('24 coins cannot start', (await rpc('fran_start()')).error === 'insufficient_coins' && (await money(B)).coins === 24);
check('a refused start leaves no run', (await rpc('fran_state()')).run === null);

// ---------------------------------------------------------------- a whole run through the public functions

type Card = { id: string; n: string; p: string[]; c: number; r: number[]; used?: boolean };

/** What the server says is left, recomputed from $1B and everything bought. Returns what is wrong. */
function books(run: any): string | null {
  const price = (list: { id: string; price: number }[], id: string | null) => (id ? list.find((x) => x.id === id)!.price : 0);
  const spent = (run.team ? run.config.team_price : 0) + price(run.config.arenas, run.arena) + price(run.config.coaches, run.coach)
    + Object.values(run.roster as Record<string, Card>).reduce((t, c) => t + c.c, 0);
  if (run.left !== 1_000_000_000 - spent) return `left ${run.left}, should be ${1_000_000_000 - spent}`;
  const open = 5 - Object.keys(run.roster).length;
  if (run.status === 'draft' && open && run.cap !== run.left - 12_000_000 * (open - 1)) return `cap ${run.cap} with ${run.left} and ${open} open`;
  if (run.status === 'draft' && open && run.cap < 12_000_000) return `only ${run.cap} for the next spot`;
  return null;
}

async function playRun(uid: string, label: string) {
  const wrong: string[] = [];
  await as(uid);
  const before = await money(uid);
  let s = await rpc('fran_start()');
  const again = await rpc('fran_start()');
  check(`${label}: starting twice charges 50 once`, again.run.id === s.run.id && (await money(uid)).coins === before.coins - 50, again);
  const id = s.run.id;
  const act = async (fn: string, ...args: string[]) => {
    if (!s.run) throw new Error(`before ${fn}: ${s.error}`);
    const r = await rpc(`${fn}('${id}', ${[s.run.version, ...args].join(', ')})`);
    const now = r.run ?? (await rpc('fran_state()')).run;
    const off = now ? books(now) : null;
    if (off) wrong.push(`${fn}: ${off}`);
    return r;
  };
  check(`${label}: steps cannot be skipped`, (await act('fran_buy', `'coach'`, `'elite'`)).error === 'wrong_step');
  const stale = s.run.version;
  s = await act('fran_buy', `'team'`, `'NOP'`);
  const late = await rpc(`fran_buy('${id}', ${stale}, 'team', 'BOS')`);
  check(`${label}: a late second tap changes nothing`, late.run.team === 'NOP' && late.run.left === 900_000_000, late);
  check(`${label}: an unknown choice is refused`, (await act('fran_buy', `'arena'`, `'palace'`)).error === 'invalid_choice');
  s = await act('fran_buy', `'arena'`, `'elite'`);
  s = await act('fran_buy', `'coach'`, `'elite'`);
  check(`${label}: dearest setup leaves $750M`, s.run.left === 750_000_000 && s.run.status === 'draft' && s.run.config.slots === 5);

  let swaps = 0;
  for (let n = 0; n < 5; n += 1) {
    s = await act('fran_spin', 'false');
    if (s.error) { check(`: spin `, false, s); return null; }
    const team = s.run.spin.team;
    const re = await act('fran_spin', 'false');
    if (re.run.spin.team !== team) check(`${label}: spinning again keeps the team`, false);
    if (n === 1) {
      for (const want of [1, 0]) {
        s = await act('fran_spin', 'true');
        if (s.run.rerolls !== want) check(`${label}: rerolls count down`, false, s.run.rerolls);
      }
      check(`${label}: a third reroll is refused`, (await act('fran_spin', 'true')).error === 'no_rerolls');
    }
    const open = SLOTS.filter((x) => !s.run.roster[x]);
    const fits = (c: Card) => !c.used && c.c <= s.run.cap && open.some((x) => c.p.includes(pos(x)));
    const board = s.run.spin.board as Card[];
    const dear = board.find((c) => !c.used && c.c > s.run.cap && open.some((x) => c.p.includes(pos(x))));
    if (dear) {
      const no = await act('fran_pick', `'${dear.id}'`, `'${open.find((x) => dear.p.includes(pos(x)))}'`);
      if (no.error !== 'over_budget') check(`${label}: an unaffordable pick is refused`, false, no);
    }
    // Always the dearest legal player: the quickest way to run out of money.
    const pick = board.find(fits);
    if (!pick) { check(`${label}: every spin has a legal pick`, false, { n, team }); return null; }
    const slot = open.find((x) => pick.p.includes(pos(x)))!;
    if (n === 0) check(`${label}: a bench spot is refused`, (await act('fran_pick', `'${pick.id}'`, `'BPG'`)).error === 'spot_taken');
    s = await act('fran_pick', `'${pick.id}'`, `'${slot}'`);
    if (s.error) { check(`${label}: pick ${n + 1}`, false, s); return null; }
    const other = FIVE.find((x) => x !== slot && !s.run.roster[x] && pick.p.includes(x));
    if (other) {
      s = await act('fran_move', `'${slot}'`, `'${other}'`);
      s = await act('fran_move', `'${other}'`, `'${slot}'`);
      swaps += 1;
    }
  }
  check(`${label}: dearest-first draft fills five spots`, Object.keys(s.run.roster).length === 5 && s.run.left >= 0, s.run.left);
  check(`${label}: eligible starters can swap back`, swaps > 0);
  check(`${label}: spending adds up`, Object.values(s.run.roster as Record<string, Card>).reduce((t, c) => t + c.c, 0) + s.run.left === 750_000_000);

  const v = s.run.version;
  s = await act('fran_simulate');
  const replay = await rpc(`fran_simulate('${id}', ${v})`);
  check(`${label}: simulating twice returns the same season`, JSON.stringify(replay.run.sim) === JSON.stringify(s.run.sim));
  check(`${label}: nothing past the season is sent`, !s.run.sim.playin && !s.run.sim.champion && !s.run.sim.result && !s.run.result && s.run.sim.rounds.length === 0);
  check(`${label}: a season in progress cannot be abandoned`, (await rpc(`fran_abandon('${id}')`)).error === 'season_started');
  check(`${label}: no early claim`, (await rpc(`fran_claim('${id}')`)).error === 'nothing_to_claim');
  check(`${label}: the roster is locked`, (await act('fran_move', `'PG'`, `'SG'`)).error === 'wrong_step');
  for (let i = 0; i < 8 && s.run.status === 'playing'; i += 1) {
    s = await act('fran_advance');
    if (s.run.status === 'playing' && (s.run.sim.champion || s.run.sim.rounds.length !== s.run.revealed - 2)) check(`${label}: later rounds stay hidden`, false);
  }
  const res = s.run.result;
  const mid = await money(uid);
  s = await rpc(`fran_claim('${id}')`);
  await rpc(`fran_claim('${id}')`);
  const after = await money(uid);
  const pay = s.config.rewards[res];
  const xp = pay.xp * (uid === P ? 2 : 1);
  check(`${label}: ${res} pays once (${pay.coins} coins, $${pay.bank}, ${xp} XP)`,
    after.coins - mid.coins === pay.coins && after.bank - mid.bank === pay.bank && after.xp - mid.xp === xp, { mid, after });
  check(`${label}: $1B less everything bought is what is left, after every step`, wrong.length === 0, wrong.slice(0, 5));
  check(`${label}: career counts the season once`, s.career.seasons >= 1 && s.run.paid.coin_balance === after.coins, s.career);
  return id;
}

const runA = await playRun(A, 'run');
await playRun(P, 'pro run');
await as(B);
check("another player's run is out of reach", (await rpc(`fran_claim('${runA}')`)).error === 'run_not_found');
await as(A);
const open = await rpc('fran_start()');
check('a new franchise opens after claiming', open.run.status === 'setup' && open.run.id !== runA);
check('abandoning closes it', (await rpc(`fran_abandon('${open.run.id}')`)).run === null);

// ---------------------------------------------------------------- the last dollars

{
  // Every combination of open spots, with exactly the reserve left for each and nothing more.
  await db.exec(`SELECT coin_post('${A}', 5000, 'seed', 'low')`);
  const cheap = (await db.query<{ id: string; person: string; eligible: string[]; price: number }>('SELECT player_id AS id, person, eligible, price::float8 AS price FROM fran_players WHERE price <= 12000000')).rows;
  const wrong: string[] = [];
  let refused = 0;
  let spins = 0;
  for (let mask = 1; mask < 32; mask += 1) {
    const open = FIVE.filter((_, i) => mask & (1 << i));
    const name = open.join('+');
    const roster: Record<string, string> = {};
    const people = new Set<string>();
    for (const slot of FIVE.filter((x) => !open.includes(x))) {
      const c = cheap.find((x) => x.eligible.includes(slot) && !people.has(x.person))!;
      roster[slot] = c.id;
      people.add(c.person);
    }
    let s = await rpc('fran_start()');
    const id = s.run.id;
    await db.query(`UPDATE fran_runs SET status = 'draft', team = 'BOS', arena = 'elite', coach = 'elite', roster = $2, budget_left = $3 WHERE id = $1`, [id, JSON.stringify(roster), open.length * 12_000_000]);
    s = await rpc('fran_state()');
    let left = open.length * 12_000_000;
    while (Object.keys(s.run.roster).length < 5) {
      const rerolls = s.run.rerolls;
      s = await rpc(`fran_spin('${id}', ${s.run.version}, false)`);
      spins += 1;
      if (s.error) { wrong.push(`${name}: spin ${s.error}`); break; }
      if (s.run.left !== left) wrong.push(`${name}: a spin moved the balance from ${left} to ${s.run.left}`);
      if (s.run.rerolls !== rerolls) wrong.push(`${name}: a free replacement used a reroll`);
      const spots = FIVE.filter((x) => !s.run.roster[x]);
      if (s.run.cap !== left - 12_000_000 * (spots.length - 1)) wrong.push(`${name}: cap ${s.run.cap}`);
      const board = s.run.spin.board as Card[];
      const dear = board.find((c) => !c.used && c.c > s.run.cap && spots.some((x) => c.p.includes(x)));
      if (dear) {
        const no = await rpc(`fran_pick('${id}', ${s.run.version}, '${dear.id}', '${spots.find((x) => dear.p.includes(x))}')`);
        if (no.error !== 'over_budget') wrong.push(`${name}: ${dear.n} at ${dear.c} was ${no.error ?? 'signed'}`);
        else refused += 1;
      }
      const pick = board.find((c) => !c.used && c.c <= s.run.cap && spots.some((x) => c.p.includes(x)));
      if (!pick) { wrong.push(`${name}: nobody to sign on ${s.run.spin.team}`); break; }
      s = await rpc(`fran_pick('${id}', ${s.run.version}, '${pick.id}', '${spots.find((x) => pick.p.includes(x))}')`);
      if (s.error) { wrong.push(`${name}: pick ${s.error}`); break; }
      left -= pick.c;
      if (s.run.left !== left) wrong.push(`${name}: signing at ${pick.c} left ${s.run.left}, not ${left}`);
    }
    if (left < 0 || Object.keys(s.run?.roster ?? {}).length !== 5) wrong.push(`${name}: no legal five`);
    await rpc(`fran_abandon('${id}')`);
  }
  check(`all 31 combinations of open spots finish a legal five on $12M a spot (${spins} spins, ${refused} unaffordable picks refused)`, wrong.length === 0 && refused > 0, wrong.slice(0, 6));
}

{
  // Half the league loses its cheap centers for a moment, so a roll often has nobody he could sign.
  await db.exec('BEGIN');
  await db.exec("UPDATE fran_players SET price = 50000000 WHERE price <= 12000000 AND 'C' = ANY (eligible) AND team IN (SELECT id FROM fran_teams WHERE idx % 2 = 0)");
  const four: Record<string, string> = {};
  const people = new Set<string>();
  for (const slot of ['PG', 'SG', 'SF', 'PF']) {
    const c = (await db.query<{ id: string; person: string }>('SELECT player_id AS id, person FROM fran_players WHERE price <= 12000000 AND $1 = ANY (eligible) ORDER BY player_id', [slot])).rows.find((x) => !people.has(x.person))!;
    four[slot] = c.id;
    people.add(c.person);
  }
  const wrong: string[] = [];
  let free = 0;
  for (let i = 0; i < 24; i += 1) {
    let s = await rpc('fran_start()');
    const id = s.run.id;
    await db.query("UPDATE fran_runs SET status = 'draft', team = 'BOS', arena = 'elite', coach = 'elite', roster = $2, budget_left = 12000000, rerolls_left = 0 WHERE id = $1", [id, JSON.stringify(four)]);
    s = await rpc('fran_state()');
    s = await rpc(`fran_spin('${id}', ${s.run.version}, false)`);
    if (s.error) { wrong.push(s.error); break; }
    if (s.run.spin.replaced) {
      free += 1;
      if (s.run.spin.replaced === s.run.spin.team) wrong.push('replaced by itself');
    }
    if (s.run.left !== 12_000_000 || s.run.rerolls !== 0) wrong.push(`left ${s.run.left}, rerolls ${s.run.rerolls}`);
    if (!(s.run.spin.board as Card[]).some((c) => !c.used && c.c <= 12_000_000 && c.p.includes('C'))) wrong.push(`nobody to sign on ${s.run.spin.team}`);
    await rpc(`fran_abandon('${id}')`);
  }
  await db.exec('ROLLBACK');
  check(`a team with nobody affordable is rerolled free, with no money added and no reroll used (${free} of 24 rolls)`, free > 0 && wrong.length === 0, wrong.slice(0, 5));
}

// ---------------------------------------------------------------- the season engine

type Row = { player_id: string; person: string; team: string; eligible: string[]; price: number; lvl: number };
const players = (await db.query<Row>(`SELECT player_id, person, team, eligible, price::float8 AS price, (sco + sho + def + ply + reb) / 5.0 AS lvl FROM fran_players`)).rows;
const info = new Map(players.map((p) => [p.player_id, p]));
const teams = (await db.query<{ id: string; conf: string }>('SELECT id, conf FROM fran_teams ORDER BY idx')).rows;
const config = await one('SELECT config AS r FROM fran_config');
// Try another range of opponent budgets without editing the migration: RIVALS=655,875
if (process.env.RIVALS) {
  const [low, high] = process.env.RIVALS.split(',').map(Number);
  config.sim = { ...config.sim, rivals_low: low! * 1e6, rivals_high: high! * 1e6 };
}
check('new rules: five slots, $100M team, arenas $25M / $50M / $75M',
  config.slots === 5 && config.team_price === 100_000_000
  && config.arenas.map((a: { price: number }) => a.price).join() === '25000000,50000000,75000000', config.arenas);
check('arena bonuses are unchanged', config.arenas.map((a: { home_pct: number }) => a.home_pct).join() === '2,4,6');
check('coach prices are unchanged', config.coaches.map((c: { price: number }) => c.price).join() === '25000000,40000000,40000000,50000000,50000000,75000000');
{
  const coachPrices = config.coaches.map((c: { price: number }) => c.price) as number[];
  const arenaPrices = config.arenas.map((a: { price: number }) => a.price) as number[];
  const lefts = arenaPrices.flatMap((arena) => coachPrices.map((coach) => 1_000_000_000 - 100_000_000 - arena - coach));
  check('every setup leaves $750M to $850M for the five', Math.min(...lefts) === 750_000_000 && Math.max(...lefts) === 850_000_000, lefts);
}

for (const s of SLOTS.slice(0, 5)) {
  const cheap = new Set(players.filter((p) => p.price <= config.reserve_per_spot && p.eligible.includes(s)).map((p) => p.person));
  check(`${s}: the reserve always buys someone (${cheap.size} players)`, cheap.size >= 20);
}

type Style = 'random' | 'average' | 'smart' | 'stars';
function draft(style: Style, budget: number): Record<string, string> {
  const roster: Record<string, string> = {};
  const people = new Set<string>();
  let left = budget;
  let rerolls = 2;
  while (Object.keys(roster).length < SLOTS.length) {
    const openSlots = SLOTS.filter((s) => !roster[s]);
    const cap = left - config.reserve_per_spot * (openSlots.length - 1);
    const team = teams[Math.floor(Math.random() * 30)].id;
    const legal = players.filter((p) => p.team === team && p.price <= cap && !people.has(p.person))
      .flatMap((p) => openSlots.filter((s) => p.eligible.includes(pos(s))).map((s) => ({ p, s })));
    if (!legal.length) continue;
    const openStart = openSlots.filter((s) => s === pos(s)).length;
    const unit = left / Math.max(1, openStart + (openSlots.length - openStart) * 0.45);
    const score = ({ p, s }: { p: Row; s: string }) => {
      const start = s === pos(s);
      if (style === 'random') return Math.random();
      if (style === 'stars') return p.price + (start ? 1 : 0);
      const aim = style === 'average' ? left / openSlots.length : unit * (start ? 2.3 : 1);
      const over = Math.max(0, p.price - aim) / 1e6;
      const under = Math.max(0, aim - p.price) / 1e6;
      if (style === 'average') return -over - under + Math.random() * 60 + (start ? 5 : 0);
      return p.lvl * (start ? 1.4 : 0.8) - over * 0.7 - under * 0.12;
    };
    const best = legal.reduce((a, b) => (score(b) > score(a) ? b : a));
    if (style === 'smart' && rerolls > 0 && best.p.price < unit * 1.1) { rerolls -= 1; continue; }
    roster[best.s] = best.p.player_id;
    people.add(best.p.person);
    left -= best.p.price;
  }
  return roster;
}

const season = async (team: string, arena: string, coach: string, roster: Record<string, string>, seed: number) =>
  one('SELECT public._fran_season($1, $2, $3, $4, $5, $6) AS r', [team, arena, coach, JSON.stringify(roster), JSON.stringify(config), seed]);

function audit(sim: any, team: string, roster: Record<string, string>): string[] {
  const bad: string[] = [];
  const t = Object.entries(sim.teams as Record<string, any>);
  const mine = sim.teams[team];
  if (t.length !== 30) bad.push('teams');
  if (t.reduce((n, [, x]) => n + x.w, 0) !== 1230) bad.push('total wins');
  if (t.some(([, x]) => x.w + x.l !== 82 || x.hw + x.aw !== x.w || x.hw > 41 || x.aw > 41)) bad.push('82 games');
  if (Math.abs(t.reduce((n, [, x]) => n + x.ppg - x.opp, 0)) > 2) bad.push('points for and against');
  for (const conf of ['East', 'West']) {
    const c = t.filter(([, x]) => x.conf === conf).sort((a, b) => a[1].seed - b[1].seed);
    if (c.map(([, x]) => x.seed).join() !== Array.from({ length: 15 }, (_, i) => i + 1).join()) bad.push('seeds');
    if (c.some(([, x], i) => i && x.w > c[i - 1][1].w)) bad.push('seed order');
  }
  for (const [, x] of t) {
    if (x.conf !== mine.conf) { if (x.log) bad.push('other conference log'); continue; }
    if (x.log.length !== 88 || [...x.log].filter((q: string) => q === 'W').length !== x.w || [...x.log].filter((q: string) => q === 'L').length !== x.l) bad.push('log');
  }
  const g = sim.games as number[][];
  if (g.length !== 82 || g.filter((x) => x[2]).length !== 41 || g.some((x) => x[3] === x[4])) bad.push('my games');
  if (g.filter((x) => x[3] > x[4]).length !== mine.w) bad.push('my wins');
  const pts = sim.stats.reduce((n: number, p: any) => n + p.pts, 0);
  if (Math.abs(pts - mine.ppg) > 0.6) bad.push(`player points ${pts} vs ${mine.ppg}`);
  const mins = SLOTS.length === 5 ? 240 : 241;
  if (Math.abs(sim.stats.reduce((n: number, p: any) => n + p.min, 0) - mins) > 4) bad.push('minutes');
  if (sim.stats.length !== SLOTS.length) bad.push('stat lines');
  const ids = sim.rosters as string[];
  const league = 30 * SLOTS.length;
  if (ids.length !== league || ids.some((x) => !x)) bad.push('league rosters');
  if (new Set(ids.map((x) => info.get(x)?.person)).size !== league) bad.push('a person plays for two teams');
  ids.forEach((x, i) => { if (!info.get(x)?.eligible.includes(pos(SLOTS[i % SLOTS.length]))) bad.push(`position ${x}`); });
  if (SLOTS.some((s) => !ids.includes(roster[s]))) bad.push('my roster');
  // Bracket: right sizes, every series stops at four, and winners are the ones who go on.
  const sizes = sim.rounds.map((r: any[]) => r.length).join();
  if (sizes !== '8,4,2,1') bad.push(`bracket ${sizes}`);
  sim.rounds.forEach((round: any[], n: number) => round.forEach((x, j) => {
    const hi = x.g.filter((q: number[]) => q[0] > q[1]).length;
    const lo = x.g.length - hi;
    const last = x.g[x.g.length - 1];
    if (Math.max(hi, lo) !== 4 || Math.min(hi, lo) > 3 || (hi === 4 ? x.hi : x.lo) !== x.w || (last[0] > last[1]) !== (hi === 4)) bad.push('series');
    if (x.g.map((q: number[]) => q[3]).join() !== '1,1,0,0,1,0,1'.slice(0, x.g.length * 2 - 1)) bad.push('home order');
    if (n > 0) {
      const from = [sim.rounds[n - 1][j * 2].w, sim.rounds[n - 1][j * 2 + 1].w].sort().join();
      if ([x.hi, x.lo].sort().join() !== from) bad.push('advancement');
    }
  }));
  for (const [i, conf] of ['East', 'West'].entries()) {
    const at = (s: number) => t.find(([, x]) => x.conf === conf && x.seed === s)![0];
    const [a, b, c] = sim.playin[conf];
    if (a.h !== at(7) || a.a !== at(8) || b.h !== at(9) || b.a !== at(10)) bad.push('play-in pairs');
    if (c.h !== (a.w === a.h ? a.a : a.h) || c.a !== b.w) bad.push('play-in final');
    const want = [[at(1), c.w], [at(4), at(5)], [at(3), at(6)], [at(2), a.w]];
    want.forEach(([h, l], j) => { const x = sim.rounds[0][i * 4 + j]; if (x.hi !== h || x.lo !== l) bad.push(`first round ${conf} ${j}`); });
  }
  const through = sim.rounds.filter((r: any[]) => r.some((x) => x.w === team)).length;
  const inField = sim.rounds[0].some((x: any) => x.hi === team || x.lo === team);
  const want = inField ? ['r1', 'r2', 'cf', 'finals', 'champion'][through] : mine.seed <= 10 ? 'playin' : 'miss';
  if (sim.result !== want) bad.push(`result ${sim.result} should be ${want}`);
  if (sim.mvp.team !== sim.champion || sim.rounds[3][0].w !== sim.champion) bad.push('champion');
  return bad;
}

const coaches = config.coaches.map((c: any) => c.id) as string[];
const setup = (style: Style) => style === 'smart' ? { arena: 'premium', coach: 'offensive', left: 1000 - 100 - 50 - 40 }
  : { arena: 'standard', coach: 'balanced', left: 1000 - 100 - 25 - 25 };
let bad: string[] = [];
const seen = new Map<string, number>();
let ms = 0;
for (let i = 0; i < 24; i += 1) {
  const team = teams[i].id;
  const roster = draft(i % 2 ? 'smart' : i % 4 ? 'average' : 'random', 810e6);
  const t0 = performance.now();
  const sim = await season(team, 'premium', coaches[i % 6], roster, 1000 + i);
  ms += performance.now() - t0;
  bad = bad.concat(audit(sim, team, roster).map((x) => `${team}: ${x}`));
  seen.set(sim.result, (seen.get(sim.result) ?? 0) + 1);
  if (i === 0) {
    const twice = await season(team, 'premium', coaches[0], roster, 1000);
    check('the same roster and seed always give the same season', JSON.stringify(twice) === JSON.stringify(sim));
  }
}
check('24 seasons: schedule, standings, play-in, bracket, rosters and box scores hold together', bad.length === 0, bad.slice(0, 8));

// A franchise that already signed players stays on the ten-spot rules it started with.
{
  const legacy = { ...config, slots: 10, sim: { ...config.sim, starters: 0.7, starters_playoffs: 0.76, starter_share: 0.72, rivals_low: 400_000_000, rivals_high: 790_000_000 } };
  SLOTS = TEN;
  const roster = draft('average', 700e6);
  const sim = await one('SELECT public._fran_season($1, $2, $3, $4, $5, $6) AS r', ['BOS', 'standard', 'balanced', JSON.stringify(roster), JSON.stringify(legacy), 77]);
  const problems = audit(sim, 'BOS', roster);
  check('a ten-player franchise still simulates', problems.length === 0 && Object.keys(roster).length === 10, problems.slice(0, 6));
  SLOTS = FIVE;
}
console.log(`      ${Math.round(ms / 24)} ms a season here; results ${JSON.stringify(Object.fromEntries(seen))}`);

// Every ending, settled through the real finish and claim with a stored season that ends that way.
const wanted = ['miss', 'playin', 'r1', 'r2', 'cf', 'finals', 'champion'];
await db.exec(`SELECT coin_post('${A}', 1000, 'seed', 'more')`);
for (const want of wanted) {
  let hit: { roster: Record<string, string>; seed: number; arena: string; coach: string; team: string } | null = null;
  const deep = want === 'finals' || want === 'champion';
  const style: Style = want === 'miss' ? 'random' : want === 'playin' || want === 'r1' ? 'average' : 'smart';
  for (let i = 0; i < (want === 'champion' ? 240 : 800) && !hit; i += 1) {
    const team = deep ? teams[i % 30].id : 'NYK';
    const arena = deep ? 'premium' : 'standard';
    const coach = deep ? coaches[i % 6] : 'balanced';
    const roster = draft(style, deep ? 810e6 : 850e6);
    const seed = deep ? 1000 + i : i;
    if ((await season(team, arena, coach, roster, seed)).result === want) hit = { roster, seed, arena, coach, team };
  }
  // A title is uncommon for a spun draft, so the payout path uses a legal five that fits the budget.
  if (!hit && want === 'champion') {
    const roster: Record<string, string> = {};
    const people = new Set<string>();
    let left = 750e6;
    for (const slot of ['C', 'PG', 'SF', 'PF', 'SG']) {
      const open = FIVE.filter((s) => !roster[s]).length;
      const cap = Math.min(left - config.reserve_per_spot * (open - 1), left / open + 28e6);
      const pick = players.filter((p) => p.eligible.includes(slot) && p.price <= cap && !people.has(p.person)).sort((a, b) => b.lvl - a.lvl || b.price - a.price)[0]!;
      roster[slot] = pick.player_id;
      people.add(pick.person);
      left -= pick.price;
    }
    for (let i = 0; i < 80 && !hit; i += 1) {
      if ((await season('BOS', 'elite', 'elite', roster, 4000 + i)).result === 'champion') hit = { roster, seed: 4000 + i, arena: 'elite', coach: 'elite', team: 'BOS' };
    }
  }
  if (!hit) { check(`ending ${want}`, false, 'not reached'); continue; }
  await as(A);
  let s = await rpc('fran_start()');
  const id = s.run.id;
  await db.query(`UPDATE fran_runs SET seed = $2, team = $6, arena = $4, coach = $5, status = 'draft', roster = $3 WHERE id = $1`, [id, hit.seed, JSON.stringify(hit.roster), hit.arena, hit.coach, hit.team]);
  s = await rpc(`fran_simulate('${id}', ${s.run.version})`);
  let stages = 1;
  while (s.run.status === 'playing') { s = await rpc(`fran_advance('${id}', ${s.run.version})`); stages += 1; }
  const before = await money(A);
  s = await rpc(`fran_claim('${id}')`);
  const after = await money(A);
  const pay = config.rewards[want];
  check(`ending ${want}: ${stages} stages, ${pay.coins} coins, $${pay.bank / 1e6}M, ${pay.xp} XP`,
    s.run.result === want && after.coins - before.coins === pay.coins && after.bank - before.bank === pay.bank && after.xp - before.xp === pay.xp, { before, after, got: s.run.result });
}
await as(A);
const career = (await rpc('fran_state()')).career;
check('career: titles and Finals recorded', career.championships >= 1 && career.finals >= 2, career);

// ---------------------------------------------------------------- balance report

for (const style of SEASONS ? (['random', 'average', 'stars', 'smart'] as Style[]) : []) {
  const wins: number[] = [];
  const res: Record<string, number> = {};
  const top: number[] = [];
  const last: number[] = [];
  const lead: number[] = [];
  for (let i = 0; i < SEASONS; i += 1) {
    const u = setup(style);
    const team = teams[i % 30].id;
    const sim = await season(team, u.arena, u.coach, draft(style, u.left * 1e6), 90_000 + i);
    wins.push(sim.teams[team].w);
    res[sim.result] = (res[sim.result] ?? 0) + 1;
    const all = Object.values(sim.teams as Record<string, any>).map((x) => x.w);
    top.push(Math.max(...all)); last.push(Math.min(...all));
    lead.push(Math.max(...sim.stats.map((p: any) => p.pts)));
  }
  const avg = (x: number[]) => (x.reduce((a, b) => a + b, 0) / x.length).toFixed(1);
  console.log(`${style.padEnd(8)} wins ${avg(wins)} (${Math.min(...wins)}-${Math.max(...wins)})  league best ${avg(top)} worst ${avg(last)}  top scorer ${avg(lead)}  ${JSON.stringify(res)}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
