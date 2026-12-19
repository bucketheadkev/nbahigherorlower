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
  buildPropertyScene,
  concessions2to3,
  continuitySummary,
  fitFocus,
  fitScene,
  fullPropertyFocus,
  parking3to4,
  propReadability,
  registrySignature,
  sceneInputFromSnapshot,
  startingViewFocus,
  type ConstructionEvent,
  type PropertyScene,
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
  const [phoneIdx, setPhoneIdx] = useState(0);
  const [labels, setLabels] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [accountNote, setAccountNote] = useState<string | null>(null);
  const seq = useRef(0);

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

  const phone = PHONES[phoneIdx]!;
  const startFocus = useMemo(() => startingViewFocus(scene, active), [scene, active]);
  const startFit = useMemo(() => fitFocus(phone.width, phone.propertyH, startFocus), [phone, startFocus]);
  const fullPropertyFit = useMemo(() => fitScene(phone.width, phone.propertyH, fullPropertyFocus()), [phone]);

  const cutaway = useMemo(() => a01CourtCutaway(), []);
  const p34 = useMemo(() => parking3to4(), []);
  const c23 = useMemo(() => concessions2to3(), []);
  const pennant = useMemo(() => propReadability('section-pennant', phone.width, phone.propertyH), [phone]);
  const car = useMemo(() => propReadability('parked-car', phone.width, phone.propertyH), [phone]);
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
          {PHONES.map((p, i) => (
            <button
              key={p.name}
              type="button"
              style={{ ...btn, background: i === phoneIdx ? '#0b1f3a' : '#fff', color: i === phoneIdx ? '#fff' : '#0b1f3a' }}
              onClick={() => setPhoneIdx(i)}
            >
              {p.name}
            </button>
          ))}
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
          <button type="button" style={btn} onClick={() => setLabels((v) => !v)}>
            Labels {labels ? 'on' : 'off'}
          </button>
          <button type="button" style={btn} onClick={() => setReduced((v) => !v)}>
            Reduced motion {reduced ? 'on' : 'off'}
          </button>
          <button type="button" style={btn} onClick={() => void loadAccount()}>
            Load my account (read-only)
          </button>
        </div>
        {accountNote ? <p style={{ margin: '0 0 8px', color: '#475569' }}>{accountNote}</p> : null}

        <div data-shot="pair" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Full property (fixed)</div>
            <div
              data-shot="full"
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
                debug
                labels={labels}
                focusMode="full"
                activeEvent={null}
                reducedMotion={reduced}
              />
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              scale {fullPropertyFit.scale.toFixed(3)} · never crops max footprints
            </div>
          </div>
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Starting view (auto-framed)</div>
            <div
              data-shot="starting"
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
                debug
                labels={labels}
                focusMode="starting"
                activeEvent={active}
                onEventDone={playNext}
                reducedMotion={reduced}
              />
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              scale {startFit.scale.toFixed(3)} · focus {Math.round(startFocus.w)}×{Math.round(startFocus.h)} · eases only on expand
            </div>
          </div>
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
          <p style={{ margin: 0 }}>
            <b>3 · Phone readability ({phone.name} property strip).</b> Pennant master {pennant.master.w}×{pennant.master.h} →
            full {pennant.fullPropertyCss.w.toFixed(1)}×{pennant.fullPropertyCss.h.toFixed(1)} css px (
            {pennant.verdict}); starting {pennant.startingViewCss.w.toFixed(1)}×{pennant.startingViewCss.h.toFixed(1)}. Car
            master {car.master.w}×{car.master.h} → full {car.fullPropertyCss.w.toFixed(1)}×{car.fullPropertyCss.h.toFixed(1)} (
            {car.verdict}); starting {car.startingViewCss.w.toFixed(1)}×{car.startingViewCss.h.toFixed(1)}. Proposal: {car.proposal}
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
