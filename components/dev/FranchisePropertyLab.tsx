'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTycoonState } from '@/lib/account/tycoonCloud';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { TYCOON_CATEGORIES, TYCOON_CATEGORY_MAX_LEVEL, type TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import {
  ARENA_ARCHITECTURES,
  ConstructionDirector,
  COURT_HOOPS,
  a01CourtCutaway,
  analyzeCompactStageReplay,
  buildPropertyScene,
  compactScaleGain,
  compactStageReplaySpec,
  concessions2to3,
  continuitySummary,
  parking3to4,
  propReadability,
  registrySignature,
  sceneInputFromSnapshot,
  validateCompactLayout,
  type ConstructionEvent,
  type PropertyScene,
  type WorldBox,
} from '@/lib/tradeup/franchiseProperty';
import { PropertySceneView } from '@/components/tradeup/franchiseProperty/PropertySceneView';

type Levels = Record<TycoonCategoryCode, number>;

const CODES = TYCOON_CATEGORIES.map((c) => c.code);

function zeroLevels(): Levels {
  return Object.fromEntries(CODES.map((c) => [c, 0])) as Levels;
}

function spreadLevels(total: number): Levels {
  const out = zeroLevels();
  for (let i = 0; i < Math.min(total, CODES.length * TYCOON_CATEGORY_MAX_LEVEL); i++) {
    out[CODES[i % CODES.length]!] += 1;
  }
  return out;
}

const SCALE_PRESETS: { id: string; label: string; levels: () => Levels }[] = [
  { id: 'empty', label: 'Empty', levels: zeroLevels },
  { id: 'parking', label: 'Parking only', levels: () => ({ ...zeroLevels(), parking: 1 }) },
  { id: 'concessions', label: 'Concessions only', levels: () => ({ ...zeroLevels(), concessions: 1 }) },
  {
    id: 'both',
    label: 'Parking + Concessions',
    levels: () => ({ ...zeroLevels(), parking: 1, concessions: 1 }),
  },
];

const PHONES = [
  { name: '375×667', width: 375, height: 667, propertyH: 161 },
  { name: '390×844', width: 390, height: 844, propertyH: 260 },
] as const;

function build(levels: Levels): PropertyScene {
  return buildPropertyScene({ owned: true, upgradeLevels: levels });
}

const btn: React.CSSProperties = {
  padding: '6px 10px',
  borderRadius: 8,
  border: '1px solid #cbd5e1',
  background: '#fff',
  font: '600 12px/1.2 Avenir Next, Avenir, system-ui, sans-serif',
  cursor: 'pointer',
};

export function FranchisePropertyLab() {
  const director = useRef(new ConstructionDirector());
  const [levels, setLevels] = useState<Levels>(zeroLevels);
  const [scene, setScene] = useState<PropertyScene>(() => build(zeroLevels()));
  const [active, setActive] = useState<ConstructionEvent | null>(null);
  const activeRef = useRef<ConstructionEvent | null>(null);
  activeRef.current = active;
  const [log, setLog] = useState<string[]>([]);
  const [labels, setLabels] = useState(false);
  const [diagnostics, setDiagnostics] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [accountNote, setAccountNote] = useState<string | null>(null);
  const [ghostBoxes, setGhostBoxes] = useState<WorldBox[] | null>(null);
  const [replayNote, setReplayNote] = useState<string | null>(null);
  const [replayBusy, setReplayBusy] = useState(false);
  const seq = useRef(0);
  const replayLock = useRef(false);

  useEffect(() => {
    document.documentElement.classList.remove('oneb-booting');
    setReduced(getPrefersReducedMotion());
    director.current.setBaseline(build(zeroLevels()), 'lab');
  }, []);

  const pushLog = useCallback((line: string) => {
    setLog((l) => [line, ...l].slice(0, 16));
  }, []);

  const adopt = useCallback(
    (next: Levels, why: string, userId = 'lab') => {
      const s = build(next);
      director.current.setBaseline(s, userId);
      director.current.interrupt();
      activeRef.current = null;
      setActive(null);
      setLevels(next);
      setScene(s);
      pushLog(`baseline · ${why} · no animation`);
    },
    [pushLog],
  );

  const playNext = useCallback(() => {
    const next = director.current.take();
    activeRef.current = next;
    setActive(next);
  }, []);

  const confirm = useCallback(
    (next: Levels, requestId: string) => {
      const s = build(next);
      const events = director.current.confirmPurchase(requestId, s, {
        reducedMotion: reduced,
        soundEnabled: false,
        hapticsEnabled: false,
      });
      setLevels(next);
      setScene(s);
      pushLog(
        events.length
          ? `confirmed ${requestId} · ${events.map((e) => `${e.kind}${e.category ? `:${e.category}` : ''}`).join(', ')}`
          : `confirmed ${requestId} · no events (duplicate or regression)`,
      );
      if (!activeRef.current) playNext();
    },
    [playNext, pushLog, reduced],
  );

  const replayCompactStage = useCallback(
    async (category: 'parking' | 'concessions') => {
      if (replayLock.current) return;
      replayLock.current = true;
      setReplayBusy(true);
      const spec = compactStageReplaySpec(category);
      const report = analyzeCompactStageReplay(category);
      const fromLevels = { ...zeroLevels(), [category]: spec.fromLevel } as Levels;
      const toLevels = { ...zeroLevels(), [category]: spec.toLevel } as Levels;
      adopt(fromLevels, `replay ${category} stage ${spec.fromStage}`);
      setGhostBoxes([spec.fromBox]);
      setReplayNote(
        `${category} stage ${spec.fromStage}→${spec.toStage} · L${spec.fromLevel}→L${spec.toLevel} · relocate across service lane · absorb ${spec.propsAbsorbed}× ${spec.prop}` +
          (report.ok ? ' · checks OK' : ` · issues: ${report.issues.join('; ')}`),
      );
      pushLog(
        `replay prepare ${category} s${spec.fromStage} @ compact ${JSON.stringify(spec.fromBox)} · props ${spec.propsAbsorbed}× ${spec.prop}`,
      );
      const holdMs = reduced ? 80 : 1200;
      await new Promise((r) => setTimeout(r, holdMs));
      seq.current += 1;
      confirm(toLevels, `replay_${category}_${seq.current}`);
      pushLog(
        `replay relocate ${category} → s${spec.toStage} @ compact ${JSON.stringify(spec.toBox)} · ghost kept · camera eases`,
      );
      pushLog(report.propAccounting);
      await new Promise((r) => setTimeout(r, reduced ? 200 : 2000));
      setGhostBoxes(null);
      setReplayBusy(false);
      replayLock.current = false;
      pushLog(`replay ${category} done · ghost cleared`);
    },
    [adopt, confirm, pushLog, reduced],
  );

  const buy = useCallback(
    (code: TycoonCategoryCode) => {
      if (levels[code] >= TYCOON_CATEGORY_MAX_LEVEL) return;
      seq.current += 1;
      confirm({ ...levels, [code]: levels[code] + 1 }, `req_${seq.current}`);
    },
    [confirm, levels],
  );

  const loadAccount = useCallback(async () => {
    setAccountNote('Loading…');
    const res = await fetchTycoonState();
    if ('code' in res) {
      setAccountNote(`${res.code}: ${res.message}`);
      return;
    }
    if (!('state' in res)) return;
    const input = sceneInputFromSnapshot(res.state);
    const s = buildPropertyScene(input);
    adopt({ ...s.levels }, 'signed-in account (read-only)', 'account');
    setAccountNote(
      input.owned
        ? `Owned · ${s.upgrades} upgrades · server arena ${input.serverArenaLevel ?? '—'}${s.warnings.length ? ` · ${s.warnings.join('; ')}` : ''}`
        : 'Not owned · showing undeveloped lot',
    );
  }, [adopt]);

  const cutaway = useMemo(() => a01CourtCutaway(), []);
  const p34 = useMemo(() => parking3to4(), []);
  const c23 = useMemo(() => concessions2to3(), []);
  const compactReport = useMemo(() => validateCompactLayout(), []);
  const parkReplayReport = useMemo(() => analyzeCompactStageReplay('parking'), []);
  const foodReplayReport = useMemo(() => analyzeCompactStageReplay('concessions'), []);
  const scaleByPhone = useMemo(
    () =>
      PHONES.map((p) => ({
        name: p.name,
        ...compactScaleGain(scene, p.width, p.propertyH),
      })),
    [scene],
  );
  const pennant = useMemo(() => propReadability('section-pennant', 390, 260), []);
  const car = useMemo(() => propReadability('parked-car', 390, 260), []);
  const readyCount = scene.layers.filter((l) => l.status === 'ready').length;

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#f1f5f9',
        display: 'flex',
        gap: 20,
        padding: 16,
        flexWrap: 'wrap',
        font: '13px/1.4 Avenir Next, Avenir, system-ui, sans-serif',
        color: '#0b1f3a',
      }}
    >
      <section style={{ flex: '1 1 820px', minWidth: 320 }}>
        <h1 style={{ margin: '0 0 4px', fontSize: 18 }}>Franchise Property · Scale-test lab (dev only)</h1>
        <p style={{ margin: '0 0 10px', color: '#475569' }}>
          Registry <code>{registrySignature()}</code> · Franchise Level <b>{scene.franchise.level}</b>/50 · {scene.upgrades}
          /100 · {scene.architecture.name} · {readyCount} ready / {scene.layers.length} layers · sig <code>{scene.signature}</code>
        </p>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {SCALE_PRESETS.map((p) => (
            <button key={p.id} type="button" style={btn} onClick={() => adopt(p.levels(), p.label)}>
              {p.label}
            </button>
          ))}
          <button
            type="button"
            style={btn}
            onClick={() => {
              adopt(zeroLevels(), 'pre-Community Center');
              seq.current += 1;
              confirm(spreadLevels(5), `req_${seq.current}`);
            }}
          >
            → Community Center (5 upgrades)
          </button>
          <button
            type="button"
            style={btn}
            onClick={() => {
              setDiagnostics((v) => {
                const next = !v;
                if (!next) setLabels(false);
                return next;
              });
            }}
          >
            Diagnostics {diagnostics ? 'on' : 'off'}
          </button>
          <button
            type="button"
            style={btn}
            disabled={!diagnostics}
            onClick={() => setLabels((v) => !v)}
          >
            Labels {labels ? 'on' : 'off'}
          </button>
          <button type="button" style={btn} onClick={() => setReduced((v) => !v)}>
            Reduced motion {reduced ? 'on' : 'off'}
          </button>
          <button
            type="button"
            style={{ ...btn, borderColor: '#22c55e' }}
            disabled={replayBusy}
            onClick={() => void replayCompactStage('parking')}
          >
            Replay Parking s1→s2 (compact)
          </button>
          <button
            type="button"
            style={{ ...btn, borderColor: '#22c55e' }}
            disabled={replayBusy}
            onClick={() => void replayCompactStage('concessions')}
          >
            Replay Concessions s1→s2 (compact)
          </button>
          <button type="button" style={btn} onClick={() => void loadAccount()}>
            Load my account (read-only)
          </button>
        </div>
        {accountNote ? <p style={{ margin: '0 0 8px', color: '#475569' }}>{accountNote}</p> : null}
        {replayNote ? (
          <p style={{ margin: '0 0 8px', color: '#166534', background: '#dcfce7', padding: '6px 10px', borderRadius: 8 }}>
            {replayNote}
            {ghostBoxes ? ' · red dashed = prior stage ghost' : ''}
          </p>
        ) : null}

        <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>
          Current vs compact · SVG mockups (temporary, not final) · registry unchanged
        </h2>
        <p style={{ margin: '0 0 10px', color: '#475569', fontSize: 12 }}>
          Compact gym + parking use simple SVG mockups (open front keeps the court visible; stage 2 keeps two absorbed
          cars). Diagnostics off by default. Scales:{' '}
          {scaleByPhone.map((s) => (
            <span key={s.name} style={{ marginRight: 10 }}>
              {s.name} prod {s.production.toFixed(3)} → compact {s.compact.toFixed(3)}
            </span>
          ))}
        </p>
        <div data-shot="layout-compare" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {PHONES.map((phone) => (
            <div key={phone.name}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{phone.name} property strip ({phone.width}×{phone.propertyH})</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600, marginBottom: 4, fontSize: 12 }}>Current layout</div>
                  <div
                    style={{
                      width: phone.width,
                      height: phone.propertyH,
                      borderRadius: 12,
                      overflow: 'hidden',
                      boxShadow: '0 0 0 1px #cbd5e1',
                      maxWidth: '100%',
                    }}
                  >
                    <PropertySceneView
                      scene={scene}
                      width={phone.width}
                      height={phone.propertyH}
                      debug={diagnostics}
                      labels={labels}
                      focusMode="starting"
                      layoutVariant="production"
                      activeEvent={null}
                      reducedMotion={reduced}
                      labMockups
                    />
                  </div>
                </div>
                <div>
                  <div style={{ fontWeight: 600, marginBottom: 4, fontSize: 12 }}>Compact option</div>
                  <div
                    style={{
                      width: phone.width,
                      height: phone.propertyH,
                      borderRadius: 12,
                      overflow: 'hidden',
                      boxShadow: '0 0 0 1px #22c55e',
                      maxWidth: '100%',
                    }}
                  >
                    <PropertySceneView
                      scene={scene}
                      width={phone.width}
                      height={phone.propertyH}
                      debug={diagnostics}
                      labels={labels}
                      focusMode="starting"
                      layoutVariant="compact"
                      activeEvent={active}
                      onEventDone={phone.name === '390×844' ? playNext : undefined}
                      reducedMotion={reduced}
                      ghostBoxes={ghostBoxes}
                      easeFocusMove
                      labMockups
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <h2 style={{ fontSize: 14, margin: '16px 0 6px' }}>Confirmed purchases</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, maxWidth: 560 }}>
          {TYCOON_CATEGORIES.map((c) => {
            const f = scene.facilities.find((x) => x.category === c.code);
            return (
              <button key={c.code} type="button" style={{ ...btn, textAlign: 'left' }} onClick={() => buy(c.code)}>
                {c.title} · L{levels[c.code]} · stage {f?.stage ?? 0}
                {f?.detail ? ` +${f.detail}` : ''}
              </button>
            );
          })}
        </div>

        <h2 style={{ fontSize: 14, margin: '16px 0 6px' }}>Issue checks (before more art)</h2>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, fontSize: 12 }}>
          <p style={{ margin: '0 0 8px' }}>
            <b>1 · Court cutaway.</b> {cutaway.rule} Permanent hoops planned as <code>{COURT_HOOPS.id}</code> (z {COURT_HOOPS.z}
            ), separate from capacity / broadcast — not in registry yet so signature stays <code>151j5mp</code>.
          </p>
          <p style={{ margin: '0 0 8px' }}>
            <b>2 · Detail continuity.</b> Parking L{p34.fromLevel}→L{p34.toLevel}: {p34.propsBefore}× {p34.prop} → absorb into
            stage {p34.toStage} (Expanded parking lot). Concessions L{c23.fromLevel}→L{c23.toLevel}: {c23.propsBefore}×{' '}
            {c23.prop} → absorb into stage {c23.toStage} (Food kiosk). Policy=absorb for all categories. Visual tests:{' '}
            <b>pending</b> (no finished stage art).
          </p>
          <details style={{ marginBottom: 8 }}>
            <summary>All category absorption contracts</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {continuitySummary().map((line) => (
                <li key={line}>
                  <code>{line}</code>
                </li>
              ))}
            </ul>
          </details>
          <p style={{ margin: '0 0 8px' }}>
            <b>3 · Phone readability (390×844 strip).</b> Pennant master {pennant.master.w}×{pennant.master.h} → full{' '}
            {pennant.fullPropertyCss.w.toFixed(1)}×{pennant.fullPropertyCss.h.toFixed(1)} css px ({pennant.verdict}). Car master{' '}
            {car.master.w}×{car.master.h} → full {car.fullPropertyCss.w.toFixed(1)}×{car.fullPropertyCss.h.toFixed(1)} (
            {car.verdict}). Proposal: {car.proposal}
          </p>
          <p style={{ margin: '0 0 8px' }}>
            <b>4 · Compact expansion.</b> Collision check {compactReport.ok ? 'OK' : 'FAIL'}.
            {compactReport.issues.length ? ` Issues: ${compactReport.issues.join('; ')}.` : ''}{' '}
            {compactReport.expansionNotes.slice(0, 4).join(' ')}
          </p>
          <p style={{ margin: 0 }}>
            <b>5 · Compact s1→s2 replay.</b> Parking: {parkReplayReport.ok ? 'OK' : 'issues'} —{' '}
            {parkReplayReport.propAccounting} Concessions: {foodReplayReport.ok ? 'OK' : 'issues'} —{' '}
            {foodReplayReport.propAccounting}
            {[...parkReplayReport.issues, ...foodReplayReport.issues].length
              ? ` Problems: ${[...parkReplayReport.issues, ...foodReplayReport.issues].join('; ')}`
              : ' No overlap/clip issues in focus checks; s1/s2 footprints do not overlap (relocation is readable).'}
          </p>
        </div>

        <h2 style={{ fontSize: 14, margin: '14px 0 6px' }}>Event log</h2>
        <ol style={{ margin: 0, paddingLeft: 18, color: '#334155', fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>
          {log.map((l, i) => (
            <li key={`${i}-${l}`}>{l}</li>
          ))}
        </ol>

        <h2 style={{ fontSize: 14, margin: '14px 0 6px' }}>Architecture transitions</h2>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {ARENA_ARCHITECTURES.slice(1).map((a) => (
            <button
              key={a.arch}
              type="button"
              style={btn}
              onClick={() => {
                adopt(spreadLevels(a.upgradesRequired - 1), `${a.upgradesRequired - 1} upgrades`);
                seq.current += 1;
                confirm(spreadLevels(a.upgradesRequired), `req_${seq.current}`);
              }}
            >
              → {a.arch} {a.name}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
