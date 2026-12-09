'use client';

/**
 * Opt-in Capacitor / iPhone audio diagnostic panel.
 * Mounted only when NEXT_PUBLIC_AUDIO_DIAG=1 (see npm run build:ios:audio-diag).
 * Does not change saved mute/volume, wheel audio, or automatic playback.
 */

import { useCallback, useEffect, useState } from 'react';
import { AUDIO_DIAG_BUILD_ID, AUDIO_DIAG_ENABLED } from '@/lib/tradeup/audioDiagEnabled';
import {
  audioDiagPlayGraph,
  audioDiagPlayNormal,
  getAudioDiagSnapshot,
  type AudioDiagReport,
} from '@/lib/tradeup/gameAudio';

type CueId = 'nav_tick' | 'confirm';

function fmtMs(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${Math.round(n)} ms`;
}

function fmtGain(linear: number, db: number): string {
  return `${linear.toFixed(4)} (${db.toFixed(2)} dB)`;
}

function ReportView({ report }: { report: AudioDiagReport }) {
  return (
    <div className="ad__report">
      <div>
        <b>{report.cue}</b> · {report.path}
      </div>
      <div>URL: {report.url}</div>
      <div>
        fetch: {report.fetchOk == null ? '—' : report.fetchOk ? 'ok' : 'FAIL'}
        {report.fetchStatus != null ? ` HTTP ${report.fetchStatus}` : ''}
        {report.fetchBytes != null ? ` · ${report.fetchBytes} bytes` : ''}
        {report.loadMethod ? ` · via ${report.loadMethod}` : ''}
        {report.signature ? ` · ${report.signature}` : ''}
      </div>
      <div>
        decode: {report.decodeOk == null ? '—' : report.decodeOk ? 'ok' : 'FAIL'}
        {report.decodeError ? ` · ${report.decodeError}` : ''}
      </div>
      <div>
        attempted: {report.attempted ? 'yes' : 'no'} · started: {report.started ? 'yes' : 'no'} ·
        skipped: {report.skipped ? 'yes' : 'no'}
      </div>
      <div>skip reason: {report.skipReason ?? '—'}</div>
      <div>
        load {fmtMs(report.loadMs)} · resume {fmtMs(report.resumeMs)} · late {fmtMs(report.lateMs)} /
        maxLate {report.maxLateMs} ms
      </div>
      <div>
        late-drop would apply: {report.lateDropWouldApply ? 'YES' : 'no'} · bypassed:{' '}
        {report.lateDropBypassed ? 'YES' : 'no'}
      </div>
      <div>
        ctx {report.contextStateBefore} → {report.contextStateAfter} · buffer cached before:{' '}
        {report.bufferCachedBefore ? 'yes' : 'no'}
      </div>
      <div>
        gain: {fmtGain(report.cueGainLinear, report.cueGainDb)} · mute {report.sfxMuted ? 'on' : 'off'} ·
        vol {Math.round(report.sfxVolume * 100)}%
      </div>
      <div className="ad__note">{report.note}</div>
      {report.events.length ? (
        <pre className="ad__events">{JSON.stringify(report.events, null, 0)}</pre>
      ) : null}
    </div>
  );
}

export function AudioDiagPanel() {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cue, setCue] = useState<CueId>('nav_tick');
  const [snap, setSnap] = useState(() => getAudioDiagSnapshot());
  const [last, setLast] = useState<AudioDiagReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setSnap(getAudioDiagSnapshot());
  }, []);

  useEffect(() => {
    if (!AUDIO_DIAG_ENABLED) return;
    refresh();
    const id = window.setInterval(refresh, 1000);
    return () => window.clearInterval(id);
  }, [refresh]);

  if (!AUDIO_DIAG_ENABLED) return null;

  const run = async (fn: () => Promise<AudioDiagReport>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const report = await fn();
      setLast(report);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  if (!open) {
    return (
      <button type="button" className="ad ad--fab" onClick={() => setOpen(true)}>
        Audio diag
      </button>
    );
  }

  return (
    <div className="ad" role="dialog" aria-label="Audio diagnostic">
      <style>{CSS}</style>
      <header className="ad__head">
        <div>
          <strong>AUDIO DIAG</strong> <span className="ad__pill">opt-in only</span>
        </div>
        <button type="button" className="ad__x" onClick={() => setOpen(false)} aria-label="Minimize">
          _
        </button>
      </header>

      <section className="ad__meta">
        <div>
          Build: <code>{AUDIO_DIAG_BUILD_ID}</code>
        </div>
        <div>
          Mute: {snap.sfxMuted ? 'ON' : 'off'} · Volume: {Math.round(snap.sfxVolume * 100)}% (read-only)
        </div>
        <div>Effective master: {snap.masterScale.toFixed(3)}</div>
        <div>
          nav_tick gain: {fmtGain(snap.cueGain.nav_tick.linear, snap.cueGain.nav_tick.db)}
        </div>
        <div>
          confirm gain: {fmtGain(snap.cueGain.confirm.linear, snap.cueGain.confirm.db)}
        </div>
        <div>
          AudioContext: <code>{snap.contextState}</code> · native: {snap.nativeShell ? 'yes' : 'no'}
        </div>
        <div>
          Missing cues: {snap.missingCues.length ? snap.missingCues.join(', ') : 'none'}
        </div>
      </section>

      <section className="ad__cue">
        <span>Selected cue</span>
        <div className="ad__row">
          <button
            type="button"
            className={cue === 'nav_tick' ? 'is-on' : ''}
            disabled={busy}
            onClick={() => setCue('nav_tick')}
          >
            nav_tick
          </button>
          <button
            type="button"
            className={cue === 'confirm' ? 'is-on' : ''}
            disabled={busy}
            onClick={() => setCue('confirm')}
          >
            confirm
          </button>
        </div>
      </section>

      <section className="ad__actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => audioDiagPlayNormal(cue))}
        >
          1. Normal path — play {cue}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => audioDiagPlayNormal(cue, { preloadFirst: true }))}
        >
          2. Preload then normal path
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => audioDiagPlayGraph(cue, 'direct'))}
        >
          3a. Same gain → destination (direct)
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => audioDiagPlayGraph(cue, 'bus'))}
        >
          3b. Same gain → sfxBus / compressor
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => audioDiagPlayNormal(cue, { bypassLate: true }))}
        >
          4. Normal path — bypass late-drop (this tap only)
        </button>
      </section>

      {busy ? <div className="ad__busy">Running…</div> : null}
      {error ? <div className="ad__err">{error}</div> : null}
      {last ? <ReportView report={last} /> : <div className="ad__hint">No automatic playback. Tap a test.</div>}
    </div>
  );
}

const CSS = `
.ad{position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483000;max-height:72dvh;overflow:auto;
  background:rgba(2,10,28,.94);color:#e8eefb;border:1px solid #3d64a8;border-radius:12px;
  padding:10px 12px 14px;font:12px/1.35 ui-monospace,Menlo,Consolas,monospace;
  -webkit-overflow-scrolling:touch;box-shadow:0 8px 32px rgba(0,0,0,.45)}
.ad--fab{position:fixed;right:10px;bottom:88px;z-index:2147483000;background:#0e1d3a;color:#ffb47f;
  border:1px solid #ff8a3d;border-radius:999px;padding:8px 12px;font:12px/1 Avenir Next,Avenir,sans-serif}
.ad__head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;
  font:700 13px/1 Avenir Next,Avenir,sans-serif;letter-spacing:.04em}
.ad__pill{margin-left:8px;font-size:10px;color:#ff8a3d;letter-spacing:.08em;text-transform:uppercase}
.ad__x{background:transparent;border:0;color:#9eb0d0;font-size:16px;padding:4px 8px}
.ad__meta,.ad__report{margin:0 0 10px;color:#c5d2ea}
.ad__meta div,.ad__report div{margin:2px 0;word-break:break-word}
.ad__cue{margin:0 0 8px}
.ad__row,.ad__actions{display:flex;flex-direction:column;gap:6px;margin-top:6px}
.ad button{background:#0e1d3a;color:#e8eefb;border:1px solid #2a4575;border-radius:8px;
  padding:10px 10px;text-align:left;font:12px/1.3 Avenir Next,Avenir,sans-serif}
.ad button.is-on{border-color:#ff8a3d;color:#ffb47f}
.ad button:disabled{opacity:.45}
.ad__busy{color:#ffb47f;margin:6px 0}
.ad__err{color:#ff8d8d;margin:6px 0}
.ad__hint{color:#7f93b8;margin-top:8px}
.ad__note{color:#9eb0d0;margin-top:4px}
.ad__events{margin:6px 0 0;white-space:pre-wrap;color:#7f93b8;font-size:10px;max-height:9em;overflow:auto}
`;
