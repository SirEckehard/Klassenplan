// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClassDuties } from '@/types';

const { memory } = vi.hoisted(() => ({ memory: new Map<string, unknown>() }));
vi.mock('idb-keyval', async () =>
  (await import('@/__tests__/utils/memoryIdbKeyval')).createMemoryIdbKeyval(
    memory,
  ),
);

import { get } from 'idb-keyval';
import {
  emptyClassDuties,
  getAllDuties,
  loadClassDuties,
  restoreDuties,
  saveClassDuties,
  sweepOrphanDuties,
} from '../dutyStore';
import { readDataChangedAt } from '@/utils/data/backupReminder';

const duties = (current: Record<string, string[]>): ClassDuties => ({
  duties: [{ id: 'board', name: 'Tafeldienst', count: 2 }],
  current: { at: '2026-10-11T08:00:00.000Z', assignments: current },
  rounds: [
    { at: '2026-10-04T08:00:00.000Z', assignments: { board: ['c', 'd'] } },
  ],
});

beforeEach(() => {
  memory.clear();
  vi.stubGlobal('indexedDB', {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dutyStore', () => {
  it('gives a class without duties an empty list', async () => {
    expect(await loadClassDuties('class-1')).toEqual({
      duties: [],
      current: null,
      rounds: [],
    });
    expect(await getAllDuties()).toBeUndefined();
  });

  it('keeps each class apart', async () => {
    expect(await saveClassDuties('class-1', duties({ board: ['a'] }))).toBe(
      true,
    );
    await saveClassDuties('class-2', duties({ board: ['x'] }));

    expect((await loadClassDuties('class-1'))?.current?.assignments).toEqual({
      board: ['a'],
    });
    expect(Object.keys((await getAllDuties()) ?? {})).toEqual([
      'class-1',
      'class-2',
    ]);
  });

  // Duties lie beside the classes: their stamp tells the automatic backup
  // that something changed (decision 0050).
  it('notes a change for the automatic backup', async () => {
    window.localStorage.removeItem('spg.dataChangedAt');
    await saveClassDuties('class-1', duties({ board: ['a'] }));
    expect(readDataChangedAt()).not.toBeNull();
  });

  it('sweeps deleted classes and students that left', async () => {
    await saveClassDuties('class-1', duties({ board: ['a', 'gone'] }));
    await saveClassDuties('deleted', duties({ board: ['x'] }));

    await sweepOrphanDuties(new Map([['class-1', new Set(['a', 'c'])]]));

    const stored = await getAllDuties();
    expect(Object.keys(stored ?? {})).toEqual(['class-1']);
    expect(stored?.['class-1']?.current?.assignments).toEqual({ board: ['a'] });
    expect(stored?.['class-1']?.rounds[0]?.assignments).toEqual({
      board: ['c'],
    });
  });

  it('replaces everything on a full restore and only adds on a merge', async () => {
    await saveClassDuties('class-1', duties({ board: ['a'] }));

    await restoreDuties(
      { 'class-1': duties({ board: ['b'] }), 'class-2': duties({}) },
      { merge: true },
    );
    expect((await loadClassDuties('class-1'))?.current?.assignments).toEqual({
      board: ['a'],
    });
    expect(Object.keys((await getAllDuties()) ?? {})).toHaveLength(2);

    await restoreDuties(undefined);
    expect(await getAllDuties()).toBeUndefined();
  });
});

describe('dutyStore with a record that cannot be read', () => {
  it('reports the save as failed and keeps the other classes', async () => {
    await saveClassDuties('class-1', duties({ board: ['a'] }));
    vi.mocked(get).mockRejectedValueOnce(new Error('read failed'));

    expect(await saveClassDuties('class-2', duties({ board: ['x'] }))).toBe(
      false,
    );

    expect((await loadClassDuties('class-1'))?.current?.assignments).toEqual({
      board: ['a'],
    });
    expect(await loadClassDuties('class-2')).toEqual(emptyClassDuties());
  });

  it('loads nothing rather than an empty list', async () => {
    await saveClassDuties('class-1', duties({ board: ['a'] }));
    vi.mocked(get).mockRejectedValueOnce(new Error('read failed'));

    // An empty list would invite a change that replaces the stored rounds.
    expect(await loadClassDuties('class-1')).toBeNull();
    expect((await loadClassDuties('class-1'))?.current?.assignments).toEqual({
      board: ['a'],
    });
  });

  it('replaces it on a full restore without reading it first', async () => {
    await saveClassDuties('class-1', duties({ board: ['a'] }));
    vi.mocked(get).mockClear();

    await restoreDuties({ 'class-9': duties({ board: ['z'] }) });

    expect(get).not.toHaveBeenCalled();
    expect(Object.keys((await getAllDuties()) ?? {})).toEqual(['class-9']);
  });
});
