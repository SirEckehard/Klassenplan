// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * What the class tools keep: the rounds of the duties and the files of the
 * table cards.
 */
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import { assertString, isObject } from './primitives';

const CARD_FILE_TYPES: Record<'font' | 'image', RegExp> = {
  font: /^font\/(woff2|woff|ttf|otf)$/,
  image: /^image\/(png|jpeg|webp)$/,
};

/** The table cards' own font and picture (decision 0047). */
export function validateCardFiles(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [kind, file] of Object.entries(value)) {
    const types = CARD_FILE_TYPES[kind as 'font' | 'image'];
    if (
      !types ||
      !isObject(file) ||
      !assertString(file.name, { maxLength: 255 }) ||
      typeof file.type !== 'string' ||
      !types.test(file.type) ||
      typeof file.dataUrl !== 'string' ||
      !file.dataUrl.startsWith('data:') ||
      file.dataUrl.length > BACKUP_LIMITS.maxCardFileDataUrlLength
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
}

/** One round of duties: a timestamp and duty id → student ids. */
function validateDutyRound(value: unknown): void {
  if (
    !isObject(value) ||
    !assertString(value.at, { maxLength: BACKUP_LIMITS.maxTimestampLength }) ||
    Number.isNaN(Date.parse(value.at)) ||
    !isObject(value.assignments)
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const entries = Object.entries(value.assignments);
  if (entries.length > BACKUP_LIMITS.maxDuties) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [dutyId, ids] of entries) {
    if (
      !assertString(dutyId, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
      !Array.isArray(ids) ||
      ids.length > BACKUP_LIMITS.maxDutyCount ||
      !ids.every((id) =>
        assertString(id, { maxLength: BACKUP_LIMITS.maxIdLength }),
      )
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
}

/** Every class's duties (decision 0028): class id → duties and rounds. */
export function validateDuties(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const entries = Object.entries(value);
  if (entries.length > BACKUP_LIMITS.maxDutyClasses) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [classId, entry] of entries) {
    if (
      !assertString(classId, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
      !isObject(entry) ||
      !Array.isArray(entry.duties) ||
      entry.duties.length > BACKUP_LIMITS.maxDuties ||
      !Array.isArray(entry.rounds) ||
      entry.rounds.length > BACKUP_LIMITS.maxDutyRounds
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    for (const duty of entry.duties as unknown[]) {
      if (
        !isObject(duty) ||
        !assertString(duty.id, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
        // A duty is named after it is added, so a backup may hold one
        // that has no name yet.
        !assertString(duty.name, {
          allowEmpty: true,
          maxLength: BACKUP_LIMITS.maxDutyNameLength,
        }) ||
        typeof duty.count !== 'number' ||
        !Number.isInteger(duty.count) ||
        duty.count < 1 ||
        duty.count > BACKUP_LIMITS.maxDutyCount
      ) {
        throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
      }
    }
    if (entry.current !== null && entry.current !== undefined) {
      validateDutyRound(entry.current);
    }
    (entry.rounds as unknown[]).forEach(validateDutyRound);
  }
}
