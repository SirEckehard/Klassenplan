// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The students of a backup and their photos.
 */
import type { Student } from '@/types';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import { assertOptionalString, assertString, isObject } from './primitives';

export function validateStudent(value: unknown): asserts value is Student {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!assertString(value.id, { maxLength: BACKUP_LIMITS.maxIdLength })) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!assertString(value.name, { maxLength: BACKUP_LIMITS.maxNameLength })) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!('restless' in value) || typeof value.restless !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (!('shy' in value) || typeof value.shy !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !('concentrationIssues' in value) ||
    typeof value.concentrationIssues !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    !('needsFrontSeat' in value) ||
    typeof value.needsFrontSeat !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if ('gender' in value) {
    if (
      value.gender !== 'boy' &&
      value.gender !== 'girl' &&
      value.gender !== 'diverse'
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if ('wishPartnerId' in value && value.wishPartnerId !== null) {
    if (
      !assertString(value.wishPartnerId, {
        allowEmpty: true,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if ('avoidPartnerId' in value && value.avoidPartnerId !== null) {
    if (
      !assertString(value.avoidPartnerId, {
        allowEmpty: true,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  // The plural fields are what the app writes and what the algorithm reads
  // first; the singular ones above are only the legacy shape. Unchecked, a
  // non-array reached `reorderByWishPartners` and threw a TypeError there, and
  // an id pointing at the student itself put them into the processing order
  // twice.
  for (const key of ['wishPartnerIds', 'avoidPartnerIds'] as const) {
    if (!(key in value) || value[key] === undefined || value[key] === null) {
      continue;
    }
    const ids: unknown = value[key];
    if (
      !Array.isArray(ids) ||
      ids.length > BACKUP_LIMITS.maxPartnerIds ||
      !ids.every((id) =>
        assertString(id, {
          allowEmpty: false,
          maxLength: BACKUP_LIMITS.maxIdLength,
        }),
      )
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if ('height' in value && value.height !== undefined) {
    if (
      value.height !== 'small' &&
      value.height !== 'medium' &&
      value.height !== 'tall'
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  if (
    'performanceStrong' in value &&
    typeof value.performanceStrong !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (
    'performanceWeak' in value &&
    typeof value.performanceWeak !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if ('prefersWindow' in value && typeof value.prefersWindow !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if ('prefersDoor' in value && typeof value.prefersDoor !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  // Optional since decision 0043, absent in older backups.
  if (
    'needsFreeNeighbourSeat' in value &&
    typeof value.needsFreeNeighbourSeat !== 'boolean'
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if ('leftHanded' in value && typeof value.leftHanded !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  // Since decision 0044; absent in older backups.
  if (
    !assertOptionalString(value.markersUpdatedAt, {
      allowEmpty: false,
      maxLength: BACKUP_LIMITS.maxTimestampLength,
    })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  // Optional: hasPhoto flag (export version ≥ 2, backwards compatible)
  if ('hasPhoto' in value && typeof value.hasPhoto !== 'boolean') {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  // Optional: languageSkill validation (new field, backwards compatible)
  if ('languageSkill' in value && value.languageSkill !== undefined) {
    if (
      value.languageSkill !== 'native' &&
      value.languageSkill !== 'fluent' &&
      value.languageSkill !== 'intermediate' &&
      value.languageSkill !== 'beginner' &&
      value.languageSkill !== 'daz'
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
  // Optional: socialRole validation (new field, backwards compatible)
  if ('socialRole' in value && value.socialRole !== undefined) {
    if (
      value.socialRole !== 'mediator' &&
      value.socialRole !== 'leader' &&
      value.socialRole !== 'loner' &&
      value.socialRole !== 'socialHub'
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }
}

export function validateStudents(value: unknown): asserts value is Student[] {
  if (!Array.isArray(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  if (value.length > BACKUP_LIMITS.maxStudents) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyStudents);
  }
  value.forEach(validateStudent);
}

export function validateStudentPhotos(
  value: unknown,
): asserts value is Record<string, string> {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidPhotoData);
  }
  const entries = Object.entries(value);
  if (entries.length > BACKUP_LIMITS.maxStudentPhotos) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.tooManyPhotos);
  }
  for (const [key, dataUrl] of entries) {
    if (
      !assertString(key, {
        allowEmpty: false,
        maxLength: BACKUP_LIMITS.maxIdLength,
      })
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidPhotoData);
    }
    if (
      typeof dataUrl !== 'string' ||
      !dataUrl.startsWith('data:image/') ||
      dataUrl.length > BACKUP_LIMITS.maxPhotoDataUrlBytes
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidPhotoData);
    }
  }
}
