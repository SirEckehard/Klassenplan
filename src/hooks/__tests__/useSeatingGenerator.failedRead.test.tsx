// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { memory } = vi.hoisted(() => ({ memory: new Map<string, unknown>() }));

vi.mock('idb-keyval', async () =>
  (await import('@/__tests__/utils/memoryIdbKeyval')).createMemoryIdbKeyval(
    memory,
  ),
);

import { get } from 'idb-keyval';
import '@/i18n';
import { createMockStudent, getButton } from '@/__tests__/utils';
import {
  resetSeatingRepository,
  unmountAndSettle,
} from '@/__tests__/utils/resetSeatingRepository';
import ClassLoadErrorStage from '@/components/errors/ClassLoadErrorStage';
import {
  SeatingPlanGeneratorProvider,
  useSeatingPlanActions,
  useSeatingPlanState,
} from '@/contexts/SeatingPlanContext';
import { useClassLoadFailed } from '@/hooks/persistence/classLoadStatus';
import type { ClassCollectionState, ClassRecord } from '@/types';
import { createClassRecord } from '@/utils/data/classCollection';
import { classRecordKey } from '@/repositories/classStorage';
import { DB_KEYS } from '@/utils/data/storageKeys';

type Snapshot = {
  state: ReturnType<typeof useSeatingPlanState>;
  actions: ReturnType<typeof useSeatingPlanActions>;
};

const probeRef: { current: Snapshot | null } = { current: null };
const current = () => probeRef.current!;

function Probe({ onRender }: { onRender: (snapshot: Snapshot) => void }) {
  onRender({ state: useSeatingPlanState(), actions: useSeatingPlanActions() });
  return useClassLoadFailed() ? <ClassLoadErrorStage /> : null;
}

const mount = () =>
  render(
    <MemoryRouter>
      <SeatingPlanGeneratorProvider>
        <Probe
          onRender={(snapshot) => {
            probeRef.current = snapshot;
          }}
        />
      </SeatingPlanGeneratorProvider>
    </MemoryRouter>,
  );

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

const namesIn = (students: readonly { name: string }[] | undefined) =>
  students?.map((student) => student.name);

const storedNames = (classId: string) =>
  namesIn(
    (
      memory.get(`default::${classRecordKey(classId)}`) as
        { record: ClassRecord } | undefined
    )?.record.students,
  );

/** Every read of these keys fails until the returned function is called. */
function failReads(matches: (key: string) => boolean): () => void {
  const read = vi.mocked(get).getMockImplementation()!;
  vi.mocked(get).mockImplementation(async (key, store) => {
    if (matches(String(key))) throw new Error('read failed');
    return read(key, store);
  });
  return () => vi.mocked(get).mockImplementation(read);
}

/**
 * A read that fails says nothing about what is stored. It once put an empty
 * class on screen under the real one's id, and the next change was written
 * over the class list (H6 of the review of 2027-01-02).
 */
describe('a class that cannot be read', () => {
  let restoreReads = () => {};

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', {});
    await resetSeatingRepository();
    memory.clear();
    probeRef.current = null;
    memory.set(`default::${DB_KEYS.classCollection}`, {
      version: 2,
      activeClassId: 'A',
      classes: [
        createClassRecord({
          id: 'A',
          name: '7a',
          students: [
            createMockStudent({ id: 'a1', name: 'Anna' }),
            createMockStudent({ id: 'a2', name: 'Arne' }),
          ],
        }),
        createClassRecord({
          id: 'B',
          name: '8b',
          students: [createMockStudent({ id: 'b1', name: 'Bea' })],
        }),
      ],
    } satisfies ClassCollectionState);
  });

  afterEach(async () => {
    restoreReads();
    restoreReads = () => {};
    await unmountAndSettle();
    vi.unstubAllGlobals();
  });

  it('opens no class at start-up, and the classes once they can be read', async () => {
    restoreReads = failReads(() => true);
    mount();

    const retry = await waitFor(() => getButton(/Erneut versuchen|Try again/i));
    expect(current().state.activeClass.id).toBeNull();

    restoreReads();
    act(() => retry.click());
    await waitFor(() => expect(current().state.activeClass.id).toBe('A'));
    expect(namesIn(current().state.students)).toEqual(['Anna', 'Arne']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the open class when the next one cannot be read', async () => {
    mount();
    await waitFor(() => expect(current().state.activeClass.id).toBe('A'));
    await settle();

    restoreReads = failReads((key) => key === classRecordKey('B'));
    await act(async () => {
      expect(await current().actions.selectClass('B')).toBe(false);
    });
    expect(current().state.activeClass.id).toBe('A');
    expect(namesIn(current().state.students)).toEqual(['Anna', 'Arne']);

    act(() => {
      current().actions.addStudent('Neu', 'boy');
    });
    await settle();
    expect(storedNames('A')).toEqual(['Anna', 'Arne', 'Neu']);
    expect(storedNames('B')).toEqual(['Bea']);
  });

  it('writes nothing over a class another window changed and it cannot read', async () => {
    mount();
    await waitFor(() => expect(current().state.activeClass.id).toBe('A'));
    await settle();

    const key = `default::${classRecordKey('A')}`;
    const stored = memory.get(key) as { record: ClassRecord };
    memory.set(key, {
      ...stored,
      record: {
        ...stored.record,
        updatedAt: '2030-01-01T00:00:00.000Z',
        students: [
          ...stored.record.students,
          createMockStudent({ id: 'a3', name: 'Alma' }),
        ],
      },
    });
    // The look for a change reads the class once; the load after it fails.
    let reads = 0;
    restoreReads = failReads(
      (read) => read === classRecordKey('A') && ++reads > 1,
    );
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => getButton(/Erneut versuchen|Try again/i));
    expect(current().state.activeClass.id).toBeNull();
    await settle();
    expect(storedNames('A')).toEqual(['Anna', 'Arne', 'Alma']);
  });
});
