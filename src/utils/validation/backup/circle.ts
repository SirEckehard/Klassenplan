// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The circle: its places and layout, and the circle layouts the backup keeps
 * beside the classes.
 */
import type { CircleExportData, CircleLayout } from '@/types/Circle';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import {
  assertString,
  ensureFiniteNumber,
  ensureInteger,
  ensureNumberInRange,
  isObject,
} from './primitives';
import { validateStudent } from './students';
import { validateSeatingArrangement } from './scene';

function validateCircleStudentPosition(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  const record = value as Record<string, unknown>;

  // The place's student: its id since export version 3, the whole student
  // before.
  if (typeof record.studentId === 'string') {
    if (
      !assertString(record.studentId, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
    }
  } else {
    if (!isObject(record.student)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
    }
    validateStudent(record.student);
  }

  // Validate angle
  if (!ensureNumberInRange(record.angle, 0, BACKUP_LIMITS.maxAngleDegrees)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Validate coordinates
  if (!ensureFiniteNumber(record.x) || !ensureFiniteNumber(record.y)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Validate neighbor arrays
  const neighborFields = [
    'preservedNeighbors',
    'lostNeighbors',
    'newNeighbors',
  ];
  for (const field of neighborFields) {
    if (field in record) {
      if (!Array.isArray(record[field])) {
        throw new BackupValidationError(
          BACKUP_ERROR_MESSAGES.invalidCircleData,
        );
      }
      const arr = record[field] as unknown[];
      for (const item of arr) {
        if (
          !assertString(item, {
            allowEmpty: false,
            maxLength: BACKUP_LIMITS.maxIdLength,
          })
        ) {
          throw new BackupValidationError(
            BACKUP_ERROR_MESSAGES.invalidCircleData,
          );
        }
      }
    }
  }
}

export function validateCircleLayout(
  value: unknown,
): asserts value is CircleLayout {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  const record = value as Record<string, unknown>;

  // Validate students array
  if (!Array.isArray(record.students)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  if (record.students.length > BACKUP_LIMITS.maxCircleStudents) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  record.students.forEach(validateCircleStudentPosition);

  // Validate radius
  if (
    'radius' in record &&
    record.radius !== null &&
    record.radius !== undefined
  ) {
    if (!isObject(record.radius)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
    }
  }

  // Validate mode
  if (!assertString(record.mode, { allowEmpty: false, maxLength: 50 })) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Validate timestamp
  if (!ensureInteger(record.timestamp) || (record.timestamp as number) < 0) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Validate neighborhoodPairs array
  if (!Array.isArray(record.neighborhoodPairs)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Locked students: optional, written since the circle could be locked
  if ('lockedStudentIds' in record && record.lockedStudentIds !== undefined) {
    const locked = record.lockedStudentIds;
    if (
      !Array.isArray(locked) ||
      locked.length > BACKUP_LIMITS.maxCircleStudents ||
      !locked.every((id) =>
        assertString(id, {
          allowEmpty: false,
          maxLength: BACKUP_LIMITS.maxIdLength,
        }),
      )
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
    }
  }
}

function validateCircleExportData(
  value: unknown,
): asserts value is CircleExportData {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  const record = value as Record<string, unknown>;

  // Validate exportType
  if (
    record.exportType !== 'circle-only' &&
    record.exportType !== 'dual-layout'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }

  // Validate circleLayout
  validateCircleLayout(record.circleLayout);

  // Validate tableLayout if present
  if ('tableLayout' in record && record.tableLayout) {
    validateSeatingArrangement(record.tableLayout);
  }

  // Validate comparisonReport
  if (!isObject(record.comparisonReport)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
}

export function validateCircleLayouts(
  value: unknown,
): asserts value is CircleExportData[] {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidCircleData);
  }
  if (value.length > BACKUP_LIMITS.maxCircleLayouts) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyCircleLayouts);
  }
  value.forEach(validateCircleExportData);
}
