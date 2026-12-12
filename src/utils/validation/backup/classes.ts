// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * A class as the backup holds it: its saved plans and mixes, its rooms
 * (decision 0024), the class record and the collection of classes.
 */
import type { ClassCollectionState, MixResult, SavedPlan } from '@/types';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import {
  assertOptionalString,
  assertString,
  ensureInteger,
  isObject,
} from './primitives';
import { validateStudents } from './students';
import { validateMixSettings } from './mixSettings';
import {
  validateClassroomScene,
  validateLockedPositions,
  validateSeatingArrangement,
} from './scene';
import { validateCircleLayout } from './circle';

export function validateSavedPlans(
  value: unknown,
): asserts value is SavedPlan[] {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxSeatingHistory) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManySeatingPlans);
  }
  for (const plan of value) {
    if (!isObject(plan)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    const record = plan as Record<string, unknown>;
    const hasValidStringId = assertString(record.id, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    });
    const hasValidNumericId =
      ensureInteger(record.id) && (record.id as number) >= 0;
    if (!hasValidStringId && !hasValidNumericId) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !assertString(record.name, {
        allowEmpty: true,
        maxLength: BACKUP_LIMITS.maxNameLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !assertString(record.date, {
        allowEmpty: true,
        maxLength: BACKUP_LIMITS.maxDateLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if ('locks' in record && record.locks !== undefined) {
      validateLockedPositions(record.locks);
    }
    validateRoomReference(record.roomId);
    validateSeatingArrangement(record.seating);
    validateClassroomScene(record.scene);
  }
}

/** A plan's or mix's `roomId` (decision 0024): absent, or an id. */
function validateRoomReference(value: unknown): void {
  if (value === undefined) return;
  if (
    !assertString(value, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

export function validateMixResults(
  value: unknown,
): asserts value is MixResult[] {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxMixHistory) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyMixResults);
  }
  for (const entry of value) {
    if (!isObject(entry)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    const record = entry as Record<string, unknown>;
    if (!ensureInteger(record.id) || (record.id as number) < 0) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !assertString(record.timestamp, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxTimestampLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    validateRoomReference(record.roomId);
    validateSeatingArrangement(record.seating);
    validateMixSettings(record.mixSettings);
  }
}

/** How a room that is not open was left: the parts of a class's working state. */
function validateRoomWorkingState(value: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.scene !== null) {
    validateClassroomScene(value.scene);
  }
  validateSeatingArrangement(value.seating);
  validateLockedPositions(value.lockedPositions);
  if (value.circleLayout !== null) {
    validateCircleLayout(value.circleLayout);
  }
  if (
    value.activePlanId !== null &&
    !assertString(value.activePlanId, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

/** A class's rooms (decision 0024); absent in backups from before them. */
function validateRooms(value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxRoomsPerClass) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyRooms);
  }
  for (const room of value) {
    if (!isObject(room)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (
      !assertString(room.id, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      }) ||
      !assertString(room.name, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxNameLength,
      }) ||
      !assertOptionalString(room.createdAt, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxTimestampLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    if (room.parked !== undefined) {
      validateRoomWorkingState(room.parked);
    }
  }
}

function validateClassRecord(value: unknown) {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertString(value.id, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertString(value.name, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxNameLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertOptionalString(value.label, {
      allowEmpty: true,
      maxLength: BACKUP_LIMITS.maxNameLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertOptionalString(value.notes, {
      allowEmpty: true,
      maxLength: BACKUP_LIMITS.maxNoteLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !assertOptionalString(value.createdAt, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    }) ||
    !assertOptionalString(value.updatedAt, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    }) ||
    !assertOptionalString(value.lastUsedAt, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    }) ||
    // Since decision 0044; absent in older backups.
    !assertOptionalString(value.markersReviewedAt, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  validateStudents(value.students);
  validateSavedPlans(value.seatingHistory);
  validateMixResults(value.mixHistory);
  validateSeatingArrangement(value.currentSeating);
  validateLockedPositions(value.lockedPositions);
  if (value.mixSettings) {
    validateMixSettings(value.mixSettings);
  }
  if (value.classroomScene) {
    validateClassroomScene(value.classroomScene);
  }
  if (value.circleLayout) {
    validateCircleLayout(value.circleLayout);
  }
  validateRooms(value.rooms);
  if (
    !assertOptionalString(value.activeRoomId, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxIdLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
}

export function validateClassCollection(
  value: unknown,
): asserts value is ClassCollectionState {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!ensureInteger(value.version)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.activeClassId !== null) {
    if (
      !assertString(value.activeClassId, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if (!Array.isArray(value.classes)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.classes.length === 0) {
    if (value.activeClassId !== null) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    return;
  }
  value.classes.forEach(validateClassRecord);
}
