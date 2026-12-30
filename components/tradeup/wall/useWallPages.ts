'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { fetchWallJerseys, type WallMember, type WallSort } from '@/lib/account/wallJerseys';

export const WALL_PAGE = 60;

interface Wall {
  /** The sort and search these pages belong to. */
  key: string;
  pages: Map<number, WallMember[]>;
  total: number;
}

export const wallKey = (sort: WallSort, query: string) => `${sort}|${query}`;

/**
 * The wall a page at a time. Only pages near what is on screen are asked for, and the last wall
 * stays up while a new sort or search loads, so the grid never flashes empty.
 */
export function useWallPages(active: boolean, sort: WallSort, query: string) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const key = wallKey(sort, query);
  const want = useRef(key);
  want.current = key;
  const wall = useRef<Wall | null>(null);
  const members = useRef<number | null>(null);
  const failed = useRef(false);
  const inflight = useRef(new Set<string>());
  /** Bumped when everything held is out of date, so late answers for it are dropped. */
  const age = useRef(0);

  const load = useCallback(
    async (page: number, fresh = false) => {
      const at = `${key}|${page}`;
      if (!fresh && (inflight.current.has(at) || (wall.current?.key === key && wall.current.pages.has(page)))) return;
      inflight.current.add(at);
      const born = age.current;
      const got = await fetchWallJerseys(page * WALL_PAGE, WALL_PAGE, sort, query);
      inflight.current.delete(at);
      if (want.current !== key || age.current !== born) return;
      if (!got) {
        failed.current = true;
        redraw();
        window.setTimeout(() => {
          if (want.current === key && age.current === born) void load(page);
        }, 4000);
        return;
      }
      failed.current = false;
      const now = wall.current;
      if (!now || now.key !== key) wall.current = { key, pages: new Map([[page, got.entries]]), total: got.total };
      else if (now.total !== got.total) {
        // Someone joined or left: every other page has shifted.
        wall.current = { key, pages: new Map([[page, got.entries]]), total: got.total };
      } else now.pages.set(page, got.entries);
      if (!query || members.current == null) members.current = got.members;
      redraw();
    },
    [key, query, sort],
  );

  useEffect(() => {
    if (active) void load(0, true);
  }, [active, load]);

  /** Forget everything and read the wall again, for when the player has just joined it. */
  const reload = useCallback(() => {
    age.current += 1;
    inflight.current.clear();
    if (wall.current) wall.current = { ...wall.current, key: '' };
    void load(0, true);
  }, [load]);

  /** Make sure rows [first, last] are loaded or on their way. */
  const need = useCallback(
    (first: number, last: number) => {
      const w = wall.current;
      if (!w || w.key !== key) return;
      const end = Math.min(last, w.total - 1);
      for (let p = Math.floor(first / WALL_PAGE); p * WALL_PAGE <= end; p += 1) void load(p);
    },
    [key, load],
  );

  const shown = wall.current;
  const at = (i: number): WallMember | undefined => shown?.pages.get(Math.floor(i / WALL_PAGE))?.[i % WALL_PAGE];
  return {
    at,
    need,
    reload,
    shownKey: shown?.key ?? null,
    total: shown?.total ?? null,
    members: members.current,
    /** Nothing to show and the last try failed. */
    failed: failed.current && shown?.key !== key,
  };
}
