// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import {
  writeValue as idbSet,
  deleteValues as idbDeleteAll,
} from '@/repositories/idbClient';
import { listClassRecordKeys } from '@/repositories/classStorage';
import type {
  Student,
  SavedPlan,
  ClassroomScene,
  MixSettings,
  LockedPositions,
  ClassroomTemplate,
  ExportBundle,
  SeatingArrangement,
  MixResult,
  ClassCollectionState,
} from '@/types';
import type { CircleLayout, CircleExportData } from '@/types/Circle';
import i18n from '@/i18n';
import { DB_KEYS } from '@/utils/data/storageKeys';
import { hasIndexedDB } from '@/utils/data/indexedDb';
import {
  logError,
  MAX_STUDENTS,
  migrateStoredMixSettings,
  neutralSettings,
  normalizeMixSettings,
} from '@/utils';
import { clearProjectLocalStorage } from '@/utils/data/storage';
import {
  BackupValidationError,
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  CURRENT_EXPORT_VERSION,
  parseExportBundle,
} from '@/utils/validation/backupValidation';
import {
  BackupExportError,
  type BackupExport,
  type BackupPart,
} from '@/utils/validation/backupLimits';
import { dehydrateExportBundle } from '@/utils/data/storedSeating';
import {
  resetApplicationState,
  type ApplicationStateResetHandlers,
} from '@/stores/resetApplicationState';
import {
  createClassCollection,
  createClassRecord,
  mergeClassCollections,
} from '@/utils/data/classCollection';
import {
  getPlanUsageForBackup,
  restorePlanUsage,
} from '@/repositories/planUsageStore';
import { getDutiesForBackup, restoreDuties } from '@/repositories/dutyStore';
import {
  getCardFilesForBackup,
  restoreCardFiles,
} from '@/repositories/cardFileStore';
import {
  getMixPresetsForBackup,
  restoreMixPresets,
} from '@/repositories/mixPresetStore';
import { normalizeSeatingHistory } from '@/utils/data/planNormalization';
import {
  getAllPhotos,
  setStudentPhoto,
  clearAllPhotos,
} from '@/repositories/studentPhotoStore';
import {
  clearPhotoCache,
  invalidatePhoto,
} from '@/hooks/student/studentPhotoCache';
import { clearPhotoTrash } from '@/hooks/student/studentPhotoTrash';
import {
  blobToDataUrl,
  dataUrlToBlob,
} from '@/utils/image/processStudentPhoto';

const BACKUP_LOG_SOURCE = 'dataBackup';
const BACKUP_LOG_MESSAGE = 'Normalized seating plan IDs during import/export';

const hasOwn = Object.prototype.hasOwnProperty;
const normalizeBackupSeatingHistory = (plans: SavedPlan[]): SavedPlan[] =>
  normalizeSeatingHistory(plans, {
    logSource: BACKUP_LOG_SOURCE,
    logMessage: BACKUP_LOG_MESSAGE,
  });

/**
 * The templates a merge keeps: all that are here, and those of the backup
 * neither the id nor the name of which is taken — template names are unique.
 */
function mergeTemplates(
  existing: ClassroomTemplate[],
  incoming: ClassroomTemplate[],
): ClassroomTemplate[] {
  const ids = new Set(existing.map((template) => template.id));
  const names = new Set(existing.map((template) => template.name));
  const added = incoming.filter((template) => {
    if (ids.has(template.id) || names.has(template.name)) return false;
    ids.add(template.id);
    names.add(template.name);
    return true;
  });
  return added.length > 0 ? [...existing, ...added] : existing;
}

function createLegacyClassCollection(
  data: ExportBundle,
  normalizedMixSettings: MixSettings,
): ClassCollectionState {
  const record = createClassRecord({
    // A backup from before classes holds one class without a name.
    name: i18n.t('generator:common.importedClassName'),
    students: data.students,
    seatingHistory: data.seatingHistory,
    mixHistory: data.mixHistory,
    currentSeating: [],
    lockedPositions: data.lockedPositions,
    mixSettings: normalizedMixSettings,
    classroomScene: data.classroomScene,
    circleLayout: data.currentCircleLayout ?? null,
  });
  return createClassCollection(record);
}

/**
 * Read every stored student photo and convert to base64 Data URLs for embedding
 * in a backup (export version 2). A photo that cannot be read does not fail the
 * whole export; `complete` says whether all of them came along.
 */
async function collectStudentPhotosForExport(): Promise<{
  photos: Record<string, string>;
  complete: boolean;
}> {
  const logFailure = (error: unknown) =>
    logError(
      'Failed to collect student photos for export',
      { error },
      'dataBackup',
    );
  const stored = await getAllPhotos();
  if (!stored.success) {
    logFailure(stored.error);
    // Without IndexedDB there are no photos to miss.
    return { photos: {}, complete: !hasIndexedDB() };
  }
  const photos: Record<string, string> = {};
  let complete = true;
  await Promise.all(
    [...stored.data].map(async ([id, blob]) => {
      try {
        photos[id] = await blobToDataUrl(blob);
      } catch (error) {
        logFailure(error);
        complete = false;
      }
    }),
  );
  return { photos, complete };
}

/**
 * Restore embedded student photos from a backup into the photo store.
 *
 * @param allowedIds When provided (merge import), only photos for these student
 *   ids are restored; otherwise every embedded photo is restored.
 * @returns Whether all of them are stored
 */
async function restoreStudentPhotos(
  studentPhotos: Record<string, string> | undefined,
  allowedIds?: Set<string>,
): Promise<boolean> {
  if (!studentPhotos) return true;
  const entries = Object.entries(studentPhotos).filter(
    ([id]) => !allowedIds || allowedIds.has(id),
  );
  const restored = await Promise.all(
    entries.map(async ([id, dataUrl]) => {
      try {
        const written = await setStudentPhoto(id, dataUrlToBlob(dataUrl));
        if (!written.success) {
          logError(
            'Failed to restore student photo',
            { error: written.error, id },
            'dataBackup',
          );
          return false;
        }
        invalidatePhoto(id);
        return true;
      } catch (error) {
        logError(
          'Failed to restore student photo',
          { error, id },
          'dataBackup',
        );
        return false;
      }
    }),
  );
  return restored.every(Boolean);
}

/**
 * Refuses a backup the import would refuse: it would leave the teacher
 * believing in a copy of their data that no device can read back.
 */
function assertRestorable(json: string): void {
  const sizeBytes = new TextEncoder().encode(json).length;
  if (sizeBytes > BACKUP_LIMITS.decryptedJsonBytes) {
    throw new BackupExportError('tooLarge', sizeBytes);
  }
  try {
    parseExportBundle(json);
  } catch (error) {
    logError(
      'Export refused: the import would reject the backup',
      { error },
      'dataBackup',
    );
    throw new BackupExportError('notRestorable', sizeBytes);
  }
}

/**
 * Export all stored data to a JSON string the import accepts, with what it
 * holds. A part beside the classes and templates that cannot be read is left
 * out and named in `contents.missing`.
 *
 * @throws BackupExportError when the import would refuse it
 */
export async function exportAllAsJson(
  data: {
    students: Student[];
    seatingHistory: SavedPlan[];
    mixHistory: MixResult[];
    classroomScene: ClassroomScene;
    mixSettings: MixSettings;
    lockedPositions: LockedPositions;
    circleLayouts?: CircleExportData[];
    currentCircleLayout?: CircleLayout | null;
    classCollection?: ClassCollectionState | null;
    /** What the caller could not read already. */
    missing?: readonly BackupPart[];
  },
  loadTemplate: () => Promise<ClassroomTemplate[]>,
): Promise<BackupExport> {
  try {
    const missing = new Set<BackupPart>(data.missing);
    const orMissing = <T>(part: BackupPart, value: T | null): T | undefined => {
      if (value === null) {
        missing.add(part);
        return undefined;
      }
      return value;
    };
    const normalizedSeatingHistory = normalizeBackupSeatingHistory(
      data.seatingHistory,
    );
    const { photos, complete } = await collectStudentPhotosForExport();
    if (!complete) missing.add('photos');
    const photoCount = Object.keys(photos).length;
    // Records of which plans were really in use: a backup that skipped them
    // would lose the history on a device change.
    const planUsage = orMissing('planUsage', await getPlanUsageForBackup());
    // The rounds are what makes the rotation fair; a backup without them would
    // start every class's duties from scratch on a new device.
    const duties = orMissing('duties', await getDutiesForBackup());
    // The presets belong to no class; a new device should mix as this one.
    const mixPresets = orMissing('mixPresets', await getMixPresetsForBackup());
    // The cards' own font and picture: after a move they look the same.
    const cardFiles = orMissing('cardFiles', await getCardFilesForBackup());
    const templates = await loadTemplate();
    const bundle: ExportBundle = {
      version: CURRENT_EXPORT_VERSION,
      students: data.students,
      seatingHistory: normalizedSeatingHistory,
      mixHistory: data.mixHistory,
      classroomScene: data.classroomScene,
      mixSettings: normalizeMixSettings(data.mixSettings, neutralSettings),
      lockedPositions: data.lockedPositions,
      classroomTemplates: templates,
      circleLayouts: data.circleLayouts || [],
      currentCircleLayout: data.currentCircleLayout || null,
      classCollection: data.classCollection ?? null,
      ...(photoCount > 0 ? { studentPhotos: photos } : {}),
      ...planUsage,
      ...(duties ? { duties } : {}),
      ...(mixPresets ? { mixPresets } : {}),
      ...(cardFiles ? { cardFiles } : {}),
    };
    // Compact, and every seat an id: indented, with a copy of every student
    // on every seat, a school year's backup was several times the size.
    const json = JSON.stringify(dehydrateExportBundle(bundle));
    assertRestorable(json);
    return {
      json,
      contents: {
        classes: data.classCollection?.classes.length ?? 0,
        templates: templates.length,
        photos: photoCount,
        missing: [...missing],
      },
    };
  } catch (e) {
    logError('Export failed', { error: e }, 'dataBackup');
    throw e;
  }
}

/** What an import did, for the message after it. */
export type BackupImportOutcome = {
  /** What the backup holds beside the classes that could not be stored. */
  lost: BackupPart[];
} & (
  | { merge: false }
  | {
      merge: true;
      addedClasses: number;
      addedTemplates: number;
      /** Own presets of the backup the limit of the device kept out. */
      leftOutPresets: number;
    }
);

/** The parts whose store said it does not hold them, for the message. */
const partsNotStored = (
  stored: Partial<Record<BackupPart, boolean>>,
): BackupPart[] =>
  (Object.keys(stored) as BackupPart[]).filter((part) => !stored[part]);

/**
 * Import all data from a JSON string.
 *
 * Replacing puts the backup in place of everything stored. Merging adds the
 * backup's classes to the ones here, and its templates where the name is
 * free, and leaves every class that is here as it is — the open one too, so
 * it touches no live state: the stored collection is merged, saved and read
 * back (`setClassCollection`).
 */
export async function importAllFromJson(
  json: string,
  setters: {
    setStudents: (value: Student[] | ((prev: Student[]) => Student[])) => void;
    setSeatingHistory: (
      value: SavedPlan[] | ((prev: SavedPlan[]) => SavedPlan[]),
    ) => void;
    setMixHistory: (
      value: MixResult[] | ((prev: MixResult[]) => MixResult[]),
    ) => void;
    setLockedPositions: (
      value: LockedPositions | ((prev: LockedPositions) => LockedPositions),
    ) => void;
    setMixSettings: (value: MixSettings) => void;
    setClassroomScene: (value: ClassroomScene) => void;
    setCircleLayout?: (value: CircleLayout | null) => void;
    setCurrentSeating?: (value: SeatingArrangement) => void;
    setPlanName?: (value: string) => void;
    setActivePlanId?: (value: string | null) => void;
    setClassCollection?: (value: ClassCollectionState) => void | Promise<void>;
    setCircleLayouts?: (value: CircleExportData[]) => void | Promise<void>;
    /** Rejects when they cannot be stored. */
    setTemplates?: (value: ClassroomTemplate[]) => void | Promise<void>;
    /**
     * The stored collection with every pending edit written, for a merge;
     * `null` when it cannot be read.
     */
    loadClassCollection?: () => Promise<ClassCollectionState | null>;
    /** The stored templates; `null` when they cannot be read. */
    loadTemplates?: () => Promise<ClassroomTemplate[] | null>;
  },
  opts?: { merge?: boolean },
): Promise<BackupImportOutcome> {
  const merge = opts?.merge ?? false;
  let data: ExportBundle;
  try {
    data = parseExportBundle(json);
  } catch (error) {
    logError('Import failed: validation error', { error }, 'dataBackup');
    if (error instanceof BackupValidationError) {
      throw error;
    }
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }

  try {
    const seatingHistory = normalizeBackupSeatingHistory(data.seatingHistory);
    const importedStudentCount = data.students.length;
    if (importedStudentCount > MAX_STUDENTS) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyStudents);
    }
    if (data.classroomScene.totalStudents > MAX_STUDENTS) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyStudents);
    }

    const normalizedMixSettings = normalizeMixSettings(
      migrateStoredMixSettings(data.mixSettings),
      neutralSettings,
    );
    const shouldCreateLegacyClassCollection =
      !hasOwn.call(data, 'classCollection') || data.classCollection === null;
    const legacyClassCollection = shouldCreateLegacyClassCollection
      ? createLegacyClassCollection(
          { ...data, seatingHistory },
          normalizedMixSettings,
        )
      : null;
    // Type assertion safe: parseExportBundle validates structure, legacy
    // collection is correctly typed
    const incomingCollection = (data.classCollection ??
      legacyClassCollection) as ClassCollectionState | null;

    if (merge) {
      return await mergeIntoStored(data, incomingCollection, setters);
    }

    setters.setStudents(data.students);
    setters.setSeatingHistory(seatingHistory);
    setters.setMixHistory(data.mixHistory);
    setters.setLockedPositions(data.lockedPositions);
    setters.setMixSettings(normalizedMixSettings);
    setters.setClassroomScene(data.classroomScene);

    // Import circle layout if available and setter provided
    if (setters.setCircleLayout && data.currentCircleLayout) {
      setters.setCircleLayout(data.currentCircleLayout);
    }

    // Reset active seating plan state to prevent stale UI with imported data
    if (setters.setCurrentSeating) {
      setters.setCurrentSeating([]);
    }
    if (setters.setPlanName) {
      setters.setPlanName('');
    }
    if (setters.setActivePlanId) {
      setters.setActivePlanId(null);
    }

    // The templates first: when they cannot be stored nothing else was
    // replaced yet, and when the classes cannot, the templates go back.
    const templatesBefore = await setters.loadTemplates?.();
    if (setters.setTemplates) {
      await setters.setTemplates(data.classroomTemplates);
    } else {
      await idbSet(DB_KEYS.classroomTemplates, data.classroomTemplates);
    }

    if (setters.setClassCollection && incomingCollection) {
      try {
        await setters.setClassCollection(incomingCollection);
      } catch (error) {
        if (templatesBefore) await setters.setTemplates?.(templatesBefore);
        throw error;
      }
    }

    if (setters.setCircleLayouts && data.circleLayouts) {
      await setters.setCircleLayouts(data.circleLayouts);
    }

    // A full import replaces the photo store entirely. The classes are in
    // place already, so a store that cannot be emptied stops nothing: what it
    // keeps belongs to no student and goes with the next clean-up.
    const photosCleared = await clearAllPhotos();
    if (!photosCleared.success) {
      logError(
        'Failed to clear the photo store before restoring',
        { error: photosCleared.error },
        'dataBackup',
      );
    }
    clearPhotoCache();
    clearPhotoTrash();
    const photos = await restoreStudentPhotos(data.studentPhotos);

    // Plan usage records (export version ≥ 2). They are replaced as well: an
    // older backup without them leaves none, and its saved plans stand in.
    const planUsage = await restorePlanUsage(data.planUsage, {
      merge: false,
      resetAtByClass: data.planUsageResetAt,
      manualClassIds: data.planUsageManualClassIds,
    });
    const duties = await restoreDuties(data.duties, { merge: false });
    const presets = await restoreMixPresets(data.mixPresets, { merge: false });
    const cardFiles = await restoreCardFiles(data.cardFiles, { merge: false });
    return {
      merge: false,
      lost: partsNotStored({
        photos,
        planUsage,
        duties,
        mixPresets: presets.stored,
        cardFiles,
      }),
    };
  } catch (error) {
    logError('Import failed while applying backup', { error }, 'dataBackup');
    if (error instanceof BackupValidationError) {
      throw error;
    }
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.processingFailed);
  }
}

/**
 * The merge half of `importAllFromJson`: the backup's classes and free-named
 * templates join what is stored, with the photos and the plan usage of the
 * classes that came, and the collection is read back. Nothing here goes
 * through the live setters — they belong to the open class, which a merge
 * leaves alone.
 */
async function mergeIntoStored(
  data: ExportBundle,
  incoming: ClassCollectionState | null,
  setters: Parameters<typeof importAllFromJson>[1],
): Promise<BackupImportOutcome> {
  if (!setters.loadClassCollection || !setters.setClassCollection) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.mergeStateUnavailable,
    );
  }
  const existing = await setters.loadClassCollection();
  if (!existing) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.mergeStateUnavailable,
    );
  }

  let addedTemplates = 0;
  if (setters.loadTemplates && setters.setTemplates) {
    const templates = await setters.loadTemplates();
    if (!templates) {
      throw new BackupValidationError(
        BACKUP_ERROR_MESSAGES.mergeStateUnavailable,
      );
    }
    const merged = mergeTemplates(templates, data.classroomTemplates);
    addedTemplates = merged.length - templates.length;
    if (addedTemplates > 0) {
      await setters.setTemplates(merged);
    }
  }

  const { collection, addedClassIds } = incoming
    ? mergeClassCollections(existing, incoming)
    : { collection: existing, addedClassIds: [] };
  if (addedClassIds.length === 0) {
    return {
      merge: true,
      addedClasses: 0,
      addedTemplates,
      leftOutPresets: 0,
      lost: [],
    };
  }

  await setters.setClassCollection(collection);

  // Photos belong to students; only those of the classes that came are new
  // here, and a student this device knows keeps the photo it has.
  const added = new Set(addedClassIds);
  const knownStudentIds = new Set(
    existing.classes.flatMap((entry) =>
      entry.students.map((student) => student.id),
    ),
  );
  const newStudentIds = new Set(
    collection.classes
      .filter((entry) => added.has(entry.id))
      .flatMap((entry) => entry.students.map((student) => student.id))
      .filter((id) => !knownStudentIds.has(id)),
  );
  const photos = await restoreStudentPhotos(data.studentPhotos, newStudentIds);

  // A merge only adds the records of classes that have none yet.
  const planUsage = await restorePlanUsage(data.planUsage, {
    merge: true,
    resetAtByClass: data.planUsageResetAt,
    manualClassIds: data.planUsageManualClassIds,
  });
  const duties = await restoreDuties(data.duties, { merge: true });
  const presets = await restoreMixPresets(data.mixPresets, {
    merge: true,
  });
  const cardFiles = await restoreCardFiles(data.cardFiles, { merge: true });
  return {
    merge: true,
    addedClasses: addedClassIds.length,
    addedTemplates,
    leftOutPresets: presets.leftOut,
    lost: partsNotStored({
      photos,
      planUsage,
      duties,
      mixPresets: presets.stored,
      cardFiles,
    }),
  };
}

/**
 * Clear all persisted data and reset local state.
 */
export async function clearAllData(
  handlers: ApplicationStateResetHandlers = {},
  options?: {
    /**
     * Skip deleting the `DB_KEYS` from the key-value store, for callers whose
     * repository has already done that. The photo database is wiped either
     * way: it is a separate database that no repository reaches.
     */
    skipIndexedDBClear?: boolean;
  },
): Promise<void> {
  try {
    if (!options?.skipIndexedDBClear) {
      // Each class has a key of its own besides the fixed ones (0049).
      await idbDeleteAll([
        ...Object.values(DB_KEYS),
        ...(await listClassRecordKeys()),
      ]);
    }
    if (hasIndexedDB()) {
      const photosCleared = await clearAllPhotos();
      if (!photosCleared.success) {
        // Reporting "all data deleted" while the photos stay on the device
        // would be worse than reporting the failure.
        throw new Error(photosCleared.error.message);
      }
    }
    clearPhotoCache();
    clearPhotoTrash();
    clearProjectLocalStorage();
    resetApplicationState(handlers);
  } catch (e) {
    logError('Clear data failed', { error: e }, 'dataBackup');
    throw e instanceof Error
      ? e
      : new Error('Failed to clear application data');
  }
}
