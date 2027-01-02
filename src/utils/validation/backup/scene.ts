// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The room: its tables and scene, the seating on them, the locks, and the room
 * templates.
 */
import type {
  ClassroomFeatureAnchor,
  ClassroomFeatureType,
  ClassroomScene,
  ClassroomTemplate,
  LockedPositions,
  SeatingArrangement,
} from '@/types';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import {
  assertString,
  ensureFiniteNumber,
  ensureInteger,
  ensureIntegerInRange,
  ensureNumberInRange,
  isObject,
} from './primitives';
import { validateStudent } from './students';

function validateClassroomTable(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const record = value as Record<string, unknown>;
  // A table's id (decision 0036); absent in backups written before.
  if (
    record.id !== undefined &&
    !assertString(record.id, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureNumberInRange(
      record.x,
      -BACKUP_LIMITS.maxCoordinateValue,
      BACKUP_LIMITS.maxCoordinateValue,
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureNumberInRange(
      record.y,
      -BACKUP_LIMITS.maxCoordinateValue,
      BACKUP_LIMITS.maxCoordinateValue,
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!ensureNumberInRange(record.width, 0, BACKUP_LIMITS.maxCoordinateValue)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureNumberInRange(record.height, 0, BACKUP_LIMITS.maxCoordinateValue)
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureNumberInRange(
      record.rotation,
      -BACKUP_LIMITS.maxRotationDegrees,
      BACKUP_LIMITS.maxRotationDegrees,
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !ensureIntegerInRange(record.seatCount, 1, BACKUP_LIMITS.maxSeatsPerTable)
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!ensureIntegerInRange(record.zIndex, 0, BACKUP_LIMITS.maxZIndex)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (typeof record.locked !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if ('templateType' in record && record.templateType !== undefined) {
    if (
      record.templateType !== 'double' &&
      record.templateType !== 'single' &&
      record.templateType !== 'group4' &&
      record.templateType !== 'group6'
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if (record.inactive !== undefined && typeof record.inactive !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

const FEATURE_TYPES = new Set<unknown>([
  'window',
  'door',
  'board',
  'podium',
  'whiteboard',
  'cabinet',
  'divider',
] satisfies ClassroomFeatureType[]);

const FEATURE_ANCHORS = new Set<unknown>([
  'left',
  'right',
  'top',
  'bottom',
  'free',
] satisfies ClassroomFeatureAnchor[]);

/**
 * The board, windows, doors and furniture of a room. What every view draws
 * them by must be there; the rest is optional, as older rooms may lack it.
 */
function validateClassroomFeatures(value: unknown): void {
  if (value === undefined || value === null) return;
  if (
    !Array.isArray(value) ||
    value.length > BACKUP_LIMITS.maxFeaturesPerScene ||
    !value.every(
      (feature: unknown) =>
        isObject(feature) &&
        assertString(feature.id, { maxLength: BACKUP_LIMITS.maxIdLength }) &&
        FEATURE_TYPES.has(feature.type) &&
        ensureFiniteNumber(feature.x) &&
        ensureFiniteNumber(feature.y) &&
        ensureFiniteNumber(feature.width) &&
        ensureFiniteNumber(feature.height) &&
        (feature.anchor === undefined || FEATURE_ANCHORS.has(feature.anchor)) &&
        (feature.rotation === undefined ||
          ensureFiniteNumber(feature.rotation)),
    )
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

export function validateClassroomScene(
  value: unknown,
): asserts value is ClassroomScene {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const record = value as Record<string, unknown>;
  const tables = record.tables;
  if (!Array.isArray(tables)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (tables.length > BACKUP_LIMITS.maxTablesPerScene) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  tables.forEach(validateClassroomTable);
  validateClassroomFeatures(record.features);
  if (!ensureInteger(record.totalStudents)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const total = record.totalStudents as number;
  if (total < 0 || total > BACKUP_LIMITS.maxStudents) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    record.fillFromFront !== undefined &&
    typeof record.fillFromFront !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

export function validateSeatingArrangement(
  value: unknown,
): asserts value is SeatingArrangement {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxTablesPerScene) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const table of value) {
    if (!Array.isArray(table)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (table.length > BACKUP_LIMITS.maxSeatsPerTable) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    for (const seat of table) {
      // A student's id since export version 3, a whole student before.
      if (typeof seat === 'string') {
        if (
          !assertString(seat, {
            allowEmpty: false,
            maxLength: BACKUP_LIMITS.maxIdLength,
          })
        ) {
          throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
        }
      } else if (seat !== null) {
        validateStudent(seat);
      }
    }
  }
}

export function validateLockedPositions(
  value: unknown,
): asserts value is LockedPositions {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  const entries = Object.entries(value);
  if (entries.length > BACKUP_LIMITS.maxLockedPositions) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyLocks);
  }
  for (const [key, position] of entries) {
    if (
      !assertString(key, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (!isObject(position)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    // -1 is a lock resting while its table is gone, which only a lock that
    // names its table by id can be (decision 0036).
    const hasTableId = 'tableId' in position && position.tableId !== undefined;
    if (
      hasTableId &&
      !assertString(position.tableId, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !ensureIntegerInRange(
        position.table,
        hasTableId ? -1 : 0,
        BACKUP_LIMITS.maxTablesPerScene - 1,
      )
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !ensureIntegerInRange(
        position.seat,
        0,
        BACKUP_LIMITS.maxSeatsPerTable - 1,
      )
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
}

export function validateClassroomTemplates(
  value: unknown,
): asserts value is ClassroomTemplate[] {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxClassroomTemplates) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyTemplates);
  }
  for (const template of value) {
    if (!isObject(template)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    const record = template as Record<string, unknown>;
    if (!ensureInteger(record.id) || (record.id as number) < 0) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !assertString(record.name, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxNameLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    validateClassroomScene(record.scene);
  }
}
