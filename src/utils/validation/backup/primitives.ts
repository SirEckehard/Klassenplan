// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The checks every validator of the backup builds on: an object, a number in a
 * range, a string of a length. They answer true or false; the validators throw.
 */

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function ensureFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function ensureInteger(value: unknown): value is number {
  return ensureFiniteNumber(value) && Number.isInteger(value);
}

export function ensureNumberInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return ensureFiniteNumber(value) && value >= min && value <= max;
}

export function ensureIntegerInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return ensureInteger(value) && value >= min && value <= max;
}

export function assertString(
  value: unknown,
  {
    allowEmpty = false,
    maxLength,
  }: { allowEmpty?: boolean; maxLength: number },
): value is string {
  if (typeof value !== 'string') return false;
  if (!allowEmpty && value.length === 0) return false;
  return value.length <= maxLength;
}

export function assertOptionalString(
  value: unknown,
  options: { allowEmpty?: boolean; maxLength: number },
): value is string | null | undefined {
  if (value === undefined || value === null) {
    return true;
  }
  return assertString(value, options);
}
