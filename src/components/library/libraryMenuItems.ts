// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import type { TFunction } from 'i18next';
import {
  ArrowCounterClockwiseIcon,
  ArrowSquareOutIcon,
  CopySimpleIcon,
  FloppyDiskIcon,
  PencilSimpleIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import type { ContextMenuItem } from '@/components/ui/navigation/ContextMenu';
import type { LibraryEdit } from '@/hooks/library/useClassLibrary';
import type { MixRecipe } from '@/utils';
import { libraryKey, type LibraryNode } from './libraryColumns';

/** What the menu of an entry does, as "Bibliothek" does it elsewhere. */
export interface LibraryMenuActions {
  t: TFunction;
  /** A template opens as a room and a preset applies to the open class. */
  hasOpenClass: boolean;
  openNode: (node: LibraryNode) => Promise<void>;
  requestRename: (node: LibraryNode) => void;
  requestRemoval: (node: LibraryNode) => Promise<void>;
  showInspector: (key: string) => void;
  /** Asks the entry's panel for its name field or its row as a template. */
  requestPanelPart: (key: string, kind: 'rename' | 'template') => void;
  edit: (classId: string, change: LibraryEdit) => Promise<unknown>;
  mixFits: (node: Extract<LibraryNode, { kind: 'mix' }>) => boolean;
  roomRemovalHint: (
    node: Extract<LibraryNode, { kind: 'room' }>,
  ) => string | null;
  presetOf: (presetId: string) => MixRecipe | undefined;
  restorePreset: (preset: MixRecipe) => Promise<void>;
}

/**
 * The rows of an entry's menu (a right-click, a long press, Shift+F10): what
 * its inspector, the status bar's button and the keys do, in one place. The
 * rows are taken when the menu opens; it closes before anything changes them.
 */
export function libraryMenuItems(
  node: LibraryNode | undefined,
  {
    t,
    hasOpenClass,
    openNode,
    requestRename,
    requestRemoval,
    showInspector,
    requestPanelPart,
    edit,
    mixFits,
    roomRemovalHint,
    presetOf,
    restorePreset,
  }: LibraryMenuActions,
): ContextMenuItem[] {
  if (!node) return [];
  const open = (label = t('library.open'), hint?: string) => ({
    label,
    icon: ArrowSquareOutIcon,
    shortcut: t('contextMenu.keys.open'),
    disabled: hint !== undefined,
    hint,
    onSelect: () => void openNode(node),
  });
  const rename = {
    label: t('contextMenu.rename'),
    icon: PencilSimpleIcon,
    shortcut: t('contextMenu.keys.rename'),
    onSelect: () => requestRename(node),
  };
  const remove = (hint?: string | null) => ({
    label: t('common.delete'),
    icon: TrashIcon,
    shortcut: t('contextMenu.keys.delete'),
    danger: true,
    disabled: !!hint,
    hint: hint ?? undefined,
    onSelect: () => void requestRemoval(node),
  });
  switch (node.kind) {
    case 'class':
      return [open(), rename, remove()];
    case 'room':
      return [
        open(),
        rename,
        {
          label: t('contextMenu.saveAsTemplate'),
          icon: FloppyDiskIcon,
          onSelect: () => {
            showInspector(libraryKey(node));
            requestPanelPart(libraryKey(node), 'template');
          },
        },
        remove(roomRemovalHint(node)),
      ];
    case 'plan':
      return [
        open(),
        rename,
        {
          label: t('sceneInspector.duplicate'),
          icon: CopySimpleIcon,
          onSelect: () =>
            void edit(node.classId, {
              kind: 'duplicatePlan',
              planId: node.planId,
            }),
        },
        remove(),
      ];
    case 'mix':
      return [
        open(undefined, mixFits(node) ? undefined : t('toast:mix.doesNotFit')),
        remove(),
      ];
    case 'template':
      return [
        open(
          t('library.openAsRoom'),
          hasOpenClass ? undefined : t('library.openHintNoClass'),
        ),
        rename,
        remove(),
      ];
    case 'preset': {
      const preset = presetOf(node.presetId);
      if (!preset) return [];
      const apply = open(
        t('library.applyPreset'),
        hasOpenClass ? undefined : t('library.openHintNoClass'),
      );
      if (!preset.builtin) return [apply, rename, remove()];
      return preset.changed
        ? [
            apply,
            {
              label: t('mix.recipes.restore'),
              icon: ArrowCounterClockwiseIcon,
              onSelect: () => void restorePreset(preset),
            },
          ]
        : [apply];
    }
    default:
      return [];
  }
}
