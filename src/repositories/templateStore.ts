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
 * waits for today.
 */
import { readValue, writeValue } from './idbClient';
import type { ClassroomScene, ClassroomTemplate } from '@/types';
import { noteDataChanged } from '@/utils/data/backupReminder';
import { DB_KEYS } from '@/utils/data/storageKeys';

/** The stored list; undefined while none was ever written. */
export const readTemplates = () =>
  readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates);

export async function appendTemplate(
  template: ClassroomTemplate,
): Promise<ClassroomTemplate> {
  const existing =
    (await readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates)) || [];
  const updated = [...existing, template];
  await writeValue(DB_KEYS.classroomTemplates, updated);
  noteDataChanged();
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
export async function putTemplateBack(
  id: number,
  template: ClassroomTemplate | null,
  index: number,
): Promise<void> {
  const templates =
    (await readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates)) || [];
  const standing = templates.findIndex((entry) => entry.id === id);
  const others = templates.filter((entry) => entry.id !== id);
  const at = standing === -1 ? index : standing;
  await writeValue(
    DB_KEYS.classroomTemplates,
    template ? [...others.slice(0, at), template, ...others.slice(at)] : others,
  );
  noteDataChanged();
}

export async function setTemplateScene(
  id: number,
  scene: ClassroomScene,
): Promise<void> {
  const templates =
    (await readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates)) || [];
  const next = templates.map((entry) =>
    entry.id === id ? { ...entry, scene } : entry,
  );
  await writeValue(DB_KEYS.classroomTemplates, next);
  noteDataChanged();
}

export async function removeTemplate(id: number): Promise<void> {
  const templates =
    (await readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates)) || [];
  const filtered = templates.filter((entry) => entry.id !== id);
  await writeValue(DB_KEYS.classroomTemplates, filtered);
  noteDataChanged();
}

export async function setTemplateName(
  id: number,
  newName: string,
): Promise<void> {
  const templates =
    (await readValue<ClassroomTemplate[]>(DB_KEYS.classroomTemplates)) || [];
  const updated = templates.map((entry) =>
    entry.id === id ? { ...entry, name: newName } : entry,
  );
  await writeValue(DB_KEYS.classroomTemplates, updated);
  noteDataChanged();
}
