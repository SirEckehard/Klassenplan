// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The name columns of a CSV: which ones hold the names, whether the teacher has
 * to choose, and a full name read from them, "Nachname, Vorname" turned round.
 */
import { normalizeHeaderKey } from '@/utils/data/csvNormalization';
import {
  FIRST_NAME_VARIANTS,
  FULL_NAME_VARIANTS,
  LAST_NAME_VARIANTS,
} from '@/utils/csv/csvColumnVocabulary';
import type { NameColumnInfo, NameColumnMode } from '@/utils/csv/csvTypes';
import { sanitizeStudentName } from './csvCells';

/** First header matching one of the variants, compared accent-insensitively. */
export const findHeader = (
  headers: readonly string[],
  variants: readonly string[],
): string | undefined =>
  headers.find((header) => variants.includes(normalizeHeaderKey(header)));

/**
 * Detect available name columns in CSV headers
 * @param headers Normalized CSV headers (lowercase)
 * @returns Information about detected name columns
 */
export function detectNameColumns(headers: string[]): NameColumnInfo | null {
  const firstNameKey = findHeader(headers, FIRST_NAME_VARIANTS);
  let lastNameKey = findHeader(headers, LAST_NAME_VARIANTS);
  let fullNameKey = findHeader(headers, FULL_NAME_VARIANTS);

  // A bare "Name" sitting next to a "Vorname" is the surname, not the whole
  // name — that is how WebUntis and most German school exports label their
  // columns. Reading it as a full name imported the class as a list of
  // surnames, and left "Vorname + Nachname" unreachable in the dialog.
  if (fullNameKey && firstNameKey && !lastNameKey) {
    lastNameKey = fullNameKey;
    fullNameKey = undefined;
  }

  // No name columns found at all
  if (!firstNameKey && !lastNameKey && !fullNameKey) {
    return null;
  }

  return {
    hasFirstName: !!firstNameKey,
    hasLastName: !!lastNameKey,
    hasFullName: !!fullNameKey,
    firstNameKey,
    lastNameKey,
    fullNameKey,
  };
}

/**
 * Check if name column selection dialog is needed
 * @param nameInfo Detected name column information
 * @returns True if user should choose between multiple name columns
 */
export function needsNameColumnSelection(
  nameInfo: NameColumnInfo | null,
): boolean {
  if (!nameInfo) return false;

  // Count how many distinct types of name columns exist
  const distinctTypes = [
    nameInfo.hasFirstName,
    nameInfo.hasLastName,
    nameInfo.hasFullName,
  ].filter(Boolean).length;

  // Need selection if we have 2 or more distinct types
  // (e.g., both firstName and lastName columns)
  return distinctTypes >= 2;
}

/**
 * Extract name from CSV row based on mode and available columns
 * @param row CSV row data
 * @param nameInfo Detected name column information
 * @param mode Name column mode
 * @returns Extracted name or empty string
 */
export function extractName(
  row: Record<string, unknown>,
  nameInfo: NameColumnInfo,
  mode?: NameColumnMode,
): string {
  const readCell = (key?: string): string =>
    key ? String(row[key] ?? '').trim() : '';

  // If full name column exists and no mode specified, use it
  if (nameInfo.fullNameKey && !mode) {
    return sanitizeStudentName(readCell(nameInfo.fullNameKey));
  }

  // If only one type of name column exists, use it
  if (nameInfo.hasFullName && !nameInfo.hasFirstName && !nameInfo.hasLastName) {
    return sanitizeStudentName(readCell(nameInfo.fullNameKey));
  }
  if (nameInfo.hasFirstName && !nameInfo.hasLastName && !nameInfo.hasFullName) {
    return sanitizeStudentName(readCell(nameInfo.firstNameKey));
  }
  if (nameInfo.hasLastName && !nameInfo.hasFirstName && !nameInfo.hasFullName) {
    return sanitizeStudentName(readCell(nameInfo.lastNameKey));
  }

  // Multiple name columns exist - use mode or default to firstName
  const actualMode = mode || 'firstName';

  // An export carrying "Name" next to "Vorname" and "Nachname": take the
  // ready-made column rather than rebuilding the name from its parts.
  if (actualMode === 'nameColumn' && nameInfo.fullNameKey) {
    return sanitizeStudentName(readCell(nameInfo.fullNameKey));
  }

  if (actualMode === 'fullName') {
    // Combine first and last name
    const firstName = readCell(nameInfo.firstNameKey);
    const lastName = readCell(nameInfo.lastNameKey);
    const combined = `${firstName} ${lastName}`.trim();
    // Neither part present: fall back to the full-name column rather than
    // drop the name — a file's only name column may be a combined one.
    return sanitizeStudentName(combined || readCell(nameInfo.fullNameKey));
  }

  if (actualMode === 'firstName' && nameInfo.firstNameKey) {
    return sanitizeStudentName(readCell(nameInfo.firstNameKey));
  }

  if (actualMode === 'lastName' && nameInfo.lastNameKey) {
    return sanitizeStudentName(readCell(nameInfo.lastNameKey));
  }

  // Fallback: try any available column
  if (nameInfo.firstNameKey)
    return sanitizeStudentName(readCell(nameInfo.firstNameKey));
  if (nameInfo.lastNameKey)
    return sanitizeStudentName(readCell(nameInfo.lastNameKey));
  if (nameInfo.fullNameKey)
    return sanitizeStudentName(readCell(nameInfo.fullNameKey));

  return '';
}

/** "Nachname, Vorname" — exactly one comma, something on either side. */
const SURNAME_FIRST_PATTERN = /^\s*([^,]+?)\s*,\s*([^,]+?)\s*$/;

/**
 * True when *every* filled name reads "Nachname, Vorname".
 *
 * Demanding all of them is the point: a list where a single cell happens to
 * carry a comma must stay untouched, because reordering it would invent a name
 * the teacher never wrote.
 */
export const usesSurnameFirst = (names: readonly string[]): boolean => {
  const filled = names.filter((name) => name.trim().length > 0);
  return (
    filled.length > 0 &&
    filled.every((name) => SURNAME_FIRST_PATTERN.test(name))
  );
};

export const reorderSurnameFirst = (name: string): string => {
  const match = SURNAME_FIRST_PATTERN.exec(name);
  return match ? `${match[2]} ${match[1]}` : name;
};
