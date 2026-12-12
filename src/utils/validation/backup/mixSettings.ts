// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * A class's mix settings and the mixing presets, own and changed shipped ones
 * (decision 0038).
 */
import type { MixSettings } from '@/types';
import {
  BACKUP_ERROR_MESSAGES,
  BACKUP_LIMITS,
  BackupValidationError,
} from '../backupLimits';
import { SCALAR_MIX_SETTING_KEYS } from '../../mixSettings';
import { assertString, ensureFiniteNumber, isObject } from './primitives';

export function validateMixSettings(
  value: unknown,
): asserts value is MixSettings {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }

  const record = value as Partial<MixSettings>;

  for (const key of SCALAR_MIX_SETTING_KEYS) {
    // Backwards compatibility: newer fields may not exist in older backups
    if (!(key in record)) {
      continue; // Skip validation for missing keys (they'll get defaults via normalizeMixSettings)
    }
    if (!ensureFiniteNumber(record[key])) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    const num = record[key] as number;
    if (num < 0 || num > 10) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
  }

  // What the weights mean (decision 0031); absent in older backups, which
  // `migrateStoredMixSettings` brings up to date on import.
  if (
    record.criteriaVersion !== undefined &&
    (!ensureFiniteNumber(record.criteriaVersion) || record.criteriaVersion < 0)
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }

  // The preset the weights came from (decision 0038); absent in older backups.
  if (
    record.presetId !== undefined &&
    !assertString(record.presetId, { maxLength: BACKUP_LIMITS.maxIdLength })
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }

  const neighborWeights = record.neighborWeights;
  if (neighborWeights === undefined) {
    return; // Backwards compatibility: older backups may not include this field
  }

  if (!isObject(neighborWeights)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }

  const categories: Array<'behavioral' | 'gender'> = ['behavioral', 'gender'];
  const directions: Array<'direct' | 'side' | 'front' | 'back'> = [
    'direct',
    'side',
    'front',
    'back',
  ];

  for (const category of categories) {
    const config = (neighborWeights as Record<string, unknown>)[category];
    if (!isObject(config)) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }

    for (const direction of directions) {
      const value = (config as Record<string, unknown>)[direction];
      if (!ensureFiniteNumber(value) || value < 0 || value > 10) {
        throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
      }
    }
  }
}

/** A preset's weights: every criterion it names within 0–10. */
function validatePresetWeights(value: unknown, criteriaVersion: unknown): void {
  if (!isObject(value)) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  validateMixSettings({ ...value, criteriaVersion });
}

/**
 * The teacher's own presets and their changes to the shipped ones (decision
 * 0038).
 */
export function validateMixPresets(value: unknown): void {
  if (
    !isObject(value) ||
    value.version !== 1 ||
    !isObject(value.overrides) ||
    !Array.isArray(value.presets) ||
    value.presets.length > BACKUP_LIMITS.maxMixPresets
  ) {
    throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
  }
  for (const [id, override] of Object.entries(value.overrides)) {
    if (
      !assertString(id, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
      !isObject(override)
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    validatePresetWeights(override.weights, override.criteriaVersion);
  }
  for (const preset of value.presets as unknown[]) {
    if (
      !isObject(preset) ||
      !assertString(preset.id, { maxLength: BACKUP_LIMITS.maxIdLength }) ||
      !assertString(preset.name, { maxLength: BACKUP_LIMITS.maxNameLength }) ||
      (preset.createdAt !== undefined &&
        !assertString(preset.createdAt, {
          allowEmpty: true,
          maxLength: BACKUP_LIMITS.maxTimestampLength,
        }))
    ) {
      throw new BackupValidationError(BACKUP_ERROR_MESSAGES.invalidData);
    }
    validatePresetWeights(preset.weights, preset.criteriaVersion);
  }
}
