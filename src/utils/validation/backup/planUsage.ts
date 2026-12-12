// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The record of the plans in use, how they went, its resets and the classes
 * that mark their plans by hand (decisions 0023, 0025).
 */
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import { assertString, ensureNumberInRange, isObject } from './primitives';

const PLAN_USAGE_SOURCES = new Set<string>([
  'presented',
  'exported',
  'saved',
  'edited',
  'marked',
]);

const PLAN_FEEDBACK_RATINGS = new Set<string>(['good', 'poor']);

/** How a plan in use went (decision 0054): a rating and student ids only. */
function validatePlanFeedback(value: unknown): void {
  if (
    !isObject(value) ||
    typeof value.rating !== 'string' ||
    !PLAN_FEEDBACK_RATINGS.has(value.rating) ||
    !assertString(value.at, { maxLength: BACKUP_LIMITS.maxTimestampLength })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.poorTables === undefined) return;
  if (
    !Array.isArray(value.poorTables) ||
    value.poorTables.length > BACKUP_LIMITS.maxStudents ||
    !value.poorTables.every(
      (table) =>
        Array.isArray(table) &&
        table.length <= BACKUP_LIMITS.maxStudents &&
        table.every((id) =>
          assertString(id, { maxLength: BACKUP_LIMITS.maxIdLength }),
        ),
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

function validatePlanUsageRecord(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertString(value.id, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
    !assertString(value.fingerprint, { maxLength: BACKUP_LIMITS.maxIdLength })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertString(value.firstSeenAt, {
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    }) ||
    !assertString(value.lastSeenAt, {
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!ensureNumberInRange(value.confidence, 0, 1)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.confirmed !== undefined && typeof value.confirmed !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !Array.isArray(value.sources) ||
    value.sources.length === 0 ||
    !value.sources.every(
      (source) => typeof source === 'string' && PLAN_USAGE_SOURCES.has(source),
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !Array.isArray(value.pairs) ||
    value.pairs.length > BACKUP_LIMITS.maxPlanUsagePairs ||
    !value.pairs.every((pair) =>
      assertString(pair, { maxLength: BACKUP_LIMITS.maxIdLength * 2 + 2 }),
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.feedback !== undefined) validatePlanFeedback(value.feedback);
}

export function validatePlanUsage(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const entries = Object.entries(value);
  if (entries.length > BACKUP_LIMITS.maxPlanUsageClasses) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [classId, records] of entries) {
    if (!assertString(classId, { maxLength: BACKUP_LIMITS.maxIdLength })) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !Array.isArray(records) ||
      records.length > BACKUP_LIMITS.maxPlanUsageRecords
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    records.forEach(validatePlanUsageRecord);
  }
}

/** When each class's neighbourhoods were reset: class id → ISO timestamp. */
export function validatePlanUsageResets(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const entries = Object.entries(value);
  if (entries.length > BACKUP_LIMITS.maxPlanUsageClasses) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [classId, at] of entries) {
    if (
      !assertString(classId, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
      !assertString(at, { maxLength: BACKUP_LIMITS.maxTimestampLength }) ||
      Number.isNaN(Date.parse(at))
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
}

/** Classes that mark their plans by hand: a list of class ids. */
export function validatePlanUsageManualClassIds(value: unknown): void {
  if (
    !Array.isArray(value) ||
    value.length > BACKUP_LIMITS.maxPlanUsageClasses ||
    !value.every((id) =>
      assertString(id, { maxLength: BACKUP_LIMITS.maxIdLength }),
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}
