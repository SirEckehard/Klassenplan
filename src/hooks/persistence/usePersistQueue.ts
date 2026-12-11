// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Hook for managing the persistence queue with debouncing and version control.
 * Extracted from useSeatingPersistence for better separation of concerns.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type MutableRefObject,
} from 'react';
import { logError } from '@/utils';
import { scheduleIdleTask } from '@/utils/performance/idleTasks';
import type { ISeatingPlanRepository } from '@/repositories';
import type {
  PersistKey,
  PersistPayloadMap,
  PersistJob,
  PersistJobMap,
  PersistSnapshot,
  PersistQueueRefs,
} from './types';
import { INITIAL_PERSIST_VERSIONS } from './types';
import {
  isMissingClassPersistError,
  isNewerDataPersistError,
  type PersistErrorHandlingReturn,
} from './usePersistErrorHandling';
import {
  notePersistOutcome,
  registerPersistRetry,
  setPersistPending,
} from './persistStatus';

/** The first attempt after a failed write waits this long… */
const PERSIST_RETRY_BASE_MS = 1000;
/** …and every further one twice as long, up to this. */
const PERSIST_RETRY_MAX_MS = 30_000;
/**
 * Attempts the queue makes on its own, about three minutes' worth. A store
 * that stays full would otherwise be rewritten every half minute for good;
 * after them the next edit or the status bar's button tries again.
 */
const PERSIST_RETRY_LIMIT = 8;
/**
 * How long after an explicit save the queue writes at once instead of when
 * the browser is idle: long enough for the effects that queue the save's
 * changes, short enough that typing afterwards is batched again.
 */
const PROMPT_WRITE_WINDOW_MS = 1000;

export interface PersistQueueReturn {
  /** Add a job to the persist queue */
  queuePersist: <K extends PersistKey>(
    key: K,
    payload: PersistPayloadMap[K],
  ) => void;
  /** Flush all pending jobs to storage */
  flushPersistQueue: () => Promise<void>;
  /** Clear queue and snapshot refs */
  clearQueue: () => void;
  /** Increment all persist versions to invalidate queued jobs */
  incrementAllVersions: () => void;
  /**
   * Writes what is queued now and what is queued within the next second at
   * once rather than when the browser is idle — for what the teacher saves
   * on purpose, which the screen then calls saved.
   */
  flushSoon: () => void;
  /** Queue refs for external access */
  refs: PersistQueueRefs;
}

/**
 * Hook for managing the persistence queue.
 *
 * A write that fails puts its jobs back, unless a newer one for the same key
 * arrived meanwhile, and the queue tries again — after a second, then twice as
 * long each time up to half a minute, and right away when the teacher asks
 * from the status bar (`retryPersistNow`). Before, a failed job was dropped
 * and its data stayed unsaved until the same field happened to change again.
 *
 * @param repository - Repository for saving data
 * @param errorHandling - Error handling utilities
 * @param activeClassIdRef - Ref to current active class ID
 * @param isRestoringRef - Ref indicating if restore is in progress
 * @returns Queue operations and refs
 */
export function usePersistQueue(
  repository: ISeatingPlanRepository,
  errorHandling: PersistErrorHandlingReturn,
  activeClassIdRef: MutableRefObject<string | null>,
  isRestoringRef: MutableRefObject<boolean>,
): PersistQueueReturn {
  const { persistSnapshotResult, reportPersistFailure } = errorHandling;

  // Queue state refs
  const persistVersionsRef = useRef<Record<PersistKey, number>>({
    ...INITIAL_PERSIST_VERSIONS,
  });
  const persistQueueRef = useRef<PersistJobMap>({});
  const flushScheduledRef = useRef(false);
  const isFlushingRef = useRef(false);
  // The fields the running write carries, which are not stored yet either.
  const writingKeysRef = useRef<string[]>([]);
  const lastPersistedSnapshotRef = useRef<PersistSnapshot>({});
  // Failed writes in a row, and the attempt waiting for its turn.
  const failureCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Until when a queued job is written at once, and the write waiting for it.
  const promptUntilRef = useRef(0);
  const promptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Says which fields have yet to reach storage (`isPersistPending`): those
   * the queue holds and those the running write carries. Called wherever
   * either changes.
   */
  const notePending = useCallback(() => {
    setPersistPending([
      ...Object.keys(persistQueueRef.current),
      ...writingKeysRef.current,
    ]);
  }, []);

  const cancelRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const clearQueue = useCallback(() => {
    // What is cleared is never written: nothing may call it saved.
    notePersistOutcome(Object.keys(persistQueueRef.current), false);
    persistQueueRef.current = {};
    lastPersistedSnapshotRef.current = {};
    if (flushScheduledRef.current) {
      flushScheduledRef.current = false;
    }
    // What failed belonged to the queue just emptied.
    cancelRetry();
    failureCountRef.current = 0;
    notePending();
  }, [cancelRetry, notePending]);

  const incrementAllVersions = useCallback(() => {
    (Object.keys(persistVersionsRef.current) as PersistKey[]).forEach((key) => {
      persistVersionsRef.current[key] += 1;
    });
  }, []);

  const flushPersistQueueRef = useRef<() => Promise<void>>(async () => {});

  const runFlush = useCallback(() => {
    flushPersistQueueRef.current().catch((error: unknown) => {
      logError('Persist flush failed', { error }, 'usePersistQueue');
    });
  }, []);

  /**
   * Starts a write for what is queued: when the browser is idle, which
   * batches a run of edits into one write, or at once after an explicit save
   * (`flushSoon`). A running write schedules what arrived once it is done.
   */
  const scheduleFlush = useCallback(() => {
    if (isFlushingRef.current) return;
    if (Date.now() < promptUntilRef.current) {
      if (promptTimerRef.current !== null) return;
      // An idle write already scheduled finds the queue empty.
      promptTimerRef.current = setTimeout(() => {
        promptTimerRef.current = null;
        runFlush();
      }, 0);
      return;
    }
    if (flushScheduledRef.current) return;
    flushScheduledRef.current = true;
    scheduleIdleTask(
      () => {
        flushScheduledRef.current = false;
        runFlush();
      },
      { timeout: 250, fallbackDelay: 80 },
    );
  }, [runFlush]);

  /**
   * Puts the jobs of a failed write back, each unless a newer job for its
   * key was queued or versioned meanwhile — the newer one carries the data.
   */
  const requeue = useCallback((jobs: PersistJobMap, keys: PersistKey[]) => {
    for (const key of keys) {
      const job = jobs[key];
      if (!job || persistVersionsRef.current[key] !== job.version) continue;
      if (persistQueueRef.current[key]) continue;
      (
        persistQueueRef.current as Record<
          PersistKey,
          PersistJob<PersistKey> | undefined
        >
      )[key] = job as PersistJob<PersistKey>;
    }
  }, []);

  const scheduleRetry = useCallback(() => {
    failureCountRef.current += 1;
    if (retryTimerRef.current !== null) return;
    if (failureCountRef.current > PERSIST_RETRY_LIMIT) return;
    const delay = Math.min(
      PERSIST_RETRY_MAX_MS,
      PERSIST_RETRY_BASE_MS * 2 ** (failureCountRef.current - 1),
    );
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      runFlush();
    }, delay);
  }, [runFlush]);

  /** Writes what is queued now — one flush; `flushPersistQueue` runs them. */
  const writeQueuedJobs = useCallback(async () => {
    isFlushingRef.current = true;
    const queuedJobs = persistQueueRef.current;
    persistQueueRef.current = {};
    writingKeysRef.current = Object.keys(queuedJobs);
    notePending();
    // Whether a write of this flush failed: then the retry, the next edit or
    // the status bar's button go on, not an immediate second round.
    let failed = false;

    try {
      // Capture current class ID at flush time to detect stale jobs
      const currentClassId = activeClassIdRef.current;

      // Group jobs by classId
      const jobsByClass: Record<string, PersistJobMap> = {};

      (Object.keys(queuedJobs) as PersistKey[]).forEach((key) => {
        const job = queuedJobs[key];
        const isLatest = job && persistVersionsRef.current[key] === job.version;
        if (!job || !isLatest) {
          return;
        }

        // A job of a class that is no longer open is dropped: a class switch
        // writes what is queued before it opens the next class.
        if (job.classId !== currentClassId && job.classId !== '') {
          notePersistOutcome([key], false);
          return;
        }

        const classId = job.classId;
        const classJobs = (jobsByClass[classId] ??= {});
        // `key` and `job` belong together, which TypeScript cannot follow
        // through the loop over the keys.
        (classJobs as Record<PersistKey, PersistJob>)[key] = job;
      });

      for (const [classId, jobs] of Object.entries(jobsByClass)) {
        const snapshot: PersistSnapshot = {};
        const snapshotVersions: Partial<Record<PersistKey, number>> = {};
        const classJobs = jobs as PersistJobMap;

        (Object.keys(classJobs) as PersistKey[]).forEach((key) => {
          const job = classJobs[key];
          if (!job) return;
          (snapshot as Record<PersistKey, PersistPayloadMap[PersistKey]>)[key] =
            job.data as PersistPayloadMap[PersistKey];
          snapshotVersions[key] = job.version;
        });

        const snapshotKeys = Object.keys(snapshot) as PersistKey[];
        // The open class writes only what differs from its last write
        // (`lastPersistedSnapshotRef`, which describes the open class alone).
        // Anything else is written whole: a job queued without a class (''),
        // or the class a switch left while this flush was writing.
        const isActiveClass = classId === activeClassIdRef.current;
        const changedKeys = isActiveClass
          ? snapshotKeys.filter(
              (key) =>
                !Object.is(
                  lastPersistedSnapshotRef.current[key],
                  snapshot[key],
                ),
            )
          : snapshotKeys;

        if (snapshotKeys.length > 0 && changedKeys.length > 0) {
          const persistPayload: PersistSnapshot = {};
          changedKeys.forEach((key) => {
            (
              persistPayload as Record<
                PersistKey,
                PersistPayloadMap[PersistKey]
              >
            )[key] = snapshot[key] as PersistPayloadMap[PersistKey];
          });

          const result = await repository.saveClassSnapshot(
            classId,
            persistPayload,
          );

          const isLatestSnapshot = changedKeys.every(
            (key) => persistVersionsRef.current[key] === snapshotVersions[key],
          );

          if (isLatestSnapshot && isActiveClass) {
            persistSnapshotResult(result, changedKeys);
            if (result.success) {
              changedKeys.forEach((key) => {
                (
                  lastPersistedSnapshotRef.current as Record<
                    PersistKey,
                    PersistPayloadMap[PersistKey] | undefined
                  >
                )[key] = snapshot[key];
              });
            }
          } else if (!result.success) {
            // Log error for background saves too
            persistSnapshotResult(result, changedKeys);
          }

          if (result.success) {
            notePersistOutcome(changedKeys, true);
            if (isActiveClass) {
              failureCountRef.current = 0;
              cancelRetry();
            }
          } else if (
            isActiveClass &&
            !isMissingClassPersistError(result.error) &&
            !isNewerDataPersistError(result.error)
          ) {
            failed = true;
            requeue(classJobs, changedKeys);
            scheduleRetry();
          } else {
            // Refused for good — a newer version wrote what is stored, the
            // class is gone — or the class a switch left: not tried again.
            notePersistOutcome(changedKeys, false);
          }
        }
      }
    } catch (error) {
      // The repository returns its failures; a throw is unexpected, so every
      // job of this flush that is still current goes back for the next try.
      failed = true;
      requeue(queuedJobs, Object.keys(queuedJobs) as PersistKey[]);
      reportPersistFailure(error);
      scheduleRetry();
    } finally {
      isFlushingRef.current = false;
      writingKeysRef.current = [];
      notePending();
    }

    // What arrived during the write goes next — unless a write failed: the
    // retry takes it along, and storage that just refused gets no second
    // round at once.
    if (Object.keys(persistQueueRef.current).length > 0 && !failed) {
      scheduleFlush();
    }
  }, [
    activeClassIdRef,
    cancelRetry,
    notePending,
    persistSnapshotResult,
    reportPersistFailure,
    repository,
    requeue,
    scheduleFlush,
    scheduleRetry,
  ]);

  // The flush that is writing now, for a caller to wait for.
  const runningFlushRef = useRef<Promise<void> | null>(null);

  const flushPersistQueue = useCallback(async () => {
    // A flush is writing: wait for it, then write what arrived meanwhile.
    // Going on at once, a class switch cleared those jobs unwritten, and a
    // page being hidden left them behind.
    while (runningFlushRef.current) {
      await runningFlushRef.current.catch(() => undefined);
    }
    const run = writeQueuedJobs();
    runningFlushRef.current = run;
    try {
      await run;
    } finally {
      if (runningFlushRef.current === run) {
        runningFlushRef.current = null;
      }
    }
  }, [writeQueuedJobs]);

  useLayoutEffect(() => {
    flushPersistQueueRef.current = flushPersistQueue;
  });

  // The status bar's "Nicht gespeichert" writes what failed right away.
  useEffect(
    () =>
      registerPersistRetry(() => {
        cancelRetry();
        runFlush();
      }),
    [cancelRetry, runFlush],
  );

  // A retry must not outlive the queue it belongs to, nor what it said.
  useEffect(
    () => () => {
      cancelRetry();
      if (promptTimerRef.current !== null) {
        clearTimeout(promptTimerRef.current);
        promptTimerRef.current = null;
      }
      setPersistPending([]);
    },
    [cancelRetry],
  );

  // Queued writes wait for an idle callback that never arrives once the tab is
  // hidden, so both lifecycle events start the write at once.
  //
  // `visibilitychange` is the one that reliably fires on mobile, where a page
  // sent to the background stays alive long enough for the write to finish;
  // `pagehide` covers bfcache entry. A page that is torn down — a reload, a
  // closed tab — does not finish it: a class is read and written in one
  // transaction, and the read's answer comes after the page is gone. In
  // Chromium a plan saved a moment before a reload was lost every time
  // (review of 2026-11-28, H5). So leaving the page asks while a change is
  // pending (`usePersistErrorHandling`), and an explicit save is written at
  // once (`flushSoon`), which keeps that window to the write itself.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const flushNow = () => {
      if (Object.keys(persistQueueRef.current).length === 0) {
        return;
      }
      flushPersistQueueRef.current().catch((error: unknown) => {
        logError(
          'Flush on page lifecycle event failed',
          { error },
          'usePersistQueue',
        );
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushNow);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushNow);
    };
  }, []);

  const queuePersist = useCallback(
    <K extends PersistKey>(key: K, payload: PersistPayloadMap[K]) => {
      if (isRestoringRef.current) {
        return;
      }
      const currentClassId = activeClassIdRef.current;
      const nextVersion = persistVersionsRef.current[key] + 1;
      persistVersionsRef.current[key] = nextVersion;
      const job: PersistJob<K> = {
        version: nextVersion,
        data: payload,
        context: key,
        classId: currentClassId ?? '',
      };
      (
        persistQueueRef.current as Record<
          PersistKey,
          PersistJob<PersistKey> | undefined
        >
      )[key] = job as PersistJob<PersistKey>;
      notePending();
      scheduleFlush();
    },
    [activeClassIdRef, isRestoringRef, notePending, scheduleFlush],
  );

  const flushSoon = useCallback(() => {
    promptUntilRef.current = Date.now() + PROMPT_WRITE_WINDOW_MS;
    if (Object.keys(persistQueueRef.current).length > 0) scheduleFlush();
  }, [scheduleFlush]);

  const refs = useMemo(
    () => ({
      persistVersionsRef,
      persistQueueRef,
      flushScheduledRef,
      isFlushingRef,
      lastPersistedSnapshotRef,
    }),
    [
      persistVersionsRef,
      persistQueueRef,
      flushScheduledRef,
      isFlushingRef,
      lastPersistedSnapshotRef,
    ],
  );

  return useMemo(
    () => ({
      queuePersist,
      flushPersistQueue,
      clearQueue,
      incrementAllVersions,
      flushSoon,
      refs,
    }),
    [
      queuePersist,
      flushPersistQueue,
      clearQueue,
      incrementAllVersions,
      flushSoon,
      refs,
    ],
  );
}
