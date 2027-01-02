// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * @internal
 * Everything stored at once: the backup's JSON, a restore or a merge of one,
 * and "Alle Daten löschen". Used by useSeatingPersistence, which hands in the
 * persist queue, its restore gate and the reload of the open class — the
 * same objects it works with itself, so a restore holds its queue shut.
 */
import { useCallback, type MutableRefObject } from 'react';
import {
  DEFAULT_ACTIVE_CLASS,
  type ClassCollectionState,
  type ClassroomTemplate,
} from '@/types';
import type { CircleLayout, CircleExportData } from '@/types/Circle';
import { logError, showToast, TOAST_MESSAGES } from '@/utils';
import type { ISeatingPlanRepository } from '@/repositories';
import { BackupExportError } from '@/utils/validation/backupLimits';
import type { SeatingState } from '../useSeatingState';
import type { PersistQueueReturn } from './usePersistQueue';
import type { ClassDataPersistenceReturn } from './useClassDataPersistence';

// Backup export and import and the full data wipe run only on request. Loading
// their module then keeps it — and the backup validators it imports — out of
// the initial bundle. Each caller loads it before touching any data, so a
// failed load cannot leave a wipe or an import half done.
const loadDataBackup = () => import('@/services/backup/dataBackup');

type AllDataActionsDeps = {
  repository: ISeatingPlanRepository;
  queue: PersistQueueReturn;
  /** The gate that keeps the queue from writing while a restore lands. */
  isRestoringRef: MutableRefObject<boolean>;
  reloadCurrentClassData: ClassDataPersistenceReturn['reloadCurrentClassData'];
};

export function useAllDataActions(
  state: SeatingState,
  {
    repository,
    queue,
    isRestoringRef,
    reloadCurrentClassData,
  }: AllDataActionsDeps,
) {
  const {
    studentState: { students, setStudents },
    historyState: {
      seatingHistory,
      mixHistory,
      setSeatingHistory,
      setMixHistory,
    },
    planState: { setCurrentSeating, setActivePlanId, setPlanName },
    algorithmState: {
      lockedPositions,
      mixSettings,
      setLockedPositions,
      setMixSettings,
    },
    sceneState: { classroomScene, setClassroomScene },
    roomState: { setRooms, setActiveRoomId },
    classState: { setClassSummaries, setActiveClass },
  } = state;

  const exportAllAsJson = useCallback(async () => {
    const { exportAllAsJson: exportAllAsJsonUtil } = await loadDataBackup();
    // The backup reads the classes from storage: the open class's last edits,
    // still waiting for an idle moment, are written first.
    await queue.flushPersistQueue();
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

    // Without the classes or the templates the file would pass for a backup
    // and hold no more than the open class.
    if (!classCollectionResult.success || !templatesResult.success) {
      logError(
        'Export refused: the classes or templates cannot be read',
        { classes: classCollectionResult, templates: templatesResult },
        'useSeatingPersistence',
      );
      throw new BackupExportError('unreadable');
    }
    const circlesRead =
      circleLayoutResult.success && circleLayoutsResult.success;
    if (!circlesRead) {
      logError(
        'Failed to load the circles for export',
        { current: circleLayoutResult, saved: circleLayoutsResult },
        'useSeatingPersistence',
      );
    }

    return exportAllAsJsonUtil(
      {
        students,
        seatingHistory,
        classroomScene,
        mixHistory,
        mixSettings,
        lockedPositions,
        circleLayouts: circleLayoutsResult.success
          ? circleLayoutsResult.data
          : [],
        currentCircleLayout: circleLayoutResult.success
          ? circleLayoutResult.data
          : null,
        classCollection: classCollectionResult.data,
        missing: circlesRead ? [] : ['circles'],
      },
      async () => templatesResult.data,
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

      // Throws as the classes do: an import that lost the templates is none.
      const persistTemplates = async (templates: ClassroomTemplate[]) => {
        const result = await repository.saveTemplates(templates);
        if (!result.success) {
          logError(
            'Failed to save templates during import',
            { error: result.error },
            'useSeatingPersistence',
          );
          throw new Error(result.error.message);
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
      isRestoringRef,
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

  return { exportAllAsJson, importAllFromJson, clearAllData };
}
