// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { memory } = vi.hoisted(() => ({ memory: new Map<string, unknown>() }));

vi.mock('idb-keyval', async () =>
  (await import('@/__tests__/utils/memoryIdbKeyval')).createMemoryIdbKeyval(
    memory,
  ),
);

import { get, set } from 'idb-keyval';
import '@/i18n';
import {
  resetSeatingRepository,
  unmountAndSettle,
} from '@/__tests__/utils/resetSeatingRepository';
import { createMockClassroomScene, createMockStudent } from '@/__tests__/utils';
import type { ClassCollectionState } from '@/types';
import { createClassRecord } from '@/utils/data/classCollection';
import { DB_KEYS } from '@/utils/data/storageKeys';
import { BackupExportError } from '@/utils/validation/backupLimits';
import { useSeatingState } from '../useSeatingState';
import { useSeatingPersistence } from '../useSeatingPersistence';
import { useSeatingRepository } from '../useSeatingRepository';

const COLLECTION_KEY = 'default::spg.classCollection';

const storedNames = (classId: string) =>
  (memory.get(COLLECTION_KEY) as ClassCollectionState | undefined)?.classes
    .find((entry) => entry.id === classId)
    ?.students.map((student) => student.name) ?? [];

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

/**
 * A backup carries the class that was open when it was made twice: in its
 * collection and, for older readers, as its top-level fields. Restoring it
 * puts those fields on screen for a moment. They were queued for the class
 * open at that moment and written into that class of the restored collection
 * once the import reloaded — in Safari, without `requestIdleCallback`, every
 * time — so a restore on the same device turned class A into a copy of B.
 *
 * jsdom has no `requestIdleCallback` either: the queue takes Safari's path.
 */
describe('restoring a backup while another class is open', () => {
  beforeEach(() => {
    memory.clear();
    vi.stubGlobal('indexedDB', {});
    memory.set(COLLECTION_KEY, {
      version: 2,
      activeClassId: 'B',
      classes: [
        createClassRecord({
          id: 'A',
          name: 'Klasse A',
          students: [
            createMockStudent({ id: 'a1', name: 'Anna' }),
            createMockStudent({ id: 'a2', name: 'Arne' }),
          ],
        }),
        createClassRecord({
          id: 'B',
          name: 'Klasse B',
          students: [
            createMockStudent({ id: 'b1', name: 'Bea' }),
            createMockStudent({ id: 'b2', name: 'Ben' }),
          ],
        }),
      ],
    } satisfies ClassCollectionState);
  });

  afterEach(async () => {
    await unmountAndSettle();
    vi.unstubAllGlobals();
  });

  it('leaves each class as the backup holds it', async () => {
    const { result } = renderHook(() => {
      const state = useSeatingState();
      return {
        state,
        persistence: useSeatingPersistence(state),
        repository: useSeatingRepository(),
      };
    });
    await waitFor(() =>
      expect(result.current.state.classState.activeClass.id).toBe('B'),
    );
    await settle();

    // The backup is made while B is open…
    let backup = '';
    await act(async () => {
      ({ json: backup } = await result.current.persistence.exportAllAsJson());
    });

    // …and restored while A is.
    await act(async () => {
      await result.current.repository.setActiveClass('A');
      await result.current.persistence.reloadCurrentClassData();
    });
    await waitFor(() =>
      expect(result.current.state.classState.activeClass.id).toBe('A'),
    );
    await settle();

    // A file that is no backup changes nothing.
    await act(async () => {
      await expect(
        result.current.persistence.importAllFromJson('{"version":2}', {
          merge: false,
        }),
      ).rejects.toThrow();
    });
    await settle();
    expect(storedNames('A')).toEqual(['Anna', 'Arne']);
    expect(
      result.current.state.studentState.students.map((student) => student.name),
    ).toEqual(['Anna', 'Arne']);

    await act(async () => {
      await result.current.persistence.importAllFromJson(backup, {
        merge: false,
      });
    });
    await settle();

    expect(storedNames('A')).toEqual(['Anna', 'Arne']);
    expect(storedNames('B')).toEqual(['Bea', 'Ben']);
    // The restored collection opens the class open when it was made.
    expect(result.current.state.classState.activeClass.id).toBe('B');
    expect(
      result.current.state.studentState.students.map((student) => student.name),
    ).toEqual(['Bea', 'Ben']);
  });
});

/**
 * A read or a write that fails may not pass for "nothing there" or "done"
 * (M18 and N54 of the review of 2027-01-02).
 */
describe('a backup while storage fails', () => {
  const TEMPLATES_KEY = `default::${DB_KEYS.classroomTemplates}`;
  const read = vi.mocked(get).getMockImplementation()!;
  const write = vi.mocked(set).getMockImplementation()!;

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', {});
    await resetSeatingRepository();
    memory.clear();
    memory.set(COLLECTION_KEY, {
      version: 2,
      activeClassId: 'A',
      classes: [
        createClassRecord({
          id: 'A',
          name: 'Klasse A',
          students: [createMockStudent({ id: 'a1', name: 'Anna' })],
        }),
      ],
    } satisfies ClassCollectionState);
  });

  afterEach(async () => {
    vi.mocked(get).mockImplementation(read);
    vi.mocked(set).mockImplementation(write);
    await unmountAndSettle();
    vi.unstubAllGlobals();
  });

  const mount = async () => {
    const { result } = renderHook(() => {
      const state = useSeatingState();
      return { state, persistence: useSeatingPersistence(state) };
    });
    await waitFor(() =>
      expect(result.current.state.classState.activeClass.id).toBe('A'),
    );
    await settle();
    return result;
  };

  const failReads = (failing: string) =>
    vi.mocked(get).mockImplementation(async (key, store) => {
      if (key === failing) throw new Error('read failed');
      return read(key, store);
    });

  it.each([DB_KEYS.classIndex, DB_KEYS.classroomTemplates])(
    'makes none without the classes and templates (%s)',
    async (key) => {
      const result = await mount();
      failReads(key);

      await act(async () => {
        await expect(
          result.current.persistence.exportAllAsJson(),
        ).rejects.toMatchObject({
          name: BackupExportError.name,
          reason: 'unreadable',
        });
      });
    },
  );

  it.each([
    [DB_KEYS.duties, 'duties'],
    [DB_KEYS.planUsage, 'planUsage'],
    [DB_KEYS.mixPresets, 'mixPresets'],
  ])('says what it lacks (%s)', async (key, part) => {
    const result = await mount();
    failReads(key);

    await act(async () => {
      const { contents } = await result.current.persistence.exportAllAsJson();
      expect(contents).toMatchObject({ classes: 1, missing: [part] });
    });
  });

  it.each([true, false])(
    'restores nothing when the templates cannot be stored (merge: %s)',
    async (merge) => {
      const result = await mount();
      await act(async () => {
        await result.current.persistence.saveTemplate(
          'Labor',
          createMockClassroomScene(),
        );
      });
      let backup = '';
      await act(async () => {
        ({ json: backup } = await result.current.persistence.exportAllAsJson());
      });
      const before = structuredClone(memory.get(TEMPLATES_KEY));
      memory.set(TEMPLATES_KEY, []);
      vi.mocked(set).mockImplementation(async (key, value, store) => {
        if (key === DB_KEYS.classroomTemplates) throw new Error('disk full');
        return write(key, value, store);
      });

      await act(async () => {
        await expect(
          result.current.persistence.importAllFromJson(backup, { merge }),
        ).rejects.toThrow();
      });
      expect(before).toHaveLength(1);
      expect(memory.get(TEMPLATES_KEY)).toEqual([]);
      expect(
        result.current.state.studentState.students.map(({ name }) => name),
      ).toEqual(['Anna']);
    },
  );
});
