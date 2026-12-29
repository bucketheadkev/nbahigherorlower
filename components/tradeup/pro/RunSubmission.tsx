'use client';

import { useCallback, useEffect, useState } from 'react';
import { checkRun, ineligibleText, type BtpRunCheck } from '@/lib/pro/api';
import { requestOpenBeatThePro, requestOpenSubmitRun } from '@/lib/pro/open';
import { usePro } from '@/lib/pro/store';
import { playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';

/** Under an opened run in My Runs: submit it, see that it's in the draw, or learn why it can't go. */
export function RunSubmission({ runId, accountId }: { runId: string; accountId: string | null }) {
  const { state } = usePro(accountId);
  const [check, setCheck] = useState<BtpRunCheck | null>(null);
  const [failed, setFailed] = useState(false);
  const member = state?.active === true;
  const submissions = state?.submissions;

  const load = useCallback(async () => {
    const res = await checkRun(runId);
    if (res.ok) setCheck(res.data);
    setFailed(!res.ok);
  }, [runId]);
  // Again whenever membership or a submission changes elsewhere.
  useEffect(() => {
    if (accountId) void load();
  }, [accountId, load, member, submissions]);

  // Guest runs live on this device only, so the server can't replay them.
  if (!accountId || failed) return null;
  if (!check) return <div className="runsub" aria-busy />;

  if (check.active?.session_id === runId) {
    return (
      <div className="runsub">
        <p className="is-live" role="status">
          {check.active.status === 'featured' ? 'This lineup is featured in Cash Cups right now.' : 'This lineup is in the daily draw.'}
        </p>
        <button
          type="button"
          className="runsub__quiet"
          onClick={() => {
            hapticLight();
            requestOpenBeatThePro();
          }}
        >
          Open Cash Cups
        </button>
      </div>
    );
  }
  if (!check.eligible) {
    return (
      <div className="runsub">
        <p>{ineligibleText(check.reason)}</p>
      </div>
    );
  }
  return (
    <div className="runsub">
      <button
        type="button"
        className="pm-btn pm-btn--blue"
        onClick={() => {
          hapticTap();
          playUiConfirmSound();
          requestOpenSubmitRun(runId);
        }}
      >
        Submit Your Run
      </button>
      <p>
        A chance to earn <b>$100,000,000</b>
      </p>
    </div>
  );
}
