// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * @internal
 * Internal hook used by useSeatingGenerator. Do not import directly.
 * Use SeatingPlanGeneratorProvider context hooks instead.
 */
import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { tryWriteValue } from '@/repositories/idbClient';
import {
  DEFAULT_ACTIVE_CLASS,
  type ActiveClassState,
  type ClassCollectionState,
  type ClassroomScene,
  type ClassroomTemplate,
  type ClassRecord,
  type LockedPositions,
  type MixSettings,
  type SaveTemplateError,
  type SaveTemplateResult,
  type SavedPlan,
  type SaveSeatingPlanOptions,
  type SeatingArrangement,
} from '@/types';
import type { CircleLayout, CircleExportData } from '@/types/Circle';
import {
  DEFAULT_CLASSROOM_SCENE,
  DEFAULT_CLASS_MIX_SETTINGS,
  errorHandlers,
  logError,
  logDebug,
  logWarn,
  generateId,
  showToast,
  TOAST_MESSAGES,
  stableStringify,
  migrateStoredMixSettings,
  toIsoDate,
  uniqueName,
  MAX_NAME_LENGTH,
  syncSeatingWithStudents,
  createTimestampPlanName,
} from '@/utils';
import { RepositoryErrorType, type ActiveClassSnapshot } from '@/repositories';
import type { SeatingState } from './useSeatingState';
import { DB_KEYS } from '@/utils/data/storageKeys';
import { APP_DATA_VERSION } from '@/utils/data/indexedDb';
import {
  namesTakenBySave,
  resolvePlanSlot,
  upsertPlan,
} from '@/utils/data/planNormalization';
import { fittingLocks } from '@/utils/data/classRooms';
import {
  buildStudentsCsvFilename,
  exportStudentsToCsv,
} from '@/utils/csv/csvExport';
import { useSeatingRepository } from './useSeatingRepository';
import { useDownloadFile } from './useDownloadFile';
import { summarizeClass } from '@/utils/data/classCollection';
import { sweepOrphanPhotos } from '@/repositories/studentPhotoStore';
import { sweepOrphanNameGameStats } from '@/repositories/nameGameStatsStore';
import { sweepOrphanDuties } from '@/repositories/dutyStore';
import {
  backfillPlanUsage,
  recordPlanUsage,
  sweepOrphanPlanUsage,
} from '@/repositories/planUsageStore';
import {
  usePersistErrorHandling,
  usePersistQueue,
  useClassDataPersistence,
  type LoadedSnapshot,
} from './persistence';

// Backup export and import and the full data wipe run only on request. Loading
// their module then keeps it — and the backup validators it imports — out of
// the initial bundle. Each caller loads it before touching any data, so a
// failed load cannot leave a wipe or an import half done.
const loadDataBackup = () => import('@/services/backup/dataBackup');

/**
 * Persist seating data to IndexedDB and provide load/save utilities.
 * @param state Shared seating state
 */

/** What opening a saved plan put on screen. */
export type OpenedPlan = {
  seating: SeatingArrangement;
  locks: LockedPositions;
};

export function useSeatingPersistence(state: SeatingState) {
  const {
    studentState: { students, setStudents, acknowledgeStudentUpdates },
    historyState: {
      seatingHistory,
      mixHistory,
      setSeatingHistory,
      setMixHistory,
    },
    planState: {
      currentSeating,
      setCurrentSeating,
      activePlanId,
      setActivePlanId,
      setPlanName,
    },
    algorithmState: {
      lockedPositions,
      mixSettings,
      setLockedPositions,
      setMixSettings,
    },
    sceneState: {
      classroomScene,
      circleLayout,
      setClassroomScene,
      setCircleLayout,
    },
    roomState: { rooms, setRooms, activeRoomId, setActiveRoomId },
    classState: { activeClass, setClassSummaries, setActiveClass },
  } = state;

  const hasActiveClass = Boolean(activeClass.id);

  const repository = useSeatingRepository();

  // Shared refs for persistence control
  const isRestoringRef = useRef(false);
  const activeClassIdRef = useRef<string | null>(activeClass.id);

  // Sync activeClassIdRef when activeClass changes (in effect, not during render)
  useEffect(() => {
    activeClassIdRef.current = activeClass.id;
  }, [activeClass.id]);

  // Use extracted error handling hook
  const errorHandling = usePersistErrorHandling(hasActiveClass);

  // Use extracted queue management hook
  const queue = usePersistQueue(
    repository,
    errorHandling,
    activeClassIdRef,
    isRestoringRef,
  );
  const { flushSoon } = queue;

  const mapActiveClass = useCallback(
    (record?: ClassRecord | null): ActiveClassState => {
      if (!record) {
        return DEFAULT_ACTIVE_CLASS;
      }
      return {
        id: record.id,
        name: record.name,
        label: record.label,
        notes: record.notes,
        lastUsedAt: record.lastUsedAt,
        createdAt: record.createdAt,
        markersReviewedAt: record.markersReviewedAt,
      };
    },
    [],
  );

  const applyClassCollection = useCallback(
    (collection: ClassCollectionState | null) => {
      if (!collection) {
        setClassSummaries([]);
        setActiveClass(DEFAULT_ACTIVE_CLASS);
        return;
      }

      setClassSummaries(
        collection.classes.map((entry) => summarizeClass(entry)),
      );
      const activeRecord =
        collection.classes.find(
          (entry) => entry.id === collection.activeClassId,
        ) ?? collection.classes[0];
      setActiveClass(mapActiveClass(activeRecord));
    },
    [mapActiveClass, setActiveClass, setClassSummaries],
  );

  // Remove photos, name-game stats, plan usage records and duties whose
  // student or class no longer exists (e.g. after a class was deleted). Only
  // at start-up: a reload later on — a class made or deleted in "Bibliothek",
  // a backup merged — keeps the open class's undo history, and a student it
  // can bring back is in no class until then; its photo waits in the photo
  // trash (`studentPhotoTrash`), which this sweep would pass over.
  // Fire-and-forget; failures are handled internally.
  const sweepOrphans = useCallback((collection: ClassCollectionState) => {
    const knownStudentIds = new Set<string>();
    // Per class, ids and names alike: pair keys written before students
    // carried ids fall back to the name.
    const studentIdsByClass = new Map<string, Set<string>>();
    for (const entry of collection.classes) {
      const perClass = new Set<string>();
      for (const student of entry.students ?? []) {
        knownStudentIds.add(student.id);
        perClass.add(student.id);
        if (student.name) perClass.add(student.name);
      }
      studentIdsByClass.set(entry.id, perClass);
    }
    void sweepOrphanPhotos(knownStudentIds);
    void sweepOrphanNameGameStats(knownStudentIds);
    void sweepOrphanPlanUsage(studentIdsByClass);
    void sweepOrphanDuties(studentIdsByClass);
  }, []);

  const fetchPersistedState = useCallback(async (): Promise<LoadedSnapshot> => {
    const [classCollectionResult, activeClassSnapshotResult] =
      await Promise.all([
        repository.loadClassCollection(),
        repository.loadActiveClassSnapshot(),
      ]);

    // Only a stamp: the classes were read already, so a write that fails (a
    // full disk) must not keep them from loading.
    const stamped = await tryWriteValue(DB_KEYS.version, APP_DATA_VERSION);
    if (!stamped.success) {
      logWarn(
        'Failed to stamp the data version',
        { error: stamped.error },
        'useSeatingPersistence',
      );
    }

    return {
      classCollectionResult,
      activeClassSnapshotResult,
    };
  }, [repository]);

  const applyPersistedState = useCallback(
    (snapshot: LoadedSnapshot, options?: { keepOpenClass?: boolean }) => {
      const { classCollectionResult, activeClassSnapshotResult } = snapshot;

      const nextActiveClassId =
        classCollectionResult.success &&
        classCollectionResult.data?.activeClassId
          ? classCollectionResult.data.activeClassId
          : classCollectionResult.success &&
              (classCollectionResult.data as ClassCollectionState)?.classes
                ?.length > 0
            ? ((classCollectionResult.data as ClassCollectionState).classes[0]
                ?.id ?? null)
            : null;

      // The class on screen read back as it was written: what is not stored
      // with it — the name of a plan never saved, the pending notice — stays.
      const keepsOpenClass =
        options?.keepOpenClass === true &&
        nextActiveClassId !== null &&
        nextActiveClassId === activeClassIdRef.current;

      isRestoringRef.current = true;
      if (nextActiveClassId) {
        activeClassIdRef.current = nextActiveClassId;
      }

      // Seed the plan usage record from plans saved before the signals existed.
      // It runs here, where the class id and the plans come from the same load,
      // so it can never seed another class's bucket.
      if (nextActiveClassId && activeClassSnapshotResult.success) {
        const snapshotPlans =
          (activeClassSnapshotResult.data as ActiveClassSnapshot)
            .seatingHistory ?? [];
        if (snapshotPlans.length > 0) {
          backfillPlanUsage(nextActiveClassId, snapshotPlans).catch((error) => {
            logError(
              'Failed to backfill plan usage',
              { error },
              'useSeatingPersistence',
            );
          });
        }
      }

      if (!classCollectionResult.success) {
        logError(
          'Failed to load class collection',
          { error: classCollectionResult.error },
          'useSeatingPersistence',
        );
      }

      if (!activeClassSnapshotResult.success) {
        // No class open is the first visit, not a fault (`NO_ACTIVE_CLASS`).
        const { error } = activeClassSnapshotResult;
        const logger =
          error?.type === RepositoryErrorType.NO_ACTIVE_CLASS
            ? logDebug
            : logError;
        logger(
          'Failed to load active class snapshot from repository',
          { error },
          'useSeatingPersistence',
        );
      }

      // CRITICAL: Increment persist versions to invalidate any queued jobs
      // This prevents old jobs from overwriting the new data we're about to load
      queue.incrementAllVersions();

      // One synchronous render for the whole class. Students, plans and room
      // live in Zustand stores, which React renders right away even inside a
      // transition, while seating, locks and the class id are React state. A
      // transition split the two: the effect that syncs the seating to the new
      // students dispatched behind the pending update, React rebased it into a
      // fresh array on every render, and effects watching the seating kept the
      // loop going — the tab froze and the class id never arrived.
      // Only ever called after an await, so never during a render or an effect.
      flushSync(() => {
        const applyMixSettings = (next: MixSettings | null) => {
          const resolved = next
            ? migrateStoredMixSettings(next)
            : DEFAULT_CLASS_MIX_SETTINGS;
          setMixSettings((prev) => {
            if (stableStringify(prev) === stableStringify(resolved)) {
              return prev;
            }
            return resolved;
          });
        };

        const applyClassroomScene = (next: ClassroomScene | null) => {
          const resolved = next ?? DEFAULT_CLASSROOM_SCENE;
          setClassroomScene((prev) => {
            if (stableStringify(prev) === stableStringify(resolved)) {
              return prev;
            }
            return resolved;
          });
        };

        // IMPORTANT: Set class data BEFORE updating activeClass.
        // If we update activeClass first, the queuePersist effects will trigger
        // with the new classId but old data, causing cross-contamination.
        if (activeClassSnapshotResult.success) {
          const data = activeClassSnapshotResult.data as ActiveClassSnapshot;
          const {
            students: snapshotStudents = [],
            seatingHistory: snapshotSeatingHistory = [],
            mixHistory: snapshotMixHistory = [],
            currentSeating: snapshotCurrentSeating = [],
            lockedPositions: snapshotLockedPositions = {},
            mixSettings: snapshotMixSettings = null,
            classroomScene: snapshotClassroomScene = null,
            circleLayout: snapshotCircleLayout = null,
            activePlanId: snapshotActivePlanId = null,
            rooms: snapshotRooms = [],
            activeRoomId: snapshotActiveRoomId = null,
          } = data;

          // Only update state if content actually changed to prevent infinite loops
          // caused by effect dependencies triggering redundant saves/reloads.
          setStudents((prev) => {
            if (stableStringify(prev) === stableStringify(snapshotStudents))
              return prev;
            return snapshotStudents;
          });

          setSeatingHistory((prev) => {
            if (
              stableStringify(prev) === stableStringify(snapshotSeatingHistory)
            )
              return prev;
            return snapshotSeatingHistory;
          });

          setMixHistory((prev) => {
            if (stableStringify(prev) === stableStringify(snapshotMixHistory))
              return prev;
            return snapshotMixHistory;
          });

          setCurrentSeating((prev) => {
            if (
              stableStringify(prev) === stableStringify(snapshotCurrentSeating)
            )
              return prev;
            return snapshotCurrentSeating;
          });

          setLockedPositions((prev) => {
            if (
              stableStringify(prev) === stableStringify(snapshotLockedPositions)
            )
              return prev;
            return snapshotLockedPositions;
          });

          applyMixSettings(snapshotMixSettings);
          applyClassroomScene(snapshotClassroomScene);

          setCircleLayout((prev) => {
            const next = snapshotCircleLayout ?? null;
            if (stableStringify(prev) === stableStringify(next)) return prev;
            return next;
          });

          setActivePlanId((prev) => {
            const next = snapshotActivePlanId ?? null;
            if (prev === next) return prev;
            return next;
          });

          setRooms((prev) => {
            if (stableStringify(prev) === stableStringify(snapshotRooms))
              return prev;
            return snapshotRooms;
          });

          setActiveRoomId((prev) => {
            const next = snapshotActiveRoomId ?? null;
            if (prev === next) return prev;
            return next;
          });

          const nextPlanName =
            snapshotActivePlanId !== null
              ? (snapshotSeatingHistory.find(
                  (plan) => plan.id === snapshotActivePlanId,
                )?.name ?? '')
              : '';
          if (!keepsOpenClass) {
            setPlanName((prev) => {
              if (prev === nextPlanName) return prev;
              return nextPlanName;
            });
          }
        } else {
          // Fallback to safe empty state when no active class snapshot is available
          setStudents([]);
          setSeatingHistory([]);
          setMixHistory([]);
          setCurrentSeating([]);
          setLockedPositions({});
          applyMixSettings(null);
          applyClassroomScene(null);
          setCircleLayout(null);
          setActivePlanId(null);
          setRooms([]);
          setActiveRoomId(null);
          setPlanName('');
        }

        // Update activeClass and classSummaries AFTER setting all class data.
        // This ensures queuePersist effects triggered by activeClass change
        // will have the correct new data already in the stores.
        if (classCollectionResult.success) {
          applyClassCollection(
            classCollectionResult.data as ClassCollectionState,
          );
        }

        if (!keepsOpenClass) {
          acknowledgeStudentUpdates();
        }
      });

      // Deactivate restore gate after the first post-render tick so queuePersist
      // effects don't write during hydration and only resume after state is stable.
      setTimeout(() => {
        if (nextActiveClassId) {
          activeClassIdRef.current = nextActiveClassId;
        }
        isRestoringRef.current = false;
      }, 0);
    },
    [
      applyClassCollection,
      acknowledgeStudentUpdates,
      setStudents,
      setSeatingHistory,
      setMixHistory,
      setLockedPositions,
      setMixSettings,
      setClassroomScene,
      setCurrentSeating,
      setCircleLayout,
      setActivePlanId,
      setRooms,
      setActiveRoomId,
      setPlanName,
      queue,
    ],
  );

  // Load persisted data on mount using Repository Pattern
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Opening the app opens its class: "Zuletzt geöffnet" counts it, not
        // only a switch to another class. Before the read, so it shows.
        const marked = await repository.markOpenClassOpened();
        if (
          !marked.success &&
          marked.error.type !== RepositoryErrorType.NOT_FOUND
        ) {
          logWarn(
            'Failed to mark the open class as opened',
            { error: marked.error },
            'useSeatingPersistence',
          );
        }
        if (cancelled) return;
        const snapshot = await fetchPersistedState();
        if (cancelled) return;
        applyPersistedState(snapshot);
        if (snapshot.classCollectionResult.success) {
          sweepOrphans(
            snapshot.classCollectionResult.data as ClassCollectionState,
          );
        }
      } catch (e) {
        logError(
          'Repository load failed',
          { error: e },
          'useSeatingPersistence',
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPersistedState, fetchPersistedState, repository, sweepOrphans]);

  // Use extracted class data persistence hook for auto-persist effects
  const { reloadCurrentClassData } = useClassDataPersistence(
    {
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
      activeClassId: activeClass.id,
      hasActiveClass,
    },
    queue,
    fetchPersistedState,
    applyPersistedState,
    isRestoringRef,
  );

  const saveSeatingPlan = useCallback(
    (
      name: string,
      scene: ClassroomScene,
      circleLayoutArg?: CircleLayout | null,
      options?: SaveSeatingPlanOptions,
    ): boolean => {
      const trimmed = name.trim();
      if (!trimmed || currentSeating.length === 0) return false;

      // A silent auto-save recycles the previous one so leaving step 3
      // repeatedly cannot bury the real plans under timestamped entries.
      const autoSave = options?.autoSave === true;
      const slot = resolvePlanSlot({
        history: seatingHistory,
        activePlanId,
        name: trimmed,
        autoSave,
        rename: options?.rename === true,
        roomId: activeRoomId,
      });
      if (!slot) return false;

      const base: SavedPlan = {
        id: slot.planId,
        name: trimmed,
        // The room the plan was made in (decision 0024). Without an open room
        // — never once a class is read — the next read places it.
        ...(activeRoomId && { roomId: activeRoomId }),
        // ISO 8601, formatted for display via `formatStoredDate`. Plans saved
        // before this change hold a German display string and keep rendering
        // as-is — see the legacy branch in `formatStoredDate`.
        date: toIsoDate(),
        seating: currentSeating,
        scene,
        locks: lockedPositions,
        ...(circleLayoutArg && { circleLayout: circleLayoutArg }),
        // Omitted on explicit saves, which promotes an auto-save entry to a
        // regular plan.
        ...(autoSave && { autoSaved: true as const }),
      };

      setSeatingHistory((prev) => upsertPlan(prev, base));

      // Naming a plan is a deliberate act — unlike the silent auto-save that
      // fires whenever step 3 is left — so it counts as a usage signal.
      if (!autoSave) {
        recordPlanUsage(activeClass.id, currentSeating, scene, 'saved').catch(
          (error) => {
            logError(
              'Failed to record plan usage signal',
              { error, source: 'saved' },
              'useSeatingPersistence',
            );
          },
        );
      }

      setActivePlanId(base.id);
      setPlanName(trimmed);
      // What the screen now calls saved is written at once, not when the
      // browser is idle: a reload a moment later lost it (H5 of the review
      // of 2026-11-28).
      flushSoon();
      return true;
    },
    [
      currentSeating,
      lockedPositions,
      seatingHistory,
      activePlanId,
      activeRoomId,
      activeClass.id,
      setSeatingHistory,
      setActivePlanId,
      setPlanName,
      flushSoon,
    ],
  );

  /**
   * A name for a plan the teacher did not name: the date and the minute, a
   * copy's "(2)" where another plan of the class has it already, so the
   * save is never refused for its name (`resolvePlanSlot`).
   */
  const generatePlanName = useCallback(
    (options?: { autoSave?: boolean }): string =>
      createTimestampPlanName(
        new Date(),
        namesTakenBySave({
          history: seatingHistory,
          activePlanId,
          autoSave: options?.autoSave === true,
          roomId: activeRoomId,
        }),
      ),
    [seatingHistory, activePlanId, activeRoomId],
  );

  // The plan as the class is now: a student renamed since sits there under
  // the new name, one who left leaves the seat empty — as opening a plan of
  // another room has it (`useRoomManagement`). Returns what went on screen.
  const loadSeatingPlan = useCallback(
    (plan: SavedPlan): OpenedPlan | null => {
      if (!plan || !plan.seating) return null;
      const seating = syncSeatingWithStudents(plan.seating, students);
      const ids = new Set(students.map((s) => s.id));
      const locks = fittingLocks(plan.locks ?? {}, seating, ids);
      setCurrentSeating(seating);
      setLockedPositions(locks);
      setPlanName(plan.name);
      setActivePlanId(plan.id);
      return { seating, locks };
    },
    [
      students,
      setCurrentSeating,
      setLockedPositions,
      setPlanName,
      setActivePlanId,
    ],
  );

  const deleteSeatingPlan = useCallback(
    (id: string) => {
      setSeatingHistory((prev) => prev.filter((p) => p.id !== id));
      if (activePlanId === id) {
        setActivePlanId(null);
        setPlanName('');
      }
      // A room left with this plan open keeps its state, without the plan.
      setRooms((prev) =>
        prev.some((room) => room.parked?.activePlanId === id)
          ? prev.map((room) =>
              room.parked?.activePlanId === id
                ? { ...room, parked: { ...room.parked, activePlanId: null } }
                : room,
            )
          : prev,
      );
    },
    [activePlanId, setSeatingHistory, setActivePlanId, setPlanName, setRooms],
  );

  // Replacing the room as a whole — a template loaded, the room set up anew —
  // makes what is on screen a different plan, often the same class in another
  // room (a lab, a gym). Let go of the open one, name and all, so no save, the
  // one before export and present included, writes the new room over it: a
  // save then starts a new entry, and a name that stayed would be refused as
  // taken. Returns the plan let go of, so the room's undo can bring the link
  // back with the tables (`restoreOpenPlan`) — without it, the exits saved the
  // old tables as a second plan beside the first.
  const releaseOpenPlan = useCallback((): string | null => {
    if (activePlanId === null) return null;
    setActivePlanId(null);
    setPlanName('');
    return activePlanId;
  }, [activePlanId, setActivePlanId, setPlanName]);

  // Opens the link to a saved plan again — under the name it carries now —
  // as long as the plan still exists.
  const restoreOpenPlan = useCallback(
    (id: string) => {
      const plan = seatingHistory.find((entry) => entry.id === id);
      if (!plan) return;
      setActivePlanId(id);
      setPlanName(plan.name);
    },
    [seatingHistory, setActivePlanId, setPlanName],
  );

  // A copy of a saved plan beside it, under a free name ("September (2)"),
  // dated today; the open plan stays the one that was open.
  const duplicateSeatingPlan = useCallback(
    (id: string): SavedPlan | null => {
      const plan = seatingHistory.find((entry) => entry.id === id);
      if (!plan) return null;
      const copy: SavedPlan = {
        ...plan,
        id: generateId(),
        name: uniqueName(
          plan.name,
          seatingHistory.map((entry) => entry.name),
          MAX_NAME_LENGTH,
        ),
        date: toIsoDate(),
      };
      delete copy.autoSaved;
      setSeatingHistory((prev) => [...prev, copy]);
      return copy;
    },
    [seatingHistory, setSeatingHistory],
  );

  const renameSeatingPlan = useCallback(
    (id: string, name: string): boolean => {
      const trimmed = (name ?? '').trim();
      if (!trimmed) return false;
      const exists = seatingHistory.some(
        (p) => p.name === trimmed && p.id !== id,
      );
      if (exists) return false;
      setSeatingHistory((prev) =>
        prev.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
      );
      if (activePlanId === id) setPlanName(trimmed);
      return true;
    },
    [seatingHistory, activePlanId, setSeatingHistory, setPlanName],
  );

  const exportAllAsJson = useCallback(async () => {
    const { exportAllAsJson: exportAllAsJsonUtil } = await loadDataBackup();
    // The backup reads the classes from storage: the open class's last edits,
    // still waiting for an idle moment, are written first.
    await queue.flushPersistQueue();
    // Load circle data and templates from storage using repository
    let currentCircleLayout: CircleLayout | null = null;
    let circleLayouts: CircleExportData[] = [];
    let templates: ClassroomTemplate[] = [];
    let classCollection: ClassCollectionState | null = null;

    const [
      circleLayoutResult,
      circleLayoutsResult,
      templatesResult,
      classCollectionResult,
    ] = await Promise.all([
      repository.loadCurrentCircleLayout(),
      repository.loadCircleLayouts(),
      repository.loadTemplates(),
      repository.loadClassCollection(),
    ]);

    if (circleLayoutResult.success) {
      currentCircleLayout = circleLayoutResult.data;
    } else {
      logError(
        'Failed to load circle layout for export',
        { error: circleLayoutResult.error },
        'useSeatingPersistence',
      );
    }

    if (circleLayoutsResult.success) {
      circleLayouts = circleLayoutsResult.data;
    } else {
      logError(
        'Failed to load circle layouts for export',
        { error: circleLayoutsResult.error },
        'useSeatingPersistence',
      );
    }

    if (templatesResult.success) {
      templates = templatesResult.data;
    } else {
      logError(
        'Failed to load templates for export',
        { error: templatesResult.error },
        'useSeatingPersistence',
      );
    }

    if (classCollectionResult.success) {
      classCollection = classCollectionResult.data;
    } else {
      logError(
        'Failed to load class collection for export',
        { error: classCollectionResult.error },
        'useSeatingPersistence',
      );
    }

    // Create loadTemplate function for exportAllAsJsonUtil
    const loadTemplate = async () => templates;

    return exportAllAsJsonUtil(
      {
        students,
        seatingHistory,
        classroomScene,
        mixHistory,
        mixSettings,
        lockedPositions,
        circleLayouts,
        currentCircleLayout,
        classCollection,
      },
      loadTemplate,
    );
  }, [
    queue,
    repository,
    students,
    seatingHistory,
    mixHistory,
    classroomScene,
    mixSettings,
    lockedPositions,
  ]);

  const importAllFromJson = useCallback(
    async (json: string, opts?: { merge?: boolean }) => {
      const { importAllFromJson: importAllFromJsonUtil } =
        await loadDataBackup();

      // Replacing puts the backup in place of everything stored. What the
      // open class still has queued is written first, where it belongs. Then
      // the restore gate holds the queue shut: the live setters below put the
      // backup's top-level class — the one open when it was made — on screen.
      // Without the gate it was queued for the class open now and written
      // into that class of the restored collection, wherever the backup held
      // it too; and the reload after the collection drops rather than writes
      // what is queued.
      const replacing = opts?.merge !== true;
      if (replacing) {
        await queue.flushPersistQueue();
        queue.incrementAllVersions();
        isRestoringRef.current = true;
      }

      // Create setter for circle layout using repository
      const persistCircleLayout = async (layout: CircleLayout | null) => {
        const result = await repository.saveCurrentCircleLayout(layout);
        if (!result.success) {
          logError(
            'Failed to save circle layout during import',
            { error: result.error },
            'useSeatingPersistence',
          );
        }
      };

      // Throws when the collection cannot be saved: the import then reports
      // a failure instead of a success that did not happen.
      const persistClassCollection = async (
        collection: ClassCollectionState,
      ) => {
        const result = await repository.saveClassCollection(collection);
        if (!result.success) {
          logError(
            'Failed to save class collection during import',
            { error: result.error },
            'useSeatingPersistence',
          );
          throw new Error(result.error.message);
        }
        await reloadCurrentClassData({
          discardPending: replacing,
          keepOpenClass: !replacing,
        });
      };

      // A merge builds on what is stored, so whatever the open class still
      // has queued is written first.
      const loadStoredClassCollection = async () => {
        await queue.flushPersistQueue();
        const result = await repository.loadClassCollection();
        return result.success ? result.data : null;
      };

      const loadStoredTemplates = async () => {
        const result = await repository.loadTemplates();
        return result.success ? result.data : null;
      };

      const persistCircleLayouts = async (layouts: CircleExportData[]) => {
        const layoutsResult = await repository.saveCircleLayouts(layouts);
        if (!layoutsResult.success) {
          logError(
            'Failed to import circle layouts',
            { error: layoutsResult.error },
            'useSeatingPersistence',
          );
          showToast('error', TOAST_MESSAGES.IMPORT_ERROR);
        }
      };

      const persistTemplates = async (templates: ClassroomTemplate[]) => {
        const result = await repository.saveTemplates(templates);
        if (!result.success) {
          logError(
            'Failed to save templates during import',
            { error: result.error },
            'useSeatingPersistence',
          );
        }
      };

      try {
        return await importAllFromJsonUtil(
          json,
          {
            setStudents,
            setSeatingHistory,
            setMixHistory,
            setLockedPositions,
            setMixSettings,
            setClassroomScene,
            setCircleLayout: persistCircleLayout,
            setCircleLayouts: persistCircleLayouts,
            setCurrentSeating,
            setPlanName,
            setActivePlanId,
            setClassCollection: persistClassCollection,
            setTemplates: persistTemplates,
            loadClassCollection: loadStoredClassCollection,
            loadTemplates: loadStoredTemplates,
          },
          opts,
        );
      } catch (error) {
        // A restore that broke off may have left the backup's class on
        // screen; what is stored is what counts.
        if (replacing) {
          await reloadCurrentClassData({ discardPending: true }).catch(
            (reloadError: unknown) => {
              logError(
                'Failed to reload the class after a failed restore',
                { error: reloadError },
                'useSeatingPersistence',
              );
            },
          );
        }
        throw error;
      } finally {
        if (replacing) {
          setTimeout(() => {
            isRestoringRef.current = false;
          }, 0);
        }
      }
    },
    [
      queue,
      repository,
      setStudents,
      setSeatingHistory,
      setMixHistory,
      setLockedPositions,
      setMixSettings,
      setClassroomScene,
      setCurrentSeating,
      setPlanName,
      setActivePlanId,
      reloadCurrentClassData,
    ],
  );

  const clearAllData = useCallback(async () => {
    const { clearAllData: clearAllDataUtil } = await loadDataBackup();
    const clearResult = await repository.clearAll();
    if (!clearResult.success) {
      logError(
        'Failed to clear stored data from repository',
        { error: clearResult.error },
        'useSeatingPersistence',
      );
      throw new Error(clearResult.error.message);
    }

    await clearAllDataUtil(
      {
        setCurrentSeating,
        setActivePlanId,
        setLockedPositions,
        setRooms,
        setActiveRoomId,
      },
      // repository.clearAll() already removed the DB_KEYS; the helper still
      // wipes the separate photo database.
      { skipIndexedDBClear: true },
    );
    setClassSummaries([]);
    setActiveClass(DEFAULT_ACTIVE_CLASS);
  }, [
    repository,
    setActivePlanId,
    setActiveClass,
    setActiveRoomId,
    setClassSummaries,
    setCurrentSeating,
    setLockedPositions,
    setRooms,
  ]);

  const downloadCsvFile = useDownloadFile({
    defaultMimeType: 'text/csv;charset=utf-8',
    logContext: 'useSeatingPersistence.downloadStudentsCsv',
    filePickerTypes: [
      {
        description: 'CSV',
        accept: { 'text/csv': ['.csv'] },
      },
    ],
  });

  const downloadStudentsCsv = useCallback(() => {
    void (async () => {
      try {
        const csv = exportStudentsToCsv(students);
        await downloadCsvFile(csv, buildStudentsCsvFilename(activeClass.name));
      } catch (e) {
        errorHandlers.exportError(e as Error, 'toast:csv.exportError');
      }
    })();
  }, [students, downloadCsvFile, activeClass.name]);

  // Template operations using repository (compatibility wrappers)
  const saveTemplate = useCallback(
    async (
      name: string,
      scene: ClassroomScene,
    ): Promise<SaveTemplateResult> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return { success: false, error: 'empty' as SaveTemplateError };
      }

      // Check for duplicates
      const templatesResult = await repository.loadTemplates();
      if (!templatesResult.success) {
        logError(
          'Failed to load templates before saving',
          { error: templatesResult.error },
          'useSeatingPersistence',
        );
        return { success: false, error: 'storage' as SaveTemplateError };
      }

      const exists = templatesResult.data.some((t) => t.name === trimmed);
      if (exists) {
        return { success: false, error: 'duplicate' as SaveTemplateError };
      }

      // Save new template
      const template: ClassroomTemplate = {
        id: Date.now(),
        name: trimmed,
        scene,
      };

      const result = await repository.saveTemplate(template);
      if (result.success) {
        return { success: true };
      }

      if (result.error.type === RepositoryErrorType.DUPLICATE_KEY) {
        return { success: false, error: 'duplicate' as SaveTemplateError };
      }

      logError(
        'Failed to save template via repository',
        { error: result.error },
        'useSeatingPersistence',
      );
      return { success: false, error: 'storage' as SaveTemplateError };
    },
    [repository],
  );

  const updateTemplate = useCallback(
    async (id: number, scene: ClassroomScene): Promise<boolean> => {
      const result = await repository.updateTemplate(id, scene);
      if (!result.success) {
        logError(
          'Failed to update template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const loadTemplate = useCallback(async (): Promise<ClassroomTemplate[]> => {
    const result = await repository.loadTemplates();
    if (!result.success) {
      logError(
        'Failed to load templates via repository',
        { error: result.error },
        'useSeatingPersistence',
      );
      return [];
    }

    return result.data;
  }, [repository]);

  const deleteTemplate = useCallback(
    async (id: number): Promise<boolean> => {
      const result = await repository.deleteTemplate(id);
      if (!result.success) {
        logError(
          'Failed to delete template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const restoreTemplate = useCallback(
    async (
      id: number,
      template: ClassroomTemplate | null,
      index: number,
    ): Promise<boolean> => {
      const result = await repository.restoreTemplate(id, template, index);
      if (!result.success) {
        logError(
          'Failed to restore template via repository',
          { error: result.error, templateId: id },
          'useSeatingPersistence',
        );
      }
      return result.success;
    },
    [repository],
  );

  const renameTemplate = useCallback(
    async (
      id: number,
      newName: string,
    ): Promise<{
      success: boolean;
      error?: 'empty' | 'duplicate' | 'storage';
    }> => {
      const trimmed = newName.trim();
      if (!trimmed) {
        return { success: false, error: 'empty' };
      }

      // Check for duplicates (excluding current template)
      const templatesResult = await repository.loadTemplates();
      if (!templatesResult.success) {
        logError(
          'Failed to load templates before rename',
          { error: templatesResult.error },
          'useSeatingPersistence',
        );
        return { success: false, error: 'storage' };
      }

      const exists = templatesResult.data.some(
        (t) => t.id !== id && t.name === trimmed,
      );
      if (exists) {
        return { success: false, error: 'duplicate' };
      }

      const result = await repository.renameTemplate(id, trimmed);
      if (result.success) {
        return { success: true };
      }

      if (result.error.type === RepositoryErrorType.DUPLICATE_KEY) {
        return { success: false, error: 'duplicate' };
      }

      logError(
        'Failed to rename template via repository',
        { error: result.error, templateId: id },
        'useSeatingPersistence',
      );
      return { success: false, error: 'storage' };
    },
    [repository],
  );

  return {
    saveSeatingPlan,
    generatePlanName,
    loadSeatingPlan,
    deleteSeatingPlan,
    releaseOpenPlan,
    restoreOpenPlan,
    duplicateSeatingPlan,
    renameSeatingPlan,
    saveTemplate,
    updateTemplate,
    loadTemplate,
    deleteTemplate,
    restoreTemplate,
    renameTemplate,
    exportAllAsJson,
    importAllFromJson,
    clearAllData,
    downloadStudentsCsv,
    reloadCurrentClassData,
  };
}
