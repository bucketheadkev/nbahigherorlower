'use client';

/**
 * Staging/dev-only harness for permanent Classic trivia UI e2e.
 * Enabled only when NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA=1 (set by scripts/dev-staging.mjs).
 * Query: ?auditTriviaSession=<classic_run_sessions.id>
 * Does not invent Bank credits — ClassicTriviaSheet still requires trivia_issue / trivia_answer.
 */

import { useEffect, useState } from 'react';
import { ClassicTriviaSheet } from '../trivia/ClassicTriviaSheet';

const ENABLED = process.env.NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA === '1';

export function AuditClassicTriviaHarness() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!ENABLED || process.env.NODE_ENV === 'production') return;
    const id = new URLSearchParams(window.location.search).get('auditTriviaSession');
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    setSessionId(id);
    setOpen(true);
  }, []);

  if (!ENABLED || !sessionId || !open) return null;

  return (
    <ClassicTriviaSheet
      open={open}
      runRef={sessionId}
      onDone={() => {
        setOpen(false);
        const url = new URL(window.location.href);
        url.searchParams.delete('auditTriviaSession');
        window.history.replaceState({}, '', url.toString());
      }}
    />
  );
}
