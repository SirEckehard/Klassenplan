// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The persist queue is the piece that decides *what actually reaches the
 * database* — it debounces writes, drops superseded ones and, most importantly,
 * discards jobs belonging to a class the user has already switched away from.
 * That last rule is what keeps one class's students from landing in another.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRef } from 'react';
import type { MutableRefObject } from 'react';
import { usePersistQueue } from '../usePersistQueue';
import type { PersistErrorHandlingReturn } from '../usePersistErrorHandling';
import {
  isPersistPending,
  retryPersistNow,
  whenStored,
} from '../persistStatus';
import type { ISeatingPlanRepository } from '@/repositories';
import { createMockStudent } from '@/__tests__/utils';

// Queued idle work runs immediately so a test can await the flush. The page
// lifecycle tests flip `immediate` off, because their whole point is a queue
// whose idle callback never arrives.
const idleTasks = vi.hoisted(() => ({ immediate: true }));

vi.mock('@/utils/performance/idleTasks', () => ({
  scheduleIdleTask: (task: () => void) => {
    if (idleTasks.immediate) {
      task();
    }
  },
}));

const createErrorHandling = (): PersistErrorHandlingReturn => ({
  persistSnapshotResult: vi.fn(),
  reportPersistFailure: vi.fn(),
});

const storageFailure = {
  success: false,
  error: { type: 'STORAGE_ERROR', message: 'disk full' },
} as const;

type Harness = {
  repository: { saveClassSnapshot: ReturnType<typeof vi.fn> };
  errorHandling: PersistErrorHandlingReturn;
  activeClassIdRef: MutableRefObject<string | null>;
  isRestoringRef: MutableRefObject<boolean>;
};

const renderQueue = (activeClassId: string | null = 'class-1') => {
  const repository = {
    saveClassSnapshot: vi.fn(async () => ({ success: true, data: undefined })),
  };
  const errorHandling = createErrorHandling();

  const harness = {} as Harness;

  const view = renderHook(() => {
    const activeClassIdRef = useRef<string | null>(activeClassId);
    const isRestoringRef = useRef(false);
    harness.repository = repository;
    harness.errorHandling = errorHandling;
    harness.activeClassIdRef = activeClassIdRef;
    harness.isRestoringRef = isRestoringRef;
    return usePersistQueue(
      repository as unknown as ISeatingPlanRepository,
      errorHandling,
      activeClassIdRef,
      isRestoringRef,
    );
  });

  return { ...view, harness };
};

beforeEach(() => {
  vi.clearAllMocks();
  idleTasks.immediate = true;
});

describe('queuePersist', () => {
  it('writes a queued payload for the active class', async () => {
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Ada' })];

    await act(async () => {
      result.current.queuePersist('students', students);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledWith(
      'class-1',
      { students },
    );
  });

  it('ignores writes while a restore is running', async () => {
    const { result, harness } = renderQueue();
    harness.isRestoringRef.current = true;

    await act(async () => {
      result.current.queuePersist('students', []);
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });

  it('keeps only the newest payload per key', async () => {
    const { result, harness } = renderQueue();
    const first = [createMockStudent({ name: 'First' })];
    const second = [createMockStudent({ name: 'Second' })];

    await act(async () => {
      result.current.queuePersist('students', first);
      result.current.queuePersist('students', second);
    });

    const written = harness.repository.saveClassSnapshot.mock.calls.at(-1);
    expect(written?.[1]).toEqual({ students: second });
  });

  it('skips a repeated write of the identical payload', async () => {
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Ada' })];

    await act(async () => {
      result.current.queuePersist('students', students);
    });
    await act(async () => {
      result.current.queuePersist('students', students);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe('version invalidation', () => {
  it('drops queued jobs after all versions were incremented', async () => {
    const { result, harness } = renderQueue();
    harness.isRestoringRef.current = true;

    act(() => {
      // Queue directly into the ref: `queuePersist` would refuse while
      // restoring, and this is exactly the state the guard protects.
      result.current.refs.persistQueueRef.current = {
        students: {
          version: result.current.refs.persistVersionsRef.current.students,
          data: [],
          context: 'students',
          classId: 'class-1',
        },
      };
      // A restore bumps every version, which retroactively marks the job above
      // as stale — it holds data the restore is about to overwrite.
      result.current.incrementAllVersions();
    });

    await act(async () => {
      await result.current.flushPersistQueue();
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });
});

describe('class switch', () => {
  it('never writes a job of the previous class into the new one', async () => {
    const { result, harness } = renderQueue();

    act(() => {
      // A job that was queued for class-1 but not flushed yet…
      result.current.refs.persistQueueRef.current = {
        students: {
          version: result.current.refs.persistVersionsRef.current.students,
          data: [createMockStudent({ name: 'From class 1' })],
          context: 'students',
          classId: 'class-1',
        },
      };
      // …while the user is already on class-2.
      harness.activeClassIdRef.current = 'class-2';
    });

    await act(async () => {
      await result.current.flushPersistQueue();
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });
});

describe('error handling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a failed write through the error handler', async () => {
    const { result, harness } = renderQueue();
    harness.repository.saveClassSnapshot.mockResolvedValueOnce(storageFailure);

    await act(async () => {
      result.current.queuePersist('students', []);
    });

    expect(harness.errorHandling.persistSnapshotResult).toHaveBeenCalledWith(
      expect.objectContaining({ success: false }),
      ['students'],
    );
  });

  it('surfaces a throwing repository instead of losing the error', async () => {
    const { result, harness } = renderQueue();
    const error = new Error('connection lost');
    harness.repository.saveClassSnapshot.mockRejectedValueOnce(error);

    await act(async () => {
      result.current.queuePersist('students', []);
    });

    expect(harness.errorHandling.reportPersistFailure).toHaveBeenCalledWith(
      error,
    );
  });

  it('writes a failed job again after a second', async () => {
    vi.useFakeTimers();
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Ada' })];
    harness.repository.saveClassSnapshot.mockResolvedValueOnce(storageFailure);

    await act(async () => {
      result.current.queuePersist('students', students);
    });
    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(2);
    expect(harness.repository.saveClassSnapshot).toHaveBeenLastCalledWith(
      'class-1',
      { students },
    );
  });

  it('writes the newer payload rather than the failed one', async () => {
    vi.useFakeTimers();
    const { result, harness } = renderQueue();
    const first = [createMockStudent({ name: 'First' })];
    const second = [createMockStudent({ name: 'Second' })];
    let finishWrite: (value: typeof storageFailure) => void = () => {};
    harness.repository.saveClassSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = resolve;
        }),
    );

    await act(async () => {
      result.current.queuePersist('students', first);
    });
    // A newer edit arrives while the first write is still under way, which
    // then fails: the failed payload must not come back over the newer one.
    await act(async () => {
      result.current.queuePersist('students', second);
      finishWrite(storageFailure);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenLastCalledWith(
      'class-1',
      { students: second },
    );
  });

  it('waits twice as long after every failure and stops trying on its own', async () => {
    vi.useFakeTimers();
    const { result, harness } = renderQueue();
    harness.repository.saveClassSnapshot.mockResolvedValue(storageFailure);

    await act(async () => {
      result.current.queuePersist('students', []);
    });
    // 1 + 2 + 4 + 8 + 16 + 30 + 30 + 30 seconds: eight attempts of its own.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(9);
  });

  it('tries again at once when asked from the status bar', async () => {
    vi.useFakeTimers();
    const { result, harness } = renderQueue();
    harness.repository.saveClassSnapshot.mockResolvedValueOnce(storageFailure);

    await act(async () => {
      result.current.queuePersist('students', []);
    });
    await act(async () => {
      retryPersistNow();
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(2);
    // The scheduled attempt was taken over, not added on top.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(2);
  });

  it('does not retry a write for a class that no longer exists', async () => {
    vi.useFakeTimers();
    const { result, harness } = renderQueue();
    harness.repository.saveClassSnapshot.mockResolvedValueOnce({
      success: false,
      error: { type: 'NOT_FOUND', message: 'Class not found' },
    });

    await act(async () => {
      result.current.queuePersist('students', []);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe('page lifecycle flush', () => {
  const setVisibilityState = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  };

  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('writes a pending job when the tab is hidden', async () => {
    idleTasks.immediate = false;
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Ada' })];

    act(() => {
      result.current.queuePersist('students', students);
    });
    // The idle callback never fired, so nothing has reached the database yet —
    // this is the window in which closing the tab must not lose the edit.
    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();

    await act(async () => {
      setVisibilityState('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledWith(
      'class-1',
      { students },
    );
  });

  it('writes a pending job on pagehide', async () => {
    idleTasks.immediate = false;
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Grace' })];

    act(() => {
      result.current.queuePersist('students', students);
    });

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledWith(
      'class-1',
      { students },
    );
  });

  it('ignores a tab that merely becomes visible again', async () => {
    idleTasks.immediate = false;
    const { result, harness } = renderQueue();

    act(() => {
      result.current.queuePersist('students', []);
    });

    await act(async () => {
      setVisibilityState('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });

  it('does not write when the queue is empty', async () => {
    const { harness } = renderQueue();

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });

  it('stops listening once the hook unmounts', async () => {
    idleTasks.immediate = false;
    const { result, harness, unmount } = renderQueue();

    act(() => {
      result.current.queuePersist('students', []);
    });
    unmount();

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
  });
});

describe('flushPersistQueue while a write is running', () => {
  it('waits for it and then writes what arrived meanwhile', async () => {
    const { result, harness } = renderQueue();
    let finishFirstWrite!: () => void;
    harness.repository.saveClassSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirstWrite = () => resolve({ success: true, data: undefined });
        }),
    );
    const first = [createMockStudent({ name: 'First' })];
    const second = [createMockStudent({ name: 'Second' })];

    // The idle flush starts writing the first edit and is still busy…
    act(() => {
      result.current.queuePersist('students', first);
    });
    // …when another edit arrives and a class switch asks for everything.
    act(() => {
      result.current.queuePersist('students', second);
    });
    let flushed = false;
    const flush = result.current.flushPersistQueue().then(() => {
      flushed = true;
    });
    await act(async () => {});
    expect(flushed).toBe(false);

    await act(async () => {
      finishFirstWrite();
      await flush;
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(2);
    expect(harness.repository.saveClassSnapshot).toHaveBeenLastCalledWith(
      'class-1',
      { students: second },
    );
  });
});

describe('pending changes', () => {
  it('holds from the change until the write is in storage', async () => {
    idleTasks.immediate = false;
    const { result, harness } = renderQueue();
    let finishWrite!: () => void;
    harness.repository.saveClassSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve({ success: true, data: undefined });
        }),
    );
    expect(isPersistPending()).toBe(false);

    act(() => {
      result.current.queuePersist('students', []);
    });
    // Queued, not written: the idle callback has not come.
    expect(isPersistPending()).toBe(true);

    let flush!: Promise<void>;
    act(() => {
      flush = result.current.flushPersistQueue();
    });
    // Writing, not stored.
    expect(isPersistPending()).toBe(true);

    await act(async () => {
      finishWrite();
      await flush;
    });
    expect(isPersistPending()).toBe(false);
  });

  it('holds while a failed write waits for its retry', async () => {
    vi.useFakeTimers();
    try {
      const { result, harness } = renderQueue();
      harness.repository.saveClassSnapshot.mockResolvedValueOnce(
        storageFailure,
      );

      await act(async () => {
        result.current.queuePersist('students', []);
      });
      expect(isPersistPending()).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(isPersistPending()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends with the queue cleared and with the hook unmounted', () => {
    idleTasks.immediate = false;
    const { result, unmount } = renderQueue();

    act(() => {
      result.current.queuePersist('students', []);
    });
    act(() => {
      result.current.clearQueue();
    });
    expect(isPersistPending()).toBe(false);

    act(() => {
      result.current.queuePersist('students', []);
    });
    unmount();
    expect(isPersistPending()).toBe(false);
  });
});

describe('flushSoon', () => {
  it('writes what an explicit save queues without waiting for idle time', async () => {
    vi.useFakeTimers();
    idleTasks.immediate = false;
    try {
      const { result, harness } = renderQueue();
      const seatingHistory: never[] = [];

      act(() => {
        result.current.flushSoon();
        // The save's changes arrive through the effects after it.
        result.current.queuePersist('seatingHistory', seatingHistory);
        result.current.queuePersist('activePlanId', 'plan-1');
      });
      // The idle callback never comes; the write does not wait for it.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(1);
      expect(harness.repository.saveClassSnapshot).toHaveBeenCalledWith(
        'class-1',
        { seatingHistory, activePlanId: 'plan-1' },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes what is queued already at once', async () => {
    vi.useFakeTimers();
    idleTasks.immediate = false;
    try {
      const { result, harness } = renderQueue();

      act(() => {
        result.current.queuePersist('students', []);
        result.current.flushSoon();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves edits after its second to the idle callback again', async () => {
    vi.useFakeTimers();
    idleTasks.immediate = false;
    try {
      const { result, harness } = renderQueue();

      act(() => {
        result.current.flushSoon();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      act(() => {
        result.current.queuePersist('students', []);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('clearQueue', () => {
  it('empties queue and snapshot so the next write is not deduplicated away', async () => {
    const { result, harness } = renderQueue();
    const students = [createMockStudent({ name: 'Ada' })];

    await act(async () => {
      result.current.queuePersist('students', students);
    });
    act(() => {
      result.current.clearQueue();
    });
    await act(async () => {
      result.current.queuePersist('students', students);
    });

    expect(harness.repository.saveClassSnapshot).toHaveBeenCalledTimes(2);
  });
});

/**
 * What a save may call stored (N51 of the review of 2026-12-11): a field the
 * queue lets go unwritten resolves `whenStored` with false, so the status bar
 * confirms no plan that a reload would not bring back.
 */
describe('what a save may call stored', () => {
  it('calls a written plan stored', async () => {
    const { result } = renderQueue();
    const stored = whenStored(['seatingHistory']);

    await act(async () => {
      result.current.queuePersist('seatingHistory', []);
    });

    await expect(stored).resolves.toBe(true);
  });

  it('calls a plan refused for newer data not stored', async () => {
    const { result, harness } = renderQueue();
    harness.repository.saveClassSnapshot.mockResolvedValueOnce({
      success: false,
      error: { type: 'NEWER_DATA', message: 'written by a newer version' },
    });
    const stored = whenStored(['seatingHistory']);

    await act(async () => {
      result.current.queuePersist('seatingHistory', []);
    });

    await expect(stored).resolves.toBe(false);
  });

  it('calls a plan dropped with its class not stored', async () => {
    idleTasks.immediate = false;
    const { result, harness } = renderQueue();
    const stored = whenStored(['seatingHistory']);

    act(() => {
      result.current.queuePersist('seatingHistory', []);
      harness.activeClassIdRef.current = 'class-2';
    });
    await act(async () => {
      await result.current.flushPersistQueue();
    });

    expect(harness.repository.saveClassSnapshot).not.toHaveBeenCalled();
    await expect(stored).resolves.toBe(false);
  });

  it('calls a plan cleared with the queue not stored', async () => {
    idleTasks.immediate = false;
    const { result } = renderQueue();
    const stored = whenStored(['seatingHistory']);

    act(() => {
      result.current.queuePersist('seatingHistory', []);
      result.current.clearQueue();
    });

    await expect(stored).resolves.toBe(false);
  });
});
