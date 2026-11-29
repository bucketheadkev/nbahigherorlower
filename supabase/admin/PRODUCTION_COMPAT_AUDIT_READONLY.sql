-- =============================================================================
-- PRODUCTION READ-ONLY COMPAT AUDIT (rqogjyjfatnyuoorvyix)
-- ONE result table (Supabase SQL Editor only shows the last query).
-- Paste into production → SQL Editor → Run. SELECT only. Changes nothing.
-- Paste this whole result grid back to Cursor.
-- =============================================================================

select *
from (
  -- A) Tables the latest client needs
  select 10 as sort, 'A_table'::text as section, 'profiles'::text as check_name,
         (to_regclass('public.profiles') is not null)::text as value
  union all select 11, 'A_table', 'coin_ledger',
         (to_regclass('public.coin_ledger') is not null)::text
  union all select 12, 'A_table', 'bank_ledger',
         (to_regclass('public.bank_ledger') is not null)::text
  union all select 13, 'A_table', 'bank_accounts',
         (to_regclass('public.bank_accounts') is not null)::text
  union all select 14, 'A_table', 'user_leaderboard_runs',
         (to_regclass('public.user_leaderboard_runs') is not null)::text
  union all select 15, 'A_table', 'user_classic_progress',
         (to_regclass('public.user_classic_progress') is not null)::text
  union all select 16, 'A_table', 'classic_player_seat_values',
         (to_regclass('public.classic_player_seat_values') is not null)::text
  union all select 17, 'A_table', 'rooms',
         (to_regclass('public.rooms') is not null)::text

  -- B) RPCs the latest client needs
  union all select 20, 'B_rpc', 'classic_run_begin',
         (to_regprocedure('public.classic_run_begin()') is not null)::text
  union all select 21, 'B_rpc', 'classic_spin(uuid,text)',
         (to_regprocedure('public.classic_spin(uuid,text)') is not null)::text
  union all select 22, 'B_rpc', 'classic_run_submit(uuid)',
         (to_regprocedure('public.classic_run_submit(uuid)') is not null)::text
  union all select 23, 'B_rpc', 'get_my_coin_balance',
         (to_regprocedure('public.get_my_coin_balance()') is not null)::text
  union all select 24, 'B_rpc', 'coin_claim_welcome',
         (to_regprocedure('public.coin_claim_welcome()') is not null)::text
  union all select 25, 'B_rpc', 'coin_award_classic_run',
         (to_regprocedure('public.coin_award_classic_run(text)') is not null)::text
  union all select 26, 'B_rpc', 'get_my_bank_balance',
         (to_regprocedure('public.get_my_bank_balance()') is not null)::text
  union all select 27, 'B_rpc', 'create_room',
         (
           to_regprocedure('public.create_room(text,text)') is not null
           or to_regprocedure('public.create_room(text)') is not null
           or exists (
             select 1 from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'create_room'
           )
         )::text

  -- C) Legacy / security flags
  union all select 30, 'C_legacy', 'credit_my_coins_present',
         (to_regprocedure('public.credit_my_coins(bigint,text,text)') is not null)::text
  union all select 31, 'C_legacy', 'submit_classic_leaderboard_lineup_present',
         (
           exists (
             select 1 from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'submit_classic_leaderboard_lineup'
           )
         )::text

  -- D) Achievement Bank payout status (retired system)
  union all select 40, 'D_achievements', 'elite_company_pays',
         coalesce(
           (
             select public.achievement_cash_reward('elite-company')::text
             where to_regprocedure('public.achievement_cash_reward(text)') is not null
           ),
           'fn_missing'
         )
  union all select 41, 'D_achievements', 'hit_1b_pays',
         coalesce(
           (
             select public.achievement_cash_reward('hit-1b')::text
             where to_regprocedure('public.achievement_cash_reward(text)') is not null
           ),
           'fn_missing'
         )
  union all select 42, 'D_achievements', 'achievement_bank_trigger_present',
         exists (
           select 1
           from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relname = 'user_achievement_progress'
             and t.tgname = 'bank_credit_achievements_trg'
             and not t.tgisinternal
         )::text

  -- E) Data preservation counts (no PII)
  union all select 50, 'E_counts', 'auth_users',
         (select count(*)::text from auth.users)
  union all select 51, 'E_counts', 'profiles',
         case when to_regclass('public.profiles') is null then 'table_missing'
              else (select count(*)::text from public.profiles) end
  union all select 52, 'E_counts', 'coin_ledger_rows',
         case when to_regclass('public.coin_ledger') is null then 'table_missing'
              else (select count(*)::text from public.coin_ledger) end
  union all select 53, 'E_counts', 'bank_ledger_rows',
         case when to_regclass('public.bank_ledger') is null then 'table_missing'
              else (select count(*)::text from public.bank_ledger) end
  union all select 54, 'E_counts', 'bank_accounts',
         case when to_regclass('public.bank_accounts') is null then 'table_missing'
              else (select count(*)::text from public.bank_accounts) end
  union all select 55, 'E_counts', 'leaderboard_runs',
         case when to_regclass('public.user_leaderboard_runs') is null then 'table_missing'
              else (select count(*)::text from public.user_leaderboard_runs) end
  union all select 56, 'E_counts', 'classic_progress_rows',
         case when to_regclass('public.user_classic_progress') is null then 'table_missing'
              else (select count(*)::text from public.user_classic_progress) end
  union all select 57, 'E_counts', 'seat_value_rows',
         case when to_regclass('public.classic_player_seat_values') is null then 'table_missing'
              else (select count(*)::text from public.classic_player_seat_values) end

  -- F) Connection identity
  union all select 60, 'F_meta', 'database', current_database()::text
  union all select 61, 'F_meta', 'role', current_user::text
) as audit
order by sort;
