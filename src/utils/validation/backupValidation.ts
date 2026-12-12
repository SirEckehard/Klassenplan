// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import type { ClassroomTemplate, ExportBundle } from '@/types';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from './backupLimits';
import {
  assertString,
  ensureInteger,
  ensureIntegerInRange,
  isObject,
} from './backup/primitives';
import { validateStudentPhotos, validateStudents } from './backup/students';
import { validateMixPresets, validateMixSettings } from './backup/mixSettings';
import {
  validateClassroomScene,
  validateClassroomTemplates,
  validateLockedPositions,
} from './backup/scene';
import { validateCircleLayout, validateCircleLayouts } from './backup/circle';
import {
  validateClassCollection,
  validateMixResults,
  validateSavedPlans,
} from './backup/classes';
import {
  validatePlanUsage,
  validatePlanUsageManualClassIds,
  validatePlanUsageResets,
} from './backup/planUsage';
import { validateCardFiles, validateDuties } from './backup/classTools';
import { hydrateExportBundle } from '@/utils/data/storedSeating';

// Re-exported so existing imports keep working; the definitions live apart so
// the app can check a file's size without loading the validators below.
export { BACKUP_ERROR_MESSAGES, BACKUP_LIMITS, BackupValidationError };

// 3: every seat is a student's id, every place of a circle a `studentId`
// (decision 0035); earlier versions hold whole students there.
export const CURRENT_EXPORT_VERSION = 3;
// v1 (without photos) and v2 (whole students on the seats) stay importable.
const SUPPORTED_EXPORT_VERSIONS = new Set<number>([
  1,
  2,
  CURRENT_EXPORT_VERSION,
]);

export interface BackupKdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
}

export interface EncryptedBackupPayload {
  encrypted: true;
  iv: string;
  salt: string;
  data: string;
  // Absent in backups created before the KDF parameters were stored in the
  // envelope; those were derived with the legacy fixed iteration count.
  kdf?: BackupKdfParams;
}

const encoder = new TextEncoder();

function validateExportBundleStructure(
  value: unknown,
): asserts value is ExportBundle {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureInteger(value.version) ||
    !SUPPORTED_EXPORT_VERSIONS.has(value.version)
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.unsupportedVersion);
  }
  validateStudents(value.students);
  validateSavedPlans(value.seatingHistory);
  validateMixResults(value.mixHistory);
  validateClassroomScene(value.classroomScene);
  validateMixSettings(value.mixSettings);
  validateLockedPositions(value.lockedPositions);
  validateClassroomTemplates(value.classroomTemplates);

  // Validate optional circle data
  if ('circleLayouts' in value && value.circleLayouts) {
    validateCircleLayouts(value.circleLayouts);
  }
  if ('currentCircleLayout' in value && value.currentCircleLayout) {
    validateCircleLayout(value.currentCircleLayout);
  }
  if ('classCollection' in value && value.classCollection) {
    validateClassCollection(value.classCollection);
  }
  if ('studentPhotos' in value && value.studentPhotos) {
    validateStudentPhotos(value.studentPhotos);
  }
  if ('planUsage' in value && value.planUsage) {
    validatePlanUsage(value.planUsage);
  }
  if ('planUsageResetAt' in value && value.planUsageResetAt) {
    validatePlanUsageResets(value.planUsageResetAt);
  }
  if ('planUsageManualClassIds' in value && value.planUsageManualClassIds) {
    validatePlanUsageManualClassIds(value.planUsageManualClassIds);
  }
  if ('duties' in value && value.duties) {
    validateDuties(value.duties);
  }
  if ('mixPresets' in value && value.mixPresets) {
    validateMixPresets(value.mixPresets);
  }
  if ('cardFiles' in value && value.cardFiles) {
    validateCardFiles(value.cardFiles);
  }
}

/**
 * A room template in a file of its own (decision 0046): its name and its
 * scene, checked as a backup's template is.
 */
export function validateSharedTemplate(
  value: unknown,
): asserts value is Pick<ClassroomTemplate, 'name' | 'scene'> {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  validateClassroomTemplates([{ ...value, id: 0 }]);
}

/**
 * A mixing preset in a file of its own (decision 0046): its name and its
 * weights, checked as a backup's own preset is.
 */
export function validateSharedPreset(
  value: unknown,
): asserts value is { name: string; weights: Record<string, unknown> } {
  if (
    !isObject(value) ||
    !assertString(value.name, { maxLength: BACKUP_LIMITS.maxNameLength }) ||
    value.name.trim() === ''
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  validateMixPresets({
    version: 1,
    overrides: {},
    presets: [{ ...value, id: 'shared' }],
  });
}

function assertEncryptedBackupPayload(
  value: unknown,
): asserts value is EncryptedBackupPayload {
  if (!isObject(value) || value.encrypted !== true) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.invalidEncryptedPayload,
    );
  }
  if (!assertString(value.iv, { allowEmpty: false, maxLength: 256 })) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.invalidEncryptedPayload,
    );
  }
  if (!assertString(value.salt, { allowEmpty: false, maxLength: 256 })) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.invalidEncryptedPayload,
    );
  }
  if (
    !assertString(value.data, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.decryptedJsonBytes * 8,
    })
  ) {
    throw new BackupValidationError(
      BACKUP_ERROR_MESSAGES.invalidEncryptedPayload,
    );
  }
  if ('kdf' in value && value.kdf !== undefined) {
    const kdf = value.kdf;
    if (
      !isObject(kdf) ||
      kdf.name !== 'PBKDF2' ||
      kdf.hash !== 'SHA-256' ||
      !ensureIntegerInRange(
        kdf.iterations,
        BACKUP_LIMITS.minKdfIterations,
        BACKUP_LIMITS.maxKdfIterations,
      )
    ) {
      throw new BackupValidationError(
        BACKUP_ERROR_MESSAGES.invalidEncryptedPayload,
      );
    }
  }
}

export function parseEncryptedBackupPayload(
  value: unknown,
): EncryptedBackupPayload {
  assertEncryptedBackupPayload(value);
  return value;
}

export function parseExportBundle(json: string): ExportBundle {
  if (encoder.encode(json).length > BACKUP_LIMITS.decryptedJsonBytes) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.payloadTooLarge);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.unreadable);
  }
  validateExportBundleStructure(parsed);
  // The import works with the students on the seats, whatever the version.
  return hydrateExportBundle(parsed as ExportBundle);
}
