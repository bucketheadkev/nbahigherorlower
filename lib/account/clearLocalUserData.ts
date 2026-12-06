/** Local storage keys written by 1B Run (solo progress, settings, multiplayer prefs). */
const APP_LOCAL_STORAGE_KEYS = [
  'ballion_mp_active_room_v1',
  'ballion_h2h_username_v1',
  'ballion_h2h_entitlements_dev_v1',
  'oneb-run-locale',
  'oneb_billion_runs_v1',
  'oneb_challenges_v1',
  'oneb_challenges_cloud_owner_v1',
  'oneb_challenges_materialize_ok_v1',
  'oneb_challenges_migrate_source_v1',
  'oneb_bank_paid_seen_v1',
  'oneb_bank_ledger_v1',
  'oneb_bank_ledger_by_user_v1',
  'oneb_bank_peak_v1',
  'oneb_bank_peak_by_user_v1',
  'oneb_bank_server_cache_v2',
  'oneb_trivia_paid_v1',
  'oneb_cash_table_wager_v1',
  'oneb_wager_draft_v1',
  'oneb_wager_slip_v1',
  'oneb_run_bonus_catchup_v1',
  'oneb_surplus_v1',
  'oneb_run_bonus_v1',
  'oneb_wall_of_fame_local_v1',
  'oneb_wall_signature_v1',
  'oneb_classic_cloud_owner_v1',
  'oneb_classic_migrate_source_v1',
  'oneb_guest_classic_snapshot_v1',
  'oneb_xp_profile_v1',
  'oneb_xp_owner_v1',
  'oneb_xp_profiles_by_user_v1',
  'oneb_xp_pending_levelups_v1',
  'oneb_xp_pending_reveals_v1',
  'oneb_progression_v1',
  'oneb_coin_cloud_synced_v1',
  'oneb_coin_pending_v1',
  'oneb_coin_catchup_v1',
  'oneb_bank_server_cache_v1',
  'oneb_shop_entitlements_v1',
  'oneb:perk-inventory:v1',
  '1brun_account_prompt_seen_v1',
  '1brun_onboarding_seen_v2',
  'tradeup_muted',
  'tradeup_sfx_volume_v1',
  'tradeup_music_muted_v1',
  'tradeup_music_volume_v1',
  'tradeup_haptics_v1',
  'tradeup_best_chain',
  'tradeup_best_season_record_v1',
  'tradeup_best_roster_value_v1',
  'tradeup_credits',
  'tradeup_starting_tier',
  'tradeup_starting_tiers_owned',
  'tradeup_dev_credits_50k_v1',
  'tradeup_negotiation_tutorial_seen',
  'tradeup_best_world_rank_v1',
  'tradeup_best_four_player_sum_v1',
  'tradeup_trophy_profile_v1',
  'tradeup_franchise',
  'tradeup_championship_rings_v1',
  'tradeup_lineup_session_v11',
  'tradeup_lineup_session_v10',
  'tradeup_lineup_session_v9',
  'tradeup_lineup_session_v8',
  'tradeup_lineup_session_v7',
  'tradeup_lineup_session_v6',
  'tradeup_lineup_session_v5',
  'tradeup_lineup_session_v4',
  'tradeup_lineup_session_v3',
  'tradeup_lineup_session_v2',
  'tradeup_lineup_session_v1',
  'tradeup_full_motion',
  'nba-higher-lower-best-streak',
  'nba-higher-lower-x-username',
  'shot-clock-best-tier',
] as const;

/** Clears on-device game data for this installation (not other users on shared devices). */
export function clearLocalUserData(): void {
  if (typeof window === 'undefined') return;

  for (const key of APP_LOCAL_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore quota / privacy errors */
    }
  }

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (key.startsWith('sb-') && key.includes('auth')) {
        keysToRemove.push(key);
      }
      if (key.startsWith('nba-higher-lower-mode-best-')) {
        keysToRemove.push(key);
      }
      if (key.startsWith('oneb:perk-inventory:v1')) {
        keysToRemove.push(key);
      }
      if (key.startsWith('oneb:daily_engagement:v1')) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }

  try {
    window.dispatchEvent(new Event('oneb:userdata-cleared'));
  } catch {
    /* ignore */
  }
}

export const USER_DATA_CLEARED_EVENT = 'oneb:userdata-cleared';
