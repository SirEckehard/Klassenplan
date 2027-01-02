// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Every access to storage fails once, one run after the other.
 *
 * Four findings in two reviews were one mistake in four places: an access
 * that failed was taken for "nothing there" or for "done" (N50, H6, M18,
 * N54). Rather than wait for the fifth, this walks the journeys that read and
 * write the most, counts what they ask of storage, and runs them again with
 * the first access failing, then the second, and so on. Whatever fails,
 * nothing stored before may be lost, and nothing may be called done that is
 * not.
 */
import { act, renderHook } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { memory } = vi.hoisted(() => ({ memory: new Map<string, unknown>() }));
vi.mock('idb-keyval', async () =>
  (await import('@/__tests__/utils/memoryIdbKeyval')).createMemoryIdbKeyval(
    memory,
  ),
);
// No pause before a write, so that a run takes milliseconds.
vi.mock('@/utils/performance/idleTasks', () => ({
  scheduleIdleTask: (task: () => void) => setTimeout(task, 0),
}));

import { del, get, set, update } from 'idb-keyval';
import '@/i18n';
import { createMockClassroomScene, createMockStudent } from '@/__tests__/utils';
import { resetSeatingRepository } from '@/__tests__/utils/resetSeatingRepository';
import { useSeatingPersistence } from '@/hooks/useSeatingPersistence';
import { useSeatingState } from '@/hooks/useSeatingState';
import { classRecordKey } from '@/repositories/classStorage';
import type { ClassRecord } from '@/types';
import {
  createClassCollection,
  createClassRecord,
} from '@/utils/data/classCollection';
import { dehydrateClassRecord } from '@/utils/data/storedSeating';
import { DB_KEYS } from '@/utils/data/storageKeys';

const at = (key: string) => `default::${key}`;

const accesses = { get, set, update, del } as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;
const originals = new Map(
  Object.entries(accesses).map(([name, mock]) => [
    name,
    mock.getMockImplementation() as (...args: unknown[]) => unknown,
  ]),
);

/** Lets the `failing`th access from now on fail; returns the count so far. */
function failAccess(names: readonly string[], failing: number): () => number {
  let count = 0;
  for (const [name, original] of originals) {
    accesses[name]!.mockImplementation(async (...args: unknown[]) => {
      if (names.includes(name) && ++count === failing) {
        throw new Error(`${name} of ${String(args[0])} failed`);
      }
      return original(...args);
    });
  }
  return () => count;
}

const classOf = (id: string, names: string[]) =>
  createClassRecord({
    id,
    name: `Klasse ${id}`,
    students: names.map((name) => createMockStudent({ id: name, name })),
  });

const DUTIES = { version: 1, byClass: { A: { duties: [], rounds: [] } } };
const PLAN_USAGE = {
  version: 1,
  byClass: { A: [] },
  backfilledClassIds: ['A'],
  resetAtByClass: {},
  manualClassIds: ['A'],
};
const TEMPLATES = [{ id: 1, name: 'Labor', scene: createMockClassroomScene() }];

function seed(): void {
  memory.clear();
  for (const record of [
    classOf('A', ['Anna', 'Arne']),
    classOf('B', ['Bea']),
  ]) {
    memory.set(at(classRecordKey(record.id)), {
      version: 4,
      record: dehydrateClassRecord(record),
    });
  }
  memory.set(at(DB_KEYS.classIndex), {
    version: 4,
    activeClassId: 'A',
    order: ['A', 'B'],
  });
  memory.set(at(DB_KEYS.duties), structuredClone(DUTIES));
  memory.set(at(DB_KEYS.planUsage), structuredClone(PLAN_USAGE));
  memory.set(at(DB_KEYS.classroomTemplates), structuredClone(TEMPLATES));
}

const storedStudents = (classId: string) =>
  (
    memory.get(at(classRecordKey(classId))) as { record: ClassRecord }
  ).record.students.map((student) => student.name);

const settle = (ms = 20) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const mount = async () => {
  const hook = renderHook(() => {
    const state = useSeatingState();
    return { state, persistence: useSeatingPersistence(state) };
  });
  await settle();
  return hook;
};

type Hook = Awaited<ReturnType<typeof mount>>['result'];

const addStudent = (hook: Hook) =>
  act(() => {
    hook.current.state.studentState.setStudents((students) => [
      ...students,
      createMockStudent({ id: 'Neu', name: 'Neu' }),
    ]);
  });

/** Runs `journey` once unharmed, then once per access with that one failing. */
async function forEveryAccess(
  names: readonly string[],
  journey: (failing: number) => Promise<void>,
): Promise<void> {
  const counted = failAccess(names, 0);
  await journey(0);
  const total = counted();
  expect(total).toBeGreaterThan(0);
  for (let failing = 1; failing <= total; failing += 1) {
    failAccess(names, failing);
    await journey(failing);
  }
}

/** A start of the app on what `seed` stored, with a repository of its own. */
async function startAfresh(failing: number, names: readonly string[]) {
  failAccess([], 0);
  await resetSeatingRepository();
  seed();
  return failAccess(names, failing);
}

describe('storage that fails once', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', {});
  });

  afterAll(() => {
    failAccess([], 0);
    vi.unstubAllGlobals();
  });

  it('loses no class and no side store at start-up, a change after it included', async () => {
    const names = ['get'];
    let total = 1;
    for (let failing = 0; failing <= total; failing += 1) {
      const counted = await startAfresh(failing, names);
      const { result, unmount } = await mount();
      if (failing === 0) total = counted();
      addStudent(result);
      await settle();
      unmount();

      expect(storedStudents('A'), `read ${failing}`).toEqual(
        expect.arrayContaining(['Anna', 'Arne']),
      );
      expect(storedStudents('B'), `read ${failing}`).toEqual(['Bea']);
      expect(memory.get(at(DB_KEYS.duties))).toMatchObject(DUTIES);
      expect(memory.get(at(DB_KEYS.planUsage))).toMatchObject({
        byClass: { A: expect.any(Array) },
        manualClassIds: ['A'],
      });
      expect(memory.get(at(DB_KEYS.classroomTemplates))).toEqual(TEMPLATES);
    }
    expect(total).toBeGreaterThan(5);
  }, 30_000);

  it('makes a whole backup, one that says what it lacks, or none', async () => {
    await startAfresh(0, []);
    const { result, unmount } = await mount();
    await forEveryAccess(['get'], async (failing) => {
      let made: Awaited<
        ReturnType<Hook['current']['persistence']['exportAllAsJson']>
      > | null = null;
      await act(async () => {
        made = await result.current.persistence
          .exportAllAsJson()
          .catch(() => null);
      });
      if (!made) {
        expect(failing).toBeGreaterThan(0);
        return;
      }
      const { json, contents } = made as {
        json: string;
        contents: { missing: string[] };
      };
      const bundle = JSON.parse(json);
      expect(bundle.classCollection.classes).toHaveLength(2);
      expect(bundle.classroomTemplates).toHaveLength(1);
      if (contents.missing.length === 0) {
        expect(bundle.duties, `read ${failing}`).toEqual(DUTIES.byClass);
        expect(bundle.planUsageManualClassIds).toEqual(['A']);
      }
    });
    unmount();
  }, 30_000);

  it.each(['replace', 'merge'] as const)(
    'restores a backup whole, says what it lost, or refuses (%s)',
    async (mode) => {
      const backup = await (async () => {
        await startAfresh(0, []);
        const { result, unmount } = await mount();
        let json = '';
        await act(async () => {
          ({ json } = await result.current.persistence.exportAllAsJson());
        });
        unmount();
        return json;
      })();

      const names = ['set', 'update'];
      let total = 1;
      for (let failing = 0; failing <= total; failing += 1) {
        // Another device: one class of its own, nothing else.
        failAccess([], 0);
        await resetSeatingRepository();
        memory.clear();
        const own = createClassCollection(classOf('C', ['Cem']));
        memory.set(at(classRecordKey('C')), {
          version: 4,
          record: dehydrateClassRecord(own.classes[0] as ClassRecord),
        });
        memory.set(at(DB_KEYS.classIndex), {
          version: 4,
          activeClassId: 'C',
          order: ['C'],
        });
        const { result, unmount } = await mount();
        const counted = failAccess(names, failing);

        let outcome: { lost: string[] } | null = null;
        await act(async () => {
          outcome = await result.current.persistence
            .importAllFromJson(backup, { merge: mode === 'merge' })
            .catch(() => null);
        });
        await settle();
        if (failing === 0) total = counted();
        unmount();

        const { order } = memory.get(at(DB_KEYS.classIndex)) as {
          order: string[];
        };
        const where = `${mode}, write ${failing}`;
        if (!outcome) {
          // Refused: what was here is here.
          expect(order, where).toContain('C');
          expect(storedStudents('C'), where).toEqual(['Cem']);
          continue;
        }
        const { lost } = outcome as { lost: string[] };
        expect(order, where).toEqual(
          mode === 'merge' ? ['C', 'A', 'B'] : ['A', 'B'],
        );
        expect(storedStudents('A'), where).toEqual(['Anna', 'Arne']);
        expect(memory.get(at(DB_KEYS.classroomTemplates)), where).toHaveLength(
          1,
        );
        if (!lost.includes('duties')) {
          expect(memory.get(at(DB_KEYS.duties)), where).toMatchObject(DUTIES);
        }
        if (!lost.includes('planUsage')) {
          expect(memory.get(at(DB_KEYS.planUsage)), where).toMatchObject({
            manualClassIds: ['A'],
          });
        }
      }
      expect(total).toBeGreaterThan(5);
    },
    30_000,
  );
});
