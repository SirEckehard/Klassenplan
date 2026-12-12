// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The rows of an entry's menu in "Bibliothek", by kind: which rows there are,
 * which are greyed out with what reason, and what choosing one does.
 */
import type { TFunction } from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import { libraryMenuItems, type LibraryMenuActions } from '../libraryMenuItems';
import type { LibraryNode } from '../libraryColumns';
import type { MixRecipe } from '@/utils';

// The keys themselves: the rows are told apart by what they say.
const t = ((key: string) => key) as unknown as TFunction;

const ownPreset: MixRecipe = {
  id: 'own-1',
  builtin: null,
  name: 'Mein',
  weights: {},
};
const shippedPreset: MixRecipe = {
  id: 'standard',
  builtin: 'standard',
  weights: {},
};
const changedPreset: MixRecipe = { ...shippedPreset, changed: true };

const actions = (
  overrides: Partial<LibraryMenuActions> = {},
): LibraryMenuActions => ({
  t,
  hasOpenClass: true,
  openNode: vi.fn(async () => undefined),
  requestRename: vi.fn(),
  requestRemoval: vi.fn(async () => undefined),
  showInspector: vi.fn(),
  requestPanelPart: vi.fn(),
  edit: vi.fn(async () => undefined),
  mixFits: () => true,
  roomRemovalHint: () => null,
  presetOf: (presetId) =>
    [ownPreset, shippedPreset].find((preset) => preset.id === presetId),
  restorePreset: vi.fn(async () => undefined),
  ...overrides,
});

const labels = (node: LibraryNode, given = actions()) =>
  libraryMenuItems(node, given).map((item) => item.label);

const row = (node: LibraryNode, label: string, given = actions()) => {
  const item = libraryMenuItems(node, given).find(
    (entry) => entry.label === label,
  );
  if (!item) throw new Error(`no row ${label}`);
  return item;
};

const room: LibraryNode = { kind: 'room', classId: 'c1', roomId: 'r1' };
const plan: LibraryNode = { kind: 'plan', classId: 'c1', planId: 'p1' };
const mix: LibraryNode = { kind: 'mix', classId: 'c1', mixId: 7 };
const template: LibraryNode = { kind: 'template', templateId: 3 };

describe('libraryMenuItems', () => {
  it('opens, renames and deletes a class', () => {
    const node: LibraryNode = { kind: 'class', classId: 'c1' };
    const given = actions();

    expect(labels(node, given)).toEqual([
      'library.open',
      'contextMenu.rename',
      'common.delete',
    ]);
    row(node, 'library.open', given).onSelect();
    row(node, 'contextMenu.rename', given).onSelect();
    row(node, 'common.delete', given).onSelect();
    expect(given.openNode).toHaveBeenCalledWith(node);
    expect(given.requestRename).toHaveBeenCalledWith(node);
    expect(given.requestRemoval).toHaveBeenCalledWith(node);
    expect(row(node, 'common.delete', given).danger).toBe(true);
  });

  it('keeps a room as a template from its panel and says why it cannot go', () => {
    const given = actions({
      roomRemovalHint: () => 'library.room.deleteOpenHint',
    });

    expect(labels(room, given)).toEqual([
      'library.open',
      'contextMenu.rename',
      'contextMenu.saveAsTemplate',
      'common.delete',
    ]);
    row(room, 'contextMenu.saveAsTemplate', given).onSelect();
    expect(given.showInspector).toHaveBeenCalledWith('room:c1:r1');
    expect(given.requestPanelPart).toHaveBeenCalledWith(
      'room:c1:r1',
      'template',
    );
    expect(row(room, 'common.delete', given)).toMatchObject({
      disabled: true,
      hint: 'library.room.deleteOpenHint',
    });
  });

  it('duplicates a plan in its class', () => {
    const given = actions();

    expect(labels(plan, given)).toEqual([
      'library.open',
      'contextMenu.rename',
      'sceneInspector.duplicate',
      'common.delete',
    ]);
    row(plan, 'sceneInspector.duplicate', given).onSelect();
    expect(given.edit).toHaveBeenCalledWith('c1', {
      kind: 'duplicatePlan',
      planId: 'p1',
    });
  });

  it('greys out opening a mix that no longer fits its room', () => {
    expect(labels(mix)).toEqual(['library.open', 'common.delete']);
    expect(row(mix, 'library.open').disabled).toBe(false);
    expect(
      row(mix, 'library.open', actions({ mixFits: () => false })),
    ).toMatchObject({ disabled: true, hint: 'toast:mix.doesNotFit' });
  });

  it('opens a template as a room only while a class is open', () => {
    expect(labels(template)).toEqual([
      'library.openAsRoom',
      'contextMenu.rename',
      'common.delete',
    ]);
    expect(row(template, 'library.openAsRoom').disabled).toBe(false);
    expect(
      row(template, 'library.openAsRoom', actions({ hasOpenClass: false })),
    ).toMatchObject({ disabled: true, hint: 'library.openHintNoClass' });
  });

  it('renames and deletes an own preset, and restores a changed shipped one', () => {
    const own: LibraryNode = { kind: 'preset', presetId: 'own-1' };
    const shipped: LibraryNode = { kind: 'preset', presetId: 'standard' };
    const given = actions({
      presetOf: (presetId) =>
        presetId === 'standard' ? changedPreset : ownPreset,
    });

    expect(labels(own)).toEqual([
      'library.applyPreset',
      'contextMenu.rename',
      'common.delete',
    ]);
    expect(labels(shipped)).toEqual(['library.applyPreset']);
    expect(labels(shipped, given)).toEqual([
      'library.applyPreset',
      'mix.recipes.restore',
    ]);
    row(shipped, 'mix.recipes.restore', given).onSelect();
    expect(given.restorePreset).toHaveBeenCalledWith(changedPreset);
    expect(labels({ kind: 'preset', presetId: 'gone' }, actions())).toEqual([]);
  });

  it('has no menu for folders or for nothing', () => {
    expect(libraryMenuItems(undefined, actions())).toEqual([]);
    expect(labels({ kind: 'templates' })).toEqual([]);
    expect(labels({ kind: 'mixes', classId: 'c1' })).toEqual([]);
    expect(labels({ kind: 'neighbours', classId: 'c1' })).toEqual([]);
  });
});
