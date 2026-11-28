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

// The browser is never idle here: whatever waits for it is never written.
vi.mock('@/utils/performance/idleTasks', () => ({
  scheduleIdleTask: () => undefined,
}));

import '@/i18n';
import { unmountAndSettle } from '@/__tests__/utils/resetSeatingRepository';
import { createMockStudent } from '@/__tests__/utils';
import type { ClassCollectionState } from '@/types';
import { createClassRecord } from '@/utils/data/classCollection';
import { DB_KEYS } from '@/utils/data/storageKeys';
import { classRecordKey } from '@/repositories/classStorage';
import { isPersistPending } from '@/hooks/persistence/persistStatus';
import { useSeatingState } from '../useSeatingState';
import { useSeatingPersistence } from '../useSeatingPersistence';

const storedPlanNames = () =>
  [...memory.entries()]
    .filter(([key]) => key === `default::${classRecordKey('A')}`)
    .flatMap(([, value]) => {
      const record = (value as { record?: { seatingHistory?: unknown[] } })
        .record;
      return (record?.seatingHistory ?? []).map(
        (plan) => (plan as { name: string }).name,
      );
    });

/**
 * "Plan speichern" says "Heute gespeichert" at once, so the plan must reach
 * storage at once too: a reload a moment later once lost it, because the
 * queue waited for the browser to be idle (H5 of the review of 2026-11-28).
 */
describe('saving a plan', () => {
  beforeEach(() => {
    memory.clear();
    vi.stubGlobal('indexedDB', {});
    const anna = createMockStudent({ id: 'a1', name: 'Anna' });
    const ben = createMockStudent({ id: 'b1', name: 'Ben' });
    memory.set(`default::${DB_KEYS.classCollection}`, {
      version: 2,
      activeClassId: 'A',
      classes: [
        createClassRecord({
          id: 'A',
          name: 'Klasse A',
          students: [anna, ben],
          currentSeating: [[anna, ben]],
        }),
      ],
    } satisfies ClassCollectionState);
  });

  afterEach(async () => {
    await unmountAndSettle();
    vi.unstubAllGlobals();
  });

  it('writes the plan without waiting for the browser to be idle', async () => {
    const { result } = renderHook(() => {
      const state = useSeatingState();
      const persistence = useSeatingPersistence(state);
      return { state, persistence };
    });
    await waitFor(() =>
      expect(result.current.state.classState.activeClass.id).toBe('A'),
    );
    await waitFor(() =>
      expect(result.current.state.planState.currentSeating).toHaveLength(1),
    );

    act(() => {
      result.current.persistence.saveSeatingPlan(
        'Woche 1',
        result.current.state.sceneState.classroomScene,
      );
    });

    await waitFor(() => expect(storedPlanNames()).toEqual(['Woche 1']));
    await waitFor(() => expect(isPersistPending()).toBe(false));
  });
});
