'use client';

import { useState } from 'react';
import { addTestReward, ordinal } from '@/lib/rivals/store';
import { hapticTap } from '@/lib/tradeup/haptics';

/**
 * Test databases only: rendered when the server says so, and the server refuses the real action on
 * production no matter who asks.
 */
export function RivalsTestTools({ accountId, onPreview, onShuffle }: { accountId: string; onPreview: (rank: number, bonus: boolean) => void; onShuffle: () => void }) {
  const [rank, setRank] = useState(1);
  const [bonus, setBonus] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const canBonus = rank <= 3;

  const real = async () => {
    hapticTap();
    setNote('Adding…');
    const ok = await addTestReward(accountId, rank, bonus && canBonus);
    setNote(ok ? 'Added. Open it here, or leave and come back.' : 'Couldn’t add it.');
  };

  return (
    <details className="rv-test">
      <summary>Testing controls</summary>
      <div className="rv-test__places" role="group" aria-label="Placement">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" aria-pressed={rank === n} data-test-rank={n} onClick={() => setRank(n)}>
            {ordinal(n)}
          </button>
        ))}
      </div>
      <label>
        <input type="checkbox" checked={bonus && canBonus} disabled={!canBonus} onChange={(e) => setBonus(e.target.checked)} />
        1,000 coin bonus{canBonus ? '' : ' (top 3 only)'}
      </label>
      <div className="rv-test__go">
        <button type="button" data-test="preview" onClick={() => onPreview(rank, bonus && canBonus)}>
          Preview animation
        </button>
        <button type="button" data-test="real" onClick={() => void real()}>
          Add real reward
        </button>
        <button type="button" data-test="shuffle" onClick={onShuffle}>
          Shuffle ranks
        </button>
      </div>
      <p role="status">{note ?? 'Preview changes nothing. A real reward pays this test account.'}</p>
    </details>
  );
}
