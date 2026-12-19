'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTycoonState } from '@/lib/account/tycoonCloud';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { TYCOON_CATEGORIES, TYCOON_CATEGORY_MAX_LEVEL, type TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import {
  ARENA_ARCHITECTURES,
  ConstructionDirector,
  FRANCHISE_QA_VIEWPORTS,
  buildPropertyScene,
  planFranchiseLayout,
  sceneInputFromSnapshot,
  type ConstructionEvent,
  type PropertyScene,
} from '@/lib/tradeup/franchiseProperty';
import { PropertySceneView } from '@/components/tradeup/franchiseProperty/PropertySceneView';

type Levels = Record<TycoonCategoryCode, number>;

const CODES = TYCOON_CATEGORIES.map((c) => c.code);

function zeroLevels(): Levels {
  return Object.fromEntries(CODES.map((c) => [c, 0])) as Levels;
}

/** Spread `total` upgrades round-robin, mirroring a balanced player. */
function spreadLevels(total: number): Levels {
  const out = zeroLevels();
  for (let i = 0; i < Math.min(total, CODES.length * TYCOON_CATEGORY_MAX_LEVEL); i++) {
    out[CODES[i % CODES.length]!] += 1;
  }
  return out;
}

function playerA(): Levels {
  return { ...zeroLevels(), arena_capacity: 10, luxury_suites: 8, sponsorships: 6, broadcasting: 6 };
}

function playerB(): Levels {
  return { ...zeroLevels(), parking: 10, merchandise: 8, concessions: 6, ticket_sales: 6 };
}

const PRESETS: { id: string; label: string; levels: () => Levels }[] = [
  { id: 'empty', label: 'Empty · L1', levels: zeroLevels },
  {
    id: 'prod',
    label: 'Prod-like',
    levels: () => ({ ...zeroLevels(), arena_capacity: 2, ticket_sales: 1, concessions: 1 }),
  },
  { id: 'a', label: 'Player A · 30', levels: playerA },
  { id: 'b', label: 'Player B · 30', levels: playerB },
  { id: 'max', label: 'Max · L50', levels: () => spreadLevels(100) },
];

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
  const [log, setLog] = useState<string[]>([]);
  const [viewportIdx, setViewportIdx] = useState(2);
  const [labels, setLabels] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [accountNote, setAccountNote] = useState<string | null>(null);
  const seq = useRef(0);
  const activeRef = useRef<ConstructionEvent | null>(null);
  activeRef.current = active;

  useEffect(() => {
    document.documentElement.classList.remove('oneb-booting');
    setReduced(getPrefersReducedMotion());
    director.current.setBaseline(build(zeroLevels()), 'lab');
  }, []);

  const pushLog = useCallback((line: string) => {
    setLog((l) => [line, ...l].slice(0, 14));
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

  const replayLast = useCallback(() => {
    if (seq.current === 0) return;
    confirm(levels, `req_${seq.current}`);
  }, [confirm, levels]);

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

  const vp = FRANCHISE_QA_VIEWPORTS[viewportIdx]!;
  const plan = useMemo(() => planFranchiseLayout(vp), [vp]);

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', display: 'flex', gap: 20, padding: 16, flexWrap: 'wrap', font: '13px/1.4 Avenir Next, Avenir, system-ui, sans-serif', color: '#0b1f3a' }}>
      <section style={{ flex: '1 1 760px', minWidth: 320 }}>
        <h1 style={{ margin: '0 0 4px', fontSize: 18 }}>Franchise Property · Phase One lab (dev only)</h1>
        <p style={{ margin: '0 0 10px', color: '#475569' }}>
          Franchise Level <b>{scene.franchise.level}</b>/50 · {scene.upgrades}/100 upgrades · {scene.architecture.name} (arch{' '}
          {scene.architecture.arch}) · interior {scene.interiorClass.toUpperCase()} · {scene.layers.length} layers · sig{' '}
          <code>{scene.signature}</code>
        </p>
        <PropertySceneView
          scene={scene}
          width={760}
          height={475}
          debug
          labels={labels}
          activeEvent={active}
          onEventDone={playNext}
        />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          {PRESETS.map((p) => (
            <button key={p.id} type="button" style={btn} onClick={() => adopt(p.levels(), p.label)}>
              {p.label}
            </button>
          ))}
          <button type="button" style={btn} onClick={() => setLabels((v) => !v)}>
            Labels {labels ? 'on' : 'off'}
          </button>
          <button type="button" style={btn} onClick={() => setReduced((v) => !v)}>
            Reduced motion {reduced ? 'on' : 'off'}
          </button>
          <button type="button" style={btn} onClick={replayLast}>
            Replay last request id
          </button>
          <button type="button" style={btn} onClick={() => void loadAccount()}>
            Load my account (read-only)
          </button>
        </div>
        {accountNote ? <p style={{ margin: '6px 0 0', color: '#475569' }}>{accountNote}</p> : null}
        <h2 style={{ fontSize: 14, margin: '14px 0 6px' }}>Architecture transitions (confirmed purchase into each milestone)</h2>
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
        <h2 style={{ fontSize: 14, margin: '14px 0 6px' }}>Confirmed purchases</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, maxWidth: 560 }}>
          {TYCOON_CATEGORIES.map((c) => {
            const f = scene.facilities.find((x) => x.category === c.code);
            return (
              <button key={c.code} type="button" style={{ ...btn, textAlign: 'left' }} onClick={() => buy(c.code)}>
                {c.title} · L{levels[c.code]} · stage {f?.stage ?? 0}
                {f?.detail ? ` +${f.detail}` : ''}
                {f?.stageName ? ` · ${f.stageName}` : ''}
              </button>
            );
          })}
        </div>
        <h2 style={{ fontSize: 14, margin: '14px 0 6px' }}>Event log</h2>
        <ol style={{ margin: 0, paddingLeft: 18, color: '#334155', fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>
          {log.map((l, i) => (
            <li key={`${i}-${l}`}>{l}</li>
          ))}
        </ol>
      </section>

      <section style={{ flex: '0 0 auto' }}>
        <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
          {FRANCHISE_QA_VIEWPORTS.map((v, i) => (
            <button
              key={v.name}
              type="button"
              style={{ ...btn, background: i === viewportIdx ? '#0b1f3a' : '#fff', color: i === viewportIdx ? '#fff' : '#0b1f3a' }}
              onClick={() => setViewportIdx(i)}
            >
              {v.width}×{v.height}
            </button>
          ))}
        </div>
        <div
          style={{
            position: 'relative',
            width: vp.width,
            height: vp.height,
            borderRadius: 28,
            overflow: 'hidden',
            background: '#081426',
            boxShadow: '0 0 0 6px #111827, 0 20px 40px rgba(0,0,0,0.3)',
          }}
        >
          {(
            [
              ['header', plan.header, 'Header · team + Franchise Level'],
              ['meta', plan.meta, 'Progress to next level'],
              ['earnings', plan.earnings, 'Hourly income · collect'],
              ['nav', plan.nav, 'Bottom nav'],
            ] as const
          ).map(([k, r, label]) => (
            <div
              key={k}
              style={{
                position: 'absolute',
                left: r.x,
                top: r.y,
                width: r.w,
                height: r.h,
                outline: '1px dashed rgba(255,255,255,0.35)',
                color: 'rgba(255,255,255,0.75)',
                fontSize: 10,
                padding: 3,
                boxSizing: 'border-box',
              }}
            >
              {label}
            </div>
          ))}
          <div style={{ position: 'absolute', left: plan.property.x, top: plan.property.y }}>
            <PropertySceneView scene={scene} width={plan.property.w} height={plan.property.h} debug labels={false} activeEvent={null} />
          </div>
          <div
            style={{
              position: 'absolute',
              left: plan.grid.x,
              top: plan.grid.y,
              width: plan.grid.w,
              display: 'grid',
              gridTemplateColumns: `repeat(2, ${plan.gridCellWidth}px)`,
              gridAutoRows: plan.gridRowHeight,
              columnGap: 8,
              rowGap: 6,
            }}
          >
            {TYCOON_CATEGORIES.map((c) => (
              <div
                key={c.code}
                style={{
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.08)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: '#fff',
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 8px',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {c.title} · L{levels[c.code]}
              </div>
            ))}
          </div>
        </div>
        <p style={{ margin: '8px 0 0', color: '#475569', maxWidth: vp.width }}>
          Property {Math.round(plan.property.w)}×{Math.round(plan.property.h)} · aspect {plan.propertyAspect.toFixed(2)} · row{' '}
          {Math.round(plan.gridRowHeight)}px · scale {plan.fit.scale.toFixed(3)} · {plan.fits ? 'fits, no scroll' : 'OVERFLOW'}
          {plan.fit.letterboxed ? ' · letterboxed' : ''}
        </p>
      </section>
    </div>
  );
}
