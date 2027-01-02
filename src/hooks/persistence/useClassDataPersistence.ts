// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Hook for auto-persisting class data when state changes.
 * Extracted from useSeatingPersistence for better separation of concerns.
 */
import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type MutableRefObject,
} from 'react';
import type {
  ClassroomScene,
  LockedPositions,
  MixSettings,
  MixResult,
  RoomRecord,
  SavedPlan,
  SeatingArrangement,
  Student,
} from '@/types';
import type { CircleLayout } from '@/types/Circle';
import { RepositoryErrorType } from '@/repositories';
import { logError } from '@/utils';
import { ensureStoragePersistence } from '@/utils/data';
import type { PersistQueueReturn } from './usePersistQueue';
import type { PersistKey, PersistPayloadMap } from './types';

export interface ClassDataState {
  students: Student[];
  seatingHistory: SavedPlan[];
  mixHistory: MixResult[];
  currentSeating: SeatingArrangement;
  lockedPositions: LockedPositions;
  mixSettings: MixSettings;
  classroomScene: ClassroomScene;
  circleLayout: CircleLayout | null;
  activePlanId: string | null;
  rooms: RoomRecord[];
  activeRoomId: string | null;
  activeClassId: string | null;
  hasActiveClass: boolean;
}

export interface ReloadClassDataOptions {
  /**
   * Drop what is queued instead of writing it first. A class switch writes
   * the edits of the class left; a restored backup replaced everything they
   * belonged to, and writing them would put them into the class of the backup
   * that carries the same id.
   */
  discardPending?: boolean;
  /**
   * The open class was only read back — another class was made or deleted
   * beside it, a backup merged — so nothing in it changed: when the same
   * class comes back, the name typed for a plan never saved and the notice
   * that the class list changed since the last mix stay.
   */
  keepOpenClass?: boolean;
  /**
   * What is on screen no longer stands for a stored class — it was replaced
   * or deleted — so a load that fails may not leave it there: no class is
   * open then (`classLoadStatus`). Otherwise it stays as it is.
   */
  openClassGone?: boolean;
}

export interface ClassDataPersistenceReturn {
  /**
   * Reload current class data from storage. Rejects when it cannot be read;
   * nothing stored is touched and nothing empty is put on screen for it.
   */
  reloadCurrentClassData: (options?: ReloadClassDataOptions) => Promise<{
    /** The class open after the reload, or null without one. */
    classId: string | null;
    currentSeating: SeatingArrangement;
    circleLayout: CircleLayout | null;
    lockedPositions: LockedPositions;
    planName: string;
  }>;
}

export interface LoadedSnapshot {
  classCollectionResult: {
    success: boolean;
    data?: { activeClassId?: string | null; classes?: Array<{ id: string }> };
    error?: unknown;
  };
  activeClassSnapshotResult: {
    success: boolean;
    data?: {
      currentSeating?: SeatingArrangement;
      circleLayout?: CircleLayout | null;
      lockedPositions?: LockedPositions;
      seatingHistory?: SavedPlan[];
      activePlanId?: string | null;
      students?: Student[];
      mixHistory?: MixResult[];
      mixSettings?: MixSettings | null;
      classroomScene?: ClassroomScene | null;
      rooms?: RoomRecord[];
      activeRoomId?: string | null;
    };
    error?: { type?: string; message?: string };
  };
}

/**
 * Why a load could not read what is stored, or null when it could. No class
 * open is a state, not a fault (`NO_ACTIVE_CLASS`).
 */
export function readErrorOf(snapshot: LoadedSnapshot): unknown {
  const { classCollectionResult, activeClassSnapshotResult } = snapshot;
  if (!classCollectionResult.success) {
    return classCollectionResult.error ?? new Error('unknown');
  }
  if (
    !activeClassSnapshotResult.success &&
    activeClassSnapshotResult.error?.type !==
      RepositoryErrorType.NO_ACTIVE_CLASS
  ) {
    return activeClassSnapshotResult.error ?? new Error('unknown');
  }
  return null;
}

/**
 * Hook for auto-persisting class data and managing class data lifecycle.
 *
 * @param state - Current class data state
 * @param queue - Persist queue operations
 * @param fetchPersistedState - Function to fetch persisted state
 * @param applyPersistedState - Function to apply loaded state
 * @param isRestoringRef - Ref indicating if restore is in progress
 * @param handleLoadFailure - Called when what is stored could not be read
 * @returns Class data persistence operations
 */
export function useClassDataPersistence(
  state: ClassDataState,
  queue: PersistQueueReturn,
  fetchPersistedState: () => Promise<LoadedSnapshot>,
  applyPersistedState: (
    snapshot: LoadedSnapshot,
    options?: { keepOpenClass?: boolean },
  ) => void,
  isRestoringRef: MutableRefObject<boolean>,
  handleLoadFailure: (options: { openClassGone: boolean }) => void,
): ClassDataPersistenceReturn {
  const {
    students,
    seatingHistory,
    mixHistory,
    currentSeating,
    lockedPositions,
    mixSettings,
    classroomScene,
    circleLayout,
    activePlanId,
    rooms,
    activeRoomId,
    activeClassId,
    hasActiveClass,
  } = state;

  const { queuePersist, flushPersistQueue, clearQueue } = queue;

  // Clear queue when class changes to prevent cross-contamination
  useEffect(() => {
    // CRITICAL: Clear both queue and snapshot when class changes
    // to prevent old class data from being written to new class
    clearQueue();
  }, [activeClassId, clearQueue]);

  // An active class means the user owns data that must survive the browser's
  // eviction sweep — this is the first moment where asking for a persistence
  // grant is justified (and, in Firefox, worth a permission prompt). The call
  // is idempotent per page load, so the repeated renders here cost nothing.
  useEffect(() => {
    if (!hasActiveClass) return;
    ensureStoragePersistence().catch((error: unknown) => {
      logError(
        'Failed to ensure storage persistence',
        { error },
        'useClassDataPersistence',
      );
    });
  }, [hasActiveClass]);

  // Create a memoized snapshot of all persistable data for efficient comparison
  const persistableData = useMemo(
    () => ({
      students,
      seatingHistory,
      mixHistory,
      currentSeating,
      lockedPositions,
      mixSettings,
      classroomScene,
      circleLayout,
      activePlanId,
      rooms,
      activeRoomId,
    }),
    [
      students,
      seatingHistory,
      mixHistory,
      currentSeating,
      lockedPositions,
      mixSettings,
      classroomScene,
      circleLayout,
      activePlanId,
      rooms,
      activeRoomId,
    ],
  );

  // Track previous data for comparison
  const previousDataRef = useRef<typeof persistableData | null>(null);

  // Single consolidated effect for auto-persisting all data types
  // This replaces 10 separate useEffects with a single one that:
  // 1. Compares current data with previous data
  // 2. Queues only changed keys for persistence
  // 3. Batches multiple changes into a single flush cycle
  useEffect(() => {
    if (!hasActiveClass) return;

    const previousData = previousDataRef.current;
    previousDataRef.current = persistableData;

    // Skip on initial mount - no previous data to compare
    if (!previousData) return;

    // Queue only keys where data has actually changed
    (
      Object.keys(persistableData) as Array<keyof typeof persistableData>
    ).forEach((key) => {
      const currentValue = persistableData[key];
      const previousValue = previousData[key];
      // Use Object.is for accurate comparison (handles NaN, -0, etc.)
      if (!Object.is(currentValue, previousValue)) {
        // Type assertion is safe because key is from persistableData keys
        queuePersist(
          key as PersistKey,
          currentValue as PersistPayloadMap[PersistKey],
        );
      }
    });
  }, [hasActiveClass, queuePersist, persistableData]);

  const reloadCurrentClassData = useCallback(
    async (options?: ReloadClassDataOptions) => {
      try {
        // Flush any pending persist operations before loading new class data
        // to prevent data loss during class switches
        if (!options?.discardPending) {
          await flushPersistQueue();
        } else {
          clearQueue();
        }

        const snapshot = await fetchPersistedState();
        const loadError = readErrorOf(snapshot);
        if (loadError) {
          handleLoadFailure({
            openClassGone:
              options?.openClassGone === true ||
              options?.discardPending === true,
          });
          throw new Error('The open class could not be read', {
            cause: loadError,
          });
        }

        // CRITICAL: Clear queue again after flush to prevent any jobs
        // that were added during flush from being written. Only now: a class
        // that stays open because the read failed keeps what is still queued.
        clearQueue();
        applyPersistedState(snapshot, {
          keepOpenClass: options?.keepOpenClass,
        });
        const activeSnapshot = snapshot.activeClassSnapshotResult.success
          ? snapshot.activeClassSnapshotResult.data
          : null;
        return {
          classId: snapshot.classCollectionResult.success
            ? (snapshot.classCollectionResult.data?.activeClassId ?? null)
            : null,
          currentSeating: activeSnapshot?.currentSeating ?? [],
          circleLayout: activeSnapshot?.circleLayout ?? null,
          lockedPositions: activeSnapshot?.lockedPositions ?? {},
          planName:
            activeSnapshot?.seatingHistory?.find(
              (p) => p.id === activeSnapshot.activePlanId,
            )?.name ?? '',
        };
      } finally {
        // Fallback: ensure we never leave persistence locked if loading fails
        if (isRestoringRef.current) {
          setTimeout(() => {
            isRestoringRef.current = false;
          }, 0);
        }
      }
    },
    [
      applyPersistedState,
      clearQueue,
      fetchPersistedState,
      flushPersistQueue,
      handleLoadFailure,
      isRestoringRef,
    ],
  );

  return {
    reloadCurrentClassData,
  };
}
