// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Reading the cells of a student's row: gender, name, needs, yes and no,
 * height, language level and social role, each in the words a school's export
 * may use.
 */
import type {
  HeightCategory,
  LanguageSkillLevel,
  SocialRole,
  Student,
} from '@/types';
import { MAX_STUDENT_NAME_LENGTH } from '@/utils';
import { normalizeHeaderKey } from '@/utils/data/csvNormalization';
import {
  COLUMN_ALIASES,
  HEIGHT_KEY_PATTERNS,
  LANGUAGE_SKILL_KEY_PATTERNS,
  SOCIAL_ROLE_KEY_PATTERNS,
  type CsvAliasColumn,
} from '@/utils/csv/csvColumnVocabulary';

/**
 * Map arbitrary gender labels to standardized values.
 * @param value Raw gender cell value
 * @returns Normalized gender string
 */
export const mapToGender = (
  value: unknown,
): 'boy' | 'girl' | 'diverse' | undefined => {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (['mädchen', 'girl', 'female', 'w', 'weiblich', 'f', 'frau'].includes(v))
    return 'girl';
  if (['junge', 'boy', 'male', 'm', 'männlich', 'mann'].includes(v))
    return 'boy';
  if (['divers', 'diverse', 'd', 'non-binary', 'nonbinary', 'nb'].includes(v))
    return 'diverse';
  if (v.startsWith('w')) return 'girl';
  return undefined;
};

// eslint-disable-next-line no-control-regex -- We intentionally strip ASCII control characters from imported names
const CONTROL_CHAR_PATTERN = /[\x00-\x1F\x7F]/g;
const SCRIPT_TAG_PATTERN = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_TAG_PATTERN = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const GENERIC_TAG_PATTERN = /<\/?[^>]+>/g;
const MULTIPLE_WHITESPACE_PATTERN = /\s+/g;

/**
 * Sanitize free-text student names imported via CSV.
 * Removes script/style blocks, plain HTML tags, control characters
 * and trims excessive whitespace to reduce XSS/CSV injection risk.
 */
export const sanitizeStudentName = (value: unknown): string => {
  const raw = String(value ?? '');
  const normalized = raw
    .normalize('NFKC')
    .replace(SCRIPT_TAG_PATTERN, ' ')
    .replace(STYLE_TAG_PATTERN, ' ')
    .replace(GENERIC_TAG_PATTERN, ' ')
    .replace(CONTROL_CHAR_PATTERN, ' ')
    .replace(MULTIPLE_WHITESPACE_PATTERN, ' ')
    .trim();

  if (!normalized) {
    return '';
  }

  if (normalized.length <= MAX_STUDENT_NAME_LENGTH) {
    return normalized;
  }
  // `slice` cuts by UTF-16 code units and would leave the high half of a
  // surrogate pair behind — an emoji in a long name renders as a replacement
  // character from then on. (`errorReport.ts` carries its own copy of this;
  // that module is deliberately import-free to keep the entry chunk intact.)
  const cut = normalized.slice(0, MAX_STUDENT_NAME_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
};

/**
 * An entry that asks for a front seat: hearing or sight at the start of a word
 * ("Hörgerät", "hört schlecht", "Sehschwäche"), hard of hearing or deaf, glasses
 * ("Lesebrille") or "front". A word only containing "hör" or "seh" does not
 * count — "gehört", and "sehr" in front of any other entry.
 */
const FRONT_SEAT_NEED =
  /(?:^|[^\p{L}])(?:hör|seh(?!r))|schwerhör|gehörlos|brille|front/u;

/**
 * Convert a CSV "special needs" cell into boolean flags.
 * @param value Raw CSV cell value
 * @returns Object with special need flags
 */
export const mapNeeds = (
  value: unknown,
): Pick<
  Student,
  | 'restless'
  | 'shy'
  | 'concentrationIssues'
  | 'needsFrontSeat'
  | 'performanceStrong'
  | 'performanceWeak'
> => {
  // "sehr unruhig" is still "unruhig": a degree in front of an entry does
  // not keep it from counting.
  const parts = String(value ?? '')
    .split(',')
    .map((p) =>
      p
        .trim()
        .toLowerCase()
        .replace(/^(?:sehr|very)\s+/, ''),
    );
  const includesAny = (candidates: string[]): boolean =>
    candidates.some((candidate) => parts.includes(candidate));
  return {
    restless: includesAny(['unruhig', 'restless']),
    shy: includesAny(['schüchtern', 'shy']),
    concentrationIssues: includesAny([
      'konzentration',
      'ablenkbarkeit',
      'distracted',
      'distractible',
    ]),
    needsFrontSeat: parts.some((p) => FRONT_SEAT_NEED.test(p)),
    performanceStrong: includesAny(['leistungsstark', 'high performer']),
    performanceWeak: includesAny(['leistungsschwach', 'low performer']),
  };
};

/**
 * Interpret common truthy strings within a CSV cell.
 * Accepts "ja", "yes" or "1" (case-insensitive) as true.
 */
export const parseBooleanCell = (value: unknown): boolean => {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  return v === 'ja' || v === 'yes' || v === '1';
};

/**
 * Index of the file's headings by their normalized form.
 *
 * Row keys arrive trimmed and lower-cased (see {@link normalizeCsvHeader}) but
 * keep their umlauts, spaces and punctuation, while the shared vocabulary is
 * written in {@link normalizeHeaderKey} form. This index bridges the two, so
 * "Vordere Plätze", "vordere plaetze" and "Vordere-Plaetze" all reach the same
 * column. Several headings can normalize to the same key, hence the array.
 */
type CsvHeaderIndex = ReadonlyMap<string, readonly string[]>;

export const buildHeaderIndex = (fields: readonly string[]): CsvHeaderIndex => {
  const index = new Map<string, string[]>();
  for (const field of fields) {
    const key = normalizeHeaderKey(field);
    if (!key) continue;
    const existing = index.get(key);
    if (existing) {
      existing.push(field);
    } else {
      index.set(key, [field]);
    }
  }
  return index;
};

/**
 * Read the first non-empty cell whose header matches one of the column's
 * aliases. Empty cells are skipped rather than returned, so a sheet carrying
 * several accepted spellings (e.g. "Ablenkbarkeit" and "Konzentration") still
 * resolves to whichever column the teacher actually filled in.
 */
export const readAliasCell = (
  row: Record<string, unknown>,
  headers: CsvHeaderIndex,
  column: CsvAliasColumn,
): unknown => {
  for (const alias of COLUMN_ALIASES[column]) {
    for (const field of headers.get(alias) ?? []) {
      const value = row[field];
      if (
        value !== undefined &&
        value !== null &&
        String(value).trim() !== ''
      ) {
        return value;
      }
    }
  }
  return undefined;
};

export const findHeightCellValue = (
  row: Record<string, unknown>,
): unknown | undefined => {
  for (const [key, value] of Object.entries(row)) {
    const normalized = normalizeHeaderKey(key);
    if (!normalized) continue;
    if (HEIGHT_KEY_PATTERNS.some((pattern) => normalized.includes(pattern))) {
      return value;
    }
  }
  return undefined;
};

/**
 * Only the two ends count: a middle height — "mittel", or 151 to 174 cm —
 * needs no particular seat and comes in as no height at all.
 */
export const parseHeightCell = (value: unknown): HeightCategory | undefined => {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return undefined;
  }

  const normalized = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');

  const numericCandidate = parseFloat(
    normalized.replace(/[^0-9.,-]/g, '').replace(',', '.'),
  );
  if (!Number.isNaN(numericCandidate) && numericCandidate > 0) {
    let centimeters = numericCandidate;
    if (centimeters > 0 && centimeters <= 3.5) {
      centimeters *= 100;
    }
    if (centimeters > 30) {
      if (centimeters <= 150) return 'small';
      if (centimeters >= 175) return 'tall';
      return undefined;
    }
  }

  const includes = (patterns: string[]): boolean =>
    patterns.some((pattern) => normalized.includes(pattern));

  if (
    normalized === 's' ||
    normalized === 'xs' ||
    includes(['klein', 'kurz', 'short', 'small', 'petit', 'niedrig'])
  ) {
    return 'small';
  }

  // Before the words for tall, which "mittelgroß" contains.
  if (
    normalized === 'm' ||
    includes(['mittel', 'medium', 'average', 'normal'])
  ) {
    return undefined;
  }

  if (
    normalized === 'l' ||
    normalized === 'xl' ||
    includes(['gross', 'tall', 'lang', 'hoch', 'grossgewachsen'])
  ) {
    return 'tall';
  }

  return undefined;
};

/**
 * Parse language skill level from CSV cell.
 * Recognizes German and English labels.
 */
const LANGUAGE_SKILL_PATTERNS: Record<LanguageSkillLevel, string[]> = {
  native: [
    'erstsprache',
    'first language',
    'muttersprache',
    'native',
    'muttersprachlich',
    'deutsch',
  ],
  fluent: ['fliessend', 'fließend', 'fluent', 'c1', 'c2'],
  intermediate: ['fortgeschritten', 'intermediate', 'b1', 'b2'],
  beginner: ['anfanger', 'anfänger', 'beginner', 'a1', 'a2'],
  daz: [
    'daz',
    'daf',
    'zweitsprache',
    'fremdsprache',
    'forderung',
    'förderung',
    'language support',
  ],
};

/**
 * Order in which the levels are tried; the first match wins.
 *
 * Language support comes first because its markers are more specific than the
 * bare `deutsch` that identifies a native speaker: "Deutsch als Zweitsprache"
 * and "Deutsch als Fremdsprache" describe a student who needs support, and were
 * read as native while `native` was checked first.
 */
const LANGUAGE_SKILL_MATCH_ORDER: readonly LanguageSkillLevel[] = [
  'daz',
  'native',
  'fluent',
  'intermediate',
  'beginner',
];

export const parseLanguageSkillCell = (
  value: unknown,
): LanguageSkillLevel | undefined => {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;

  const normalized = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');

  return LANGUAGE_SKILL_MATCH_ORDER.find((level) =>
    LANGUAGE_SKILL_PATTERNS[level].some((pattern) =>
      normalized.includes(pattern),
    ),
  );
};

export const findLanguageSkillCellValue = (
  row: Record<string, unknown>,
): unknown | undefined => {
  for (const [key, value] of Object.entries(row)) {
    const normalized = normalizeHeaderKey(key);
    if (!normalized) continue;
    if (
      LANGUAGE_SKILL_KEY_PATTERNS.some((pattern) =>
        normalized.includes(pattern),
      )
    ) {
      return value;
    }
  }
  return undefined;
};

/**
 * Parse social role from CSV cell.
 * Recognizes German and English labels.
 */
const SOCIAL_ROLE_PATTERNS: Record<SocialRole, string[]> = {
  mediator: ['mediator', 'vermittler', 'schlichtend', 'beruhigend'],
  leader: ['anfuhrer', 'anführer', 'leader', 'fuhrungspersonlichkeit'],
  loner: ['einzelganger', 'einzelgänger', 'loner', 'introvertiert'],
  socialHub: ['mittelpunkt', 'socialhub', 'social hub', 'beliebt', 'popular'],
};

export const parseSocialRoleCell = (value: unknown): SocialRole | undefined => {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;

  const normalized = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');

  // Check for "neutral" explicitly
  if (
    normalized === 'neutral' ||
    normalized === 'keine' ||
    normalized === 'none'
  ) {
    return undefined;
  }

  for (const [role, patterns] of Object.entries(SOCIAL_ROLE_PATTERNS)) {
    if (patterns.some((p) => normalized.includes(p))) {
      return role as SocialRole;
    }
  }
  return undefined;
};

export const findSocialRoleCellValue = (
  row: Record<string, unknown>,
): unknown | undefined => {
  for (const [key, value] of Object.entries(row)) {
    const normalized = normalizeHeaderKey(key);
    if (!normalized) continue;
    // Avoid matching 'role' if it's part of other column names
    if (
      SOCIAL_ROLE_KEY_PATTERNS.some((pattern) => normalized.includes(pattern))
    ) {
      return value;
    }
  }
  return undefined;
};
