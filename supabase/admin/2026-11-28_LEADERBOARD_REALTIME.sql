-- =============================================================================
-- STAGING: enable Realtime for Wins/Bank leaderboard source tables.
-- Safe to re-run. Do NOT apply to production until explicitly approved.
-- =============================================================================

DO $$
BEGIN
  -- Ensure publication exists (Supabase default).
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.user_leaderboard_runs') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'user_leaderboard_runs'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_leaderboard_runs;
  END IF;

  IF to_regclass('public.bank_accounts') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'bank_accounts'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.bank_accounts;
  END IF;

  IF to_regclass('public.user_leaderboard_pb') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'user_leaderboard_pb'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_leaderboard_pb;
  END IF;
END $$;

SELECT schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
  AND tablename IN ('user_leaderboard_runs', 'bank_accounts', 'user_leaderboard_pb')
ORDER BY tablename;
