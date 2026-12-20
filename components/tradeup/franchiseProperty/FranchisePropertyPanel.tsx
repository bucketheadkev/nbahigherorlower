'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import {
  PROPERTY_MASTER_HEIGHT,
  fullPropertyFocus,
  type BuildPlan,
  type PropertyScene,
} from '@/lib/tradeup/franchiseProperty';
import { PropertySceneView } from './PropertySceneView';

const FOCUS = fullPropertyFocus();

export interface FranchisePropertyPanelProps {
  scene: PropertyScene;
  build: BuildPlan | null;
  incomeLabel: string | null;
  reduced: boolean;
  onBuildDone: (id: string) => void;
}

/** Owner-dashboard property: fixed full-lot camera sized to whatever height the layout leaves. */
export function FranchisePropertyPanel({ scene, build, incomeLabel, reduced, onBuildDone }: FranchisePropertyPanelProps) {
  const host = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : w > 0 && h > 0 ? { w, h } : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** Taller than the artwork at this width would only add empty sky/grass bands. */
  const maxHeight = size ? Math.floor((PROPERTY_MASTER_HEIGHT * size.w) / FOCUS.w) : undefined;

  return (
    <section
      ref={host}
      style={maxHeight ? { maxHeight } : undefined}
      className={`frx-prop${build ? ` is-building is-${build.kind}` : ''}`}
      aria-label="Franchise property"
      data-franchise-property
      data-arch={scene.architecture.arch}
      data-scene={scene.signature}
      data-build={build?.kind ?? ''}
    >
      {size ? (
        <PropertySceneView
          scene={scene}
          width={size.w}
          height={size.h}
          focusMode="full"
          labels={false}
          reducedMotion={reduced}
          build={build}
          buildIncomeLabel={incomeLabel}
          onBuildDone={onBuildDone}
        />
      ) : null}
    </section>
  );
}
