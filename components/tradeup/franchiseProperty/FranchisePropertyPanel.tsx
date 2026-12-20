'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import type { BuildPlan, PropertyScene } from '@/lib/tradeup/franchiseProperty';
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { PropertySceneView } from './PropertySceneView';

export interface FranchisePropertyPanelProps {
  scene: PropertyScene;
  build: BuildPlan | null;
  incomeLabel: string | null;
  reduced: boolean;
  onBuildDone: (id: string) => void;
  selectedCategory: TycoonCategoryCode | null;
  onSelectCategory: (category: TycoonCategoryCode) => void;
  revealRequest: { category: TycoonCategoryCode; n: number } | null;
}

/** Owner-dashboard property: edge-to-edge, progression camera sized to the space the layout leaves. */
export function FranchisePropertyPanel({
  scene,
  build,
  incomeLabel,
  reduced,
  onBuildDone,
  selectedCategory,
  onSelectCategory,
  revealRequest,
}: FranchisePropertyPanelProps) {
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

  return (
    <section
      ref={host}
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
          focusMode="progressive"
          labels={false}
          reducedMotion={reduced}
          build={build}
          buildIncomeLabel={incomeLabel}
          onBuildDone={onBuildDone}
          selectedCategory={selectedCategory}
          onSelectCategory={onSelectCategory}
          revealRequest={revealRequest}
        />
      ) : null}
    </section>
  );
}
