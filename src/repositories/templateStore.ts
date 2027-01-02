// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The room templates on the device: one list for every class under
 * `DB_KEYS.classroomTemplates`, so "delete all data" wipes it with the rest.
 * Every change notes it for the backup reminder.
 *
 * The repository's template methods run these through its
 * `withErrorHandling`, behind the same lock as every write of a class: a
 * lock of their own would let a template write overtake a class write it
 * waits for today. That lock holds within one window; a change of the list
 * reads and writes it in one transaction, so another window's lands before or
 * after and is never written over.
 */
import { readValue, updateValue, writeValue } from './idbClient';
import type { ClassroomScene, ClassroomTemplate } from '@/types';
import { noteDataChanged } from '@/utils/data/backupReminder';
import { DB_KEYS } from '@/utils/data/storageKeys';

/** The stored list; undefined while none was ever written. */
export const readTemplates = () =>
  readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates);

/** Changes the list in one transaction. */
async function changeTemplates(
  change: (templates: ClassroomTemplate[]) => ClassroomTemplate[],
): Promise<void> {
  await updateValue<ClassroomTemplate[]>(
    DB_KEYS.classroomTemplates,
    (current) => change(current ?? []),
  );
  noteDataChanged();
}

export async function appendTemplate(
  template: ClassroomTemplate,
): Promise<ClassroomTemplate> {
  await changeTemplates((templates) => [...templates, template]);
  return template;
}

export async function writeTemplates(
  templates: ClassroomTemplate[],
): Promise<void> {
  await writeValue(DB_KEYS.classroomTemplates, templates);
  noteDataChanged();
}

/**
 * Puts one template back as it was, at `index` where it is gone, or takes it
 * away with `null`; the others stay as they are.
 */
export const putTemplateBack = (
  id: number,
  template: ClassroomTemplate | null,
  index: number,
): Promise<void> =>
  changeTemplates((templates) => {
    const standing = templates.findIndex((entry) => entry.id === id);
    const others = templates.filter((entry) => entry.id !== id);
    const at = standing === -1 ? index : standing;
    return template
      ? [...others.slice(0, at), template, ...others.slice(at)]
      : others;
  });

export const setTemplateScene = (
  id: number,
  scene: ClassroomScene,
): Promise<void> =>
  changeTemplates((templates) =>
    templates.map((entry) => (entry.id === id ? { ...entry, scene } : entry)),
  );

export const removeTemplate = (id: number): Promise<void> =>
  changeTemplates((templates) => templates.filter((entry) => entry.id !== id));

export const setTemplateName = (id: number, newName: string): Promise<void> =>
  changeTemplates((templates) =>
    templates.map((entry) =>
      entry.id === id ? { ...entry, name: newName } : entry,
    ),
  );
