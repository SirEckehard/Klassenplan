// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import type { Student } from '@/types';
import {
  generateId,
  logError,
  MAX_PARTNER_WISHES,
  MAX_STUDENTS,
} from '@/utils';
import { normalizeCsvHeader } from '@/utils/data/csvNormalization';
import {
  CsvImportError,
  diagnoseTooManyRows,
  formatColumnList,
} from '@/utils/csv/csvImportDiagnostics';
import { CLASS_VARIANTS } from '@/utils/csv/csvColumnVocabulary';
import {
  applyCsvPreset,
  detectCsvPreset,
} from '@/utils/csv/csvPresetDetection';
import type { CsvPreset } from '@/utils/csv/csvPresets';
import type { CsvParseResult, NameColumnMode } from '@/utils/csv/csvTypes';
import { parseCsvRecords, type ParseCsvOptions } from '@/utils/csv/csvRecords';
import {
  buildHeaderIndex,
  findHeightCellValue,
  findLanguageSkillCellValue,
  findSocialRoleCellValue,
  mapNeeds,
  mapToGender,
  parseBooleanCell,
  parseHeightCell,
  parseLanguageSkillCell,
  parseSocialRoleCell,
  readAliasCell,
} from '@/utils/csv/csvCells';
import {
  detectNameColumns,
  extractName,
  findHeader,
  reorderSurnameFirst,
  usesSurnameFirst,
} from '@/utils/csv/csvNames';

export { hasRecognizedCsvHeaders } from '@/utils/csv/csvColumnVocabulary';
export type {
  CsvImportSelection,
  CsvParseResult,
  NameColumnInfo,
  NameColumnMode,
} from '@/utils/csv/csvTypes';
// Kept at their old address: the import and its tests read them from here.
export {
  parseCsvRecords,
  resetCsvWorkerStateForTests,
  shouldUseCsvWorker,
} from '@/utils/csv/csvRecords';
export {
  detectNameColumns,
  needsNameColumnSelection,
} from '@/utils/csv/csvNames';

const CSV_PARSING_CONTEXT = 'csvUtils';

/** Header of the class column, if the file carries one. */
export const findCsvClassKey = (
  headers: readonly string[],
): string | undefined => findHeader(headers, CLASS_VARIANTS);

/**
 * Distinct class names in a parsed file, in the order they first appear.
 *
 * Exports from school administration systems regularly hold several classes —
 * sometimes a whole school. Empty cells are ignored, so a single-class file
 * with a few blanks still counts as one class.
 */
export const collectCsvClassNames = (result: CsvParseResult): string[] => {
  const headers = (result.meta?.fields ?? []).map((field) =>
    normalizeCsvHeader(field),
  );
  const classKey = findCsvClassKey(headers);
  if (!classKey) return [];

  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(result.data) ? result.data : []) {
    if (row == null || typeof row !== 'object') continue;
    const value = String(row[classKey] ?? '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    names.push(value);
  }
  return names;
};

type ParseStudentsOptions = ParseCsvOptions & {
  /**
   * Import only the rows of this class. Ignored when the file has no class
   * column, or when no row carries that name.
   */
  className?: string;
  /** Set to false to import a recognised export without its preset. */
  usePreset?: boolean;
  /** Reports the preset that was applied, so a caller can name it in a toast. */
  onPresetApplied?: (preset: CsvPreset) => void;
};

/**
 * Parse a CSV file with flexible header names into student objects.
 * @param file CSV file uploaded by the user
 * @param nameMode Optional name column mode (firstName, lastName, fullName)
 * @returns Promise resolving to an array of students
 */
export async function parseCsvFlexible(
  file: File,
  nameMode?: NameColumnMode,
  options?: ParseStudentsOptions,
): Promise<Student[]> {
  const rawResult = await parseCsvRecords(file, {
    useWorker: options?.useWorker,
    previewRows: options?.previewRows,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    encoding: options?.encoding,
  });

  try {
    // A recognised export is translated into Klassenplan's own column
    // vocabulary first; everything below is the unchanged import path.
    const match =
      options?.usePreset === false
        ? null
        : detectCsvPreset(rawResult.meta?.fields ?? []);
    const parseResult = match
      ? applyCsvPreset(rawResult, match.preset)
      : rawResult;
    if (match) {
      options?.onPresetApplied?.(match.preset);
    }

    // Detect name columns from headers
    const headers =
      parseResult.meta?.fields?.map((field) => normalizeCsvHeader(field)) || [];
    const nameInfo = detectNameColumns(headers);
    const headerIndex = buildHeaderIndex(headers);

    const allRows = Array.isArray(parseResult.data) ? parseResult.data : [];
    // Narrowing to one class has to happen before the size check — otherwise a
    // whole-school export is rejected for being too large instead of asking
    // which class was meant.
    const classKey = options?.className ? findCsvClassKey(headers) : undefined;
    const rows =
      classKey && options?.className
        ? allRows.filter(
            (row) =>
              row != null &&
              typeof row === 'object' &&
              String(row[classKey] ?? '').trim() === options.className,
          )
        : allRows;

    if (rows.length > MAX_STUDENTS) {
      throw new CsvImportError(diagnoseTooManyRows(rows.length, MAX_STUDENTS));
    }

    if (!nameInfo) {
      throw new CsvImportError({
        messageKey: 'toast:csv.noNameColumn',
        values: {
          fileName: file.name,
          columns: formatColumnList(parseResult.meta?.fields ?? []),
        },
        offerFormatHelp: true,
      });
    }

    // First pass: create all students without partner references
    const studentsWithPartnerNames: Array<{
      student: Student;
      wishPartnerNames: string[];
      avoidPartnerNames: string[];
    }> = [];

    // Names are extracted up front: whether a column reads "Nachname, Vorname"
    // can only be judged across the whole list, never row by row.
    const extractedNames = rows.map((row) =>
      row != null && typeof row === 'object'
        ? extractName(row, nameInfo, nameMode)
        : '',
    );
    const surnameFirst = usesSurnameFirst(extractedNames);

    for (const [index, row] of rows.entries()) {
      if (row == null || typeof row !== 'object') continue;
      const extracted = extractedNames[index];
      const name = surnameFirst ? reorderSurnameFirst(extracted) : extracted;
      if (!name) continue;

      const gender = mapToGender(readAliasCell(row, headerIndex, 'gender'));
      const needs = mapNeeds(readAliasCell(row, headerIndex, 'specialNeeds'));
      const strong =
        parseBooleanCell(
          readAliasCell(row, headerIndex, 'performanceStrong'),
        ) || needs.performanceStrong;
      const weak =
        parseBooleanCell(readAliasCell(row, headerIndex, 'performanceWeak')) ||
        needs.performanceWeak;
      const heightValue = findHeightCellValue(row);
      const height = parseHeightCell(heightValue);

      // Parse wish/avoid partner names (comma-separated)
      const parsePartnerNames = (value: unknown): string[] => {
        if (!value) return [];
        return String(value)
          .split(',')
          .map((n) => n.trim())
          .filter((n) => n.length > 0);
      };

      const wishPartnerNames = parsePartnerNames(
        readAliasCell(row, headerIndex, 'wishPartner'),
      );
      const avoidPartnerNames = parsePartnerNames(
        readAliasCell(row, headerIndex, 'avoidPartner'),
      );

      // Create base student without performance flags
      const baseStudent = {
        id: generateId(),
        name,
        restless:
          parseBooleanCell(readAliasCell(row, headerIndex, 'restless')) ||
          needs.restless,
        shy:
          parseBooleanCell(readAliasCell(row, headerIndex, 'shy')) || needs.shy,
        concentrationIssues:
          parseBooleanCell(
            readAliasCell(row, headerIndex, 'concentrationIssues'),
          ) || needs.concentrationIssues,
        needsFrontSeat:
          parseBooleanCell(readAliasCell(row, headerIndex, 'needsFrontSeat')) ||
          needs.needsFrontSeat,
        height,
        prefersWindow: parseBooleanCell(
          readAliasCell(row, headerIndex, 'prefersWindow'),
        ),
        prefersDoor: parseBooleanCell(
          readAliasCell(row, headerIndex, 'prefersDoor'),
        ),
        needsFreeNeighbourSeat: parseBooleanCell(
          readAliasCell(row, headerIndex, 'needsFreeNeighbourSeat'),
        ),
        leftHanded: parseBooleanCell(
          readAliasCell(row, headerIndex, 'leftHanded'),
        ),
        languageSkill: parseLanguageSkillCell(findLanguageSkillCellValue(row)),
        socialRole: parseSocialRoleCell(findSocialRoleCellValue(row)),
        wishPartnerIds: [] as string[],
        avoidPartnerIds: [] as string[],
      };

      let student: Student;
      if (strong && !weak) {
        student = {
          ...baseStudent,
          performanceStrong: true,
          performanceWeak: false,
        };
      } else if (weak && !strong) {
        student = {
          ...baseStudent,
          performanceStrong: false,
          performanceWeak: true,
        };
      } else {
        student = {
          ...baseStudent,
          performanceStrong: false,
          performanceWeak: false,
        };
      }
      if (gender) student.gender = gender;

      studentsWithPartnerNames.push({
        student,
        wishPartnerNames,
        avoidPartnerNames,
      });
    }

    // Second pass: resolve partner names to IDs
    const nameToId = new Map<string, string>();
    for (const { student } of studentsWithPartnerNames) {
      nameToId.set(student.name.toLowerCase(), student.id);
    }

    const students = studentsWithPartnerNames.map(
      ({ student, wishPartnerNames, avoidPartnerNames }) => {
        // Resolve wish partner names to IDs, as many as the inspector allows
        const wishPartnerIds: string[] = [];
        for (const partnerName of wishPartnerNames) {
          const partnerId = nameToId.get(partnerName.toLowerCase());
          if (
            partnerId &&
            partnerId !== student.id &&
            wishPartnerIds.length < MAX_PARTNER_WISHES
          ) {
            wishPartnerIds.push(partnerId);
          }
        }

        // Resolve avoid partner names to IDs, as many as the inspector allows
        const avoidPartnerIds: string[] = [];
        for (const partnerName of avoidPartnerNames) {
          const partnerId = nameToId.get(partnerName.toLowerCase());
          if (
            partnerId &&
            partnerId !== student.id &&
            avoidPartnerIds.length < MAX_PARTNER_WISHES
          ) {
            avoidPartnerIds.push(partnerId);
          }
        }

        return {
          ...student,
          wishPartnerIds,
          avoidPartnerIds,
          // Keep legacy fields in sync for backward compatibility
          wishPartnerId: wishPartnerIds[0] ?? null,
          avoidPartnerId: avoidPartnerIds[0] ?? null,
        };
      },
    );
    return students;
  } catch (error) {
    logError(
      'CSV parsing failed during transformation',
      { error },
      CSV_PARSING_CONTEXT,
    );
    throw error;
  }
}
