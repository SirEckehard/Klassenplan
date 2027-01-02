// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import i18n from '@/i18n';
import type {
  BackupContents,
  BackupPart,
} from '@/utils/validation/backupLimits';
import { resolveLocale } from '../dateTimeFormat';

const CONTENT_KEYS = {
  classes: 'common:dialogs.facts.classes',
  templates: 'common:dialogs.facts.templates',
  photos: 'common:dialogs.facts.photos',
} as const;

/** What a backup holds, in a few words: "6 Klassen, 3 Vorlagen, 148 Fotos". */
export const describeBackupContents = (contents: BackupContents): string =>
  (['classes', 'templates', 'photos'] as const)
    .filter((key) => contents[key] > 0)
    .map((key) =>
      [contents[key], i18n.t(CONTENT_KEYS[key], { count: contents[key] })].join(
        '\u00a0',
      ),
    )
    .join(', ');

/** What a backup lacks, as part of a sentence: "Fotos und Dienste". */
export const describeMissingParts = (missing: readonly BackupPart[]): string =>
  new Intl.ListFormat(resolveLocale(i18n.language), {
    style: 'long',
    type: 'conjunction',
  }).format(missing.map((part) => i18n.t(`toast:backup.parts.${part}`)));
