# Production apply — 1v1 Bank rewards

**DO NOT RUN until ops approval.** Target: `rqogjyjfatnyuoorvyix` only.  
Refuse any connection containing `wxifsgypdyrruxybcrcw`.

Companion: `docs/PRODUCTION_H2H_BANK_REWARDS.md`.

## Apply

Paste in full, wait for success:

1. `../migrations/20261214_1_h2h_bank_rewards.sql`

## Immediate verify

```sql
select to_regprocedure(
  'public._h2h_try_award_bank_win(uuid,uuid,smallint,smallint,text,uuid,integer,bigint,text)'
) is not null as ok;

select exists (
  select 1 from pg_trigger
  where tgname = 'bank_on_h2h_finish_trg'
) as classic_trg;
```

## Rollback (disable)

```sql
drop trigger if exists bank_on_h2h_finish_trg on public.h2h_matches;
-- Restore pre-apply _h2h_trivia_finish from backup ticket (XP-only).
```

Do not claw back `h2h_win` ledger rows unless product explicitly requests it.
