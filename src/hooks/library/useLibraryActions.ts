// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ENTITY_ICONS } from '@/components/shell/entityIcons';
import {
  libraryKey,
  presetLabel,
  type LibraryNode,
} from '@/components/library/libraryColumns';
import type { PlanMove } from '@/components/library/inspectors/PlanPanel';
import { roomFacts } from '@/components/ui/modals/confirmFacts';
import type { useClassDialogs } from '@/contexts/ClassDialogsContext';
import type {
  useSeatingPlanActions,
  useSeatingPlanState,
} from '@/contexts/SeatingPlanContext';
import type { useClassManagementContext } from '@/contexts/seatingPlan/ClassManagementContext';
import type {
  LibraryEdit,
  LibraryEditOutcome,
  useClassLibrary,
} from '@/hooks/library/useClassLibrary';
import type {
  LibraryStep,
  useLibraryHistory,
} from '@/hooks/library/useLibraryHistory';
import {
  subscribeToSharedImports,
  useShareFiles,
  type SharedImport,
} from '@/hooks/library/useShareFiles';
import type { useMixPresets } from '@/hooks/ui/useMixPresets';
import { withRecipe } from '@/hooks/ui/useMixRecipes';
import {
  addMixPreset,
  deleteMixPreset,
  setMixPresetOverride,
  updateMixPreset,
} from '@/repositories/mixPresetStore';
import { confirmDialog } from '@/services/ui/dialogs';
import type {
  ClassroomScene,
  ClassroomTemplate,
  EditableMixRecipeId,
  MixPresetWeights,
  UpdateClassMetadataPayload,
} from '@/types';
import {
  DEFAULT_CLASSROOM_SCENE,
  formatTime,
  fullRecipeWeights,
  isEditableBuiltin,
  logError,
  MAX_MIX_PRESETS,
  MAX_NAME_LENGTH,
  MAX_ROOMS_PER_CLASS,
  uniqueName,
  type MixRecipe,
  type NameProblem,
} from '@/utils';
import { hasShapeMismatch } from '@/utils/math/scene';
import { announce, showToast, TOAST_MESSAGES } from '@/utils/ui/toast';

const toProblem = (outcome: LibraryEditOutcome): NameProblem | null =>
  outcome.ok
    ? null
    : outcome.reason === 'taken' ||
        outcome.reason === 'empty' ||
        outcome.reason === 'too-long'
      ? outcome.reason
      : null;

type SeatingPlanState = ReturnType<typeof useSeatingPlanState>;
type SeatingPlanActions = ReturnType<typeof useSeatingPlanActions>;

export interface LibraryActionsInput {
  state: SeatingPlanState;
  actions: SeatingPlanActions;
  selectClass: ReturnType<typeof useClassManagementContext>['selectClass'];
  updateClassMetadata: ReturnType<
    typeof useClassManagementContext
  >['updateClassMetadata'];
  create: ReturnType<typeof useClassDialogs>['create'];
  requestDelete: ReturnType<typeof useClassDialogs>['requestDelete'];
  library: ReturnType<typeof useClassLibrary>;
  history: ReturnType<typeof useLibraryHistory>;
  /** The state, the actions and the path after an await. */
  latestRef: React.RefObject<{
    state: SeatingPlanState;
    actions: SeatingPlanActions;
    path: string[];
  }>;
  /** The path through the columns as it stands, and its last entry. */
  path: string[];
  currentKey: string;
  setChosenPath: (path: string[] | null) => void;
  templates: ClassroomTemplate[];
  setTemplates: (templates: ClassroomTemplate[]) => void;
  setTemplatesRevision: React.Dispatch<React.SetStateAction<number>>;
  presets: ReturnType<typeof useMixPresets>;
  presetOf: (presetId: string) => MixRecipe | undefined;
  /** Shows the entry's panel: the column from `lg` up, the drawer below. */
  showInspector: (key: string) => void;
  requestRenameOf: (key: string) => void;
  toLayer: (step: 1 | 2 | 3) => void;
}

/**
 * What "Bibliothek" does to its entries: opening one in the workspace,
 * adding, renaming, moving and deleting, and what a colleague's file brought.
 * Every change that is made is a step of the undo (`useLibraryHistory`); one
 * that is not says why. The functions are made anew with every render, as
 * they were in the page: each reads that render's path, classes and lists.
 */
export function useLibraryActions({
  state,
  actions,
  selectClass,
  updateClassMetadata,
  create,
  requestDelete,
  library,
  history,
  latestRef,
  path,
  currentKey,
  setChosenPath,
  templates,
  setTemplates,
  setTemplatesRevision,
  presets,
  presetOf,
  showInspector,
  requestRenameOf,
  toLayer,
}: LibraryActionsInput) {
  const { t } = useTranslation('generator');
  const classLibrary = library.selected;

  /** Opens a class that is not open yet; `false` when it could not be. */
  const ensureOpenClass = async (classId: string) =>
    classId === latestRef.current.state.activeClass.id ||
    (await selectClass(classId));

  // A change that was not made says why — unless the inspector's name field
  // does (a name taken, empty or too long), or a hint said it before the
  // change was asked for (the open room, the last room).
  // One that was is a step of the undo; `offer` says what went on a card that
  // takes it back.
  const edit = async (classId: string, change: LibraryEdit, offer?: string) => {
    const pathThen = latestRef.current.path;
    const outcome = await library.edit(classId, change);
    if (outcome.ok) {
      history.record(
        {
          kind: 'class',
          classId,
          parts: outcome.before,
          expected: outcome.after,
        },
        { path: pathThen, offer },
      );
      return outcome;
    }
    switch (outcome.reason) {
      case 'storage':
        showToast('error', 'toast:errors.storage');
        break;
      case 'not-found':
        showToast('error', 'toast:library.gone');
        break;
      case 'room-limit':
        showToast(
          'warning',
          t('toast:rooms.limit', { max: MAX_ROOMS_PER_CLASS }),
        );
        break;
      default:
    }
    return outcome;
  };

  // A mix keeps no tables of its own: one that no longer fits its room's
  // cannot be opened.
  const mixFits = (node: Extract<LibraryNode, { kind: 'mix' }>) => {
    const mix = classLibrary?.mixes.find((entry) => entry.id === node.mixId);
    if (!mix || !classLibrary) return false;
    const room =
      classLibrary.rooms.find((entry) => entry.id === mix.roomId) ??
      classLibrary.rooms.find((entry) => entry.isOpen);
    return room ? !hasShapeMismatch(room.scene, mix.seating) : false;
  };

  const openNode = async (node: LibraryNode | undefined) => {
    if (!node) return;
    switch (node.kind) {
      case 'class': {
        if (await ensureOpenClass(node.classId)) toLayer(1);
        return;
      }
      case 'room': {
        if (!(await ensureOpenClass(node.classId))) return;
        const latest = latestRef.current;
        if (latest.state.activeRoomId !== node.roomId) {
          latest.actions.openRoom(node.roomId);
        }
        toLayer(2);
        return;
      }
      case 'plan': {
        if (!(await ensureOpenClass(node.classId))) return;
        const latest = latestRef.current;
        const plan = latest.state.seatingHistory.find(
          (entry) => entry.id === node.planId,
        );
        if (!plan) return;
        // The plan on screen opens as it is, changes and all.
        if (plan.id !== latest.state.activePlanId) {
          latest.actions.handleHistoryLoad(plan);
          // What opens is on the stage; a card would only say so over it.
          announce(t('storage.planLoaded', { name: plan.name }));
        }
        toLayer(3);
        return;
      }
      case 'mix': {
        if (!(await ensureOpenClass(node.classId))) return;
        const latest = latestRef.current;
        const mix = latest.state.mixHistory.find(
          (entry) => entry.id === node.mixId,
        );
        if (!mix) return;
        if (!latest.actions.handleMixLoad(mix)) {
          showToast('warning', 'toast:mix.doesNotFit');
          return;
        }
        announce(t('storage.mixLoaded', { time: formatTime(mix.timestamp) }));
        toLayer(3);
        return;
      }
      case 'template': {
        const template = templates.find(
          (entry) => entry.id === node.templateId,
        );
        if (!template || !state.activeClass.id) return;
        actions.createRoomFromTemplate(template);
        toLayer(2);
        return;
      }
      case 'preset': {
        // Sets the open class's criteria; mixing is the teacher's to ask
        // for, so a plan arranged by hand is not mixed over.
        const preset = presetOf(node.presetId);
        const latest = latestRef.current;
        const classId = latest.state.activeClass.id;
        if (!preset || !classId) return;
        const students = latest.state.students;
        latest.actions.setMixSettings((prev) =>
          withRecipe(prev, preset, students),
        );
        announce(t('library.preset.applied', { name: presetLabel(preset, t) }));
        toLayer(3);
        return;
      }
      default:
    }
  };

  // What a deletion takes along decides how it goes (decision 0041): undo
  // brings all of it back, so a plan, a mix, a template, a preset and an empty
  // room go at once; a room with plans counts them in a dialog first. A class
  // lies beyond the undo and asks in its own.
  const requestRemoval = async (node: LibraryNode | undefined) => {
    if (!node) return;
    switch (node.kind) {
      case 'class':
        requestDelete(node.classId);
        return;
      case 'plan':
      case 'mix':
      case 'template':
      case 'preset':
        await removeEntry(node);
        return;
      case 'room': {
        const blocked = roomRemovalHint(node);
        if (blocked) {
          showToast('info', blocked);
          return;
        }
        const room = classLibrary?.rooms.find(
          (entry) => entry.id === node.roomId,
        );
        if (!room || !classLibrary) return;
        const planCount = classLibrary.plans.filter(
          (plan) => plan.roomId === room.id,
        ).length;
        if (planCount === 0) {
          await removeEntry(node);
          return;
        }
        const confirmed = await confirmDialog({
          icon: ENTITY_ICONS.room,
          title: t('common.deleteNamedQuestion', { name: room.name }),
          meta: t('shell.layers.room'),
          facts: roomFacts(
            planCount,
            classLibrary.mixes.filter((mix) => mix.roomId === room.id).length,
          ),
          confirmLabel: t('common.delete'),
        });
        if (confirmed) await removeEntry(node);
        return;
      }
      default:
    }
  };

  // How a template and an own preset stand now, for the undo of a change.
  const templateStep = (templateId: number): LibraryStep => {
    const index = templates.findIndex((entry) => entry.id === templateId);
    return {
      kind: 'template',
      templateId,
      template: templates[index] ?? null,
      index: index === -1 ? templates.length : index,
    };
  };
  const ownPresetStep = (presetId: string): LibraryStep => {
    const own = presets.data.presets;
    const index = own.findIndex((entry) => entry.id === presetId);
    return {
      kind: 'ownPreset',
      presetId,
      preset: own[index] ?? null,
      index: index === -1 ? own.length : index,
    };
  };
  const overrideStep = (builtin: EditableMixRecipeId): LibraryStep => ({
    kind: 'presetOverride',
    builtin,
    weights: presets.data.overrides[builtin]?.weights ?? null,
  });
  const recordStep = (step: LibraryStep, offer?: string) =>
    history.record(step, { path: latestRef.current.path, offer });

  // What a colleague's file added (decision 0046) is chosen, as an entry
  // added here is, and undo takes it back. The file comes the backup's way,
  // from this toolbar or from elsewhere.
  const shareFiles = useShareFiles();
  const takeSharedImport = async (entry: SharedImport) => {
    if (entry.kind === 'preset') {
      recordStep({
        kind: 'ownPreset',
        presetId: entry.presetId,
        preset: null,
        index: presets.data.presets.length,
      });
      const key = libraryKey({ kind: 'preset', presetId: entry.presetId });
      setChosenPath([libraryKey({ kind: 'presets' }), key]);
      showInspector(key);
      return;
    }
    const list = await actions.loadTemplate();
    setTemplates(list);
    const index = list.findIndex((item) => item.id === entry.templateId);
    if (index === -1) return;
    recordStep({
      kind: 'template',
      templateId: entry.templateId,
      template: null,
      index,
    });
    const key = libraryKey({ kind: 'template', templateId: entry.templateId });
    setChosenPath([libraryKey({ kind: 'templates' }), key]);
    showInspector(key);
  };
  const takeSharedImportRef = React.useRef(takeSharedImport);
  React.useLayoutEffect(() => {
    takeSharedImportRef.current = takeSharedImport;
  });
  React.useEffect(
    () =>
      subscribeToSharedImports((entry) => {
        takeSharedImportRef.current(entry).catch((error: unknown) => {
          logError('Failed to show a shared file', { error }, 'PlanLibrary');
        });
        return true;
      }),
    [],
  );

  const removeEntry = async (node: LibraryNode) => {
    switch (node.kind) {
      case 'plan': {
        const plan = classLibrary?.plans.find(
          (entry) => entry.id === node.planId,
        );
        if (!plan) return;
        const outcome = await edit(
          node.classId,
          { kind: 'deletePlan', planId: node.planId },
          t('storage.planDeleted', { name: plan.name }),
        );
        if (outcome.ok) setChosenPath(latestRef.current.path.slice(0, -1));
        return;
      }
      case 'mix': {
        const outcome = await edit(
          node.classId,
          { kind: 'deleteMix', mixId: node.mixId },
          t('storage.mixDeleted'),
        );
        if (outcome.ok) setChosenPath(latestRef.current.path.slice(0, -1));
        return;
      }
      case 'room': {
        const room = classLibrary?.rooms.find(
          (entry) => entry.id === node.roomId,
        );
        if (!room) return;
        const outcome = await edit(
          node.classId,
          { kind: 'deleteRoom', roomId: node.roomId },
          t('library.room.deleted', { name: room.name }),
        );
        if (outcome.ok) setChosenPath(latestRef.current.path.slice(0, -1));
        return;
      }
      case 'template': {
        const step = templateStep(node.templateId);
        if (!(await actions.deleteTemplate(node.templateId))) {
          showToast('error', TOAST_MESSAGES.DELETE_TEMPLATE_ERROR);
          return;
        }
        recordStep(step, TOAST_MESSAGES.DELETE_TEMPLATE_SUCCESS);
        setTemplatesRevision((count) => count + 1);
        setChosenPath(latestRef.current.path.slice(0, -1));
        return;
      }
      case 'preset': {
        const preset = presetOf(node.presetId);
        if (!preset || preset.builtin) return;
        const step = ownPresetStep(preset.id);
        if (!(await deleteMixPreset(preset.id))) {
          showToast('error', 'toast:mixPresets.saveFailed');
          return;
        }
        recordStep(
          step,
          t('library.preset.deleted', { name: presetLabel(preset, t) }),
        );
        setChosenPath(latestRef.current.path.slice(0, -1));
        return;
      }
      default:
    }
  };

  // A changed shipped preset gets its own weights back. The criteria of the
  // classes stay as they are: the preset changes, not what it once set.
  const restorePreset = async (preset: MixRecipe) => {
    if (!isEditableBuiltin(preset.builtin)) return;
    const step = overrideStep(preset.builtin);
    if (!(await setMixPresetOverride(preset.builtin, null))) {
      showToast('error', 'toast:mixPresets.saveFailed');
      return;
    }
    recordStep(step);
    announce(t('mix.recipes.restored', { name: presetLabel(preset, t) }));
  };

  // The name, school year and notes of a class, as they stood.
  const commitClassMetadata = async (
    classId: string,
    patch: UpdateClassMetadataPayload,
  ) => {
    const stood = {
      name: classLibrary?.name ?? '',
      label: classLibrary?.label ?? '',
      notes: classLibrary?.notes ?? '',
    };
    const kept = await updateClassMetadata(classId, patch);
    const changed = (Object.keys(stood) as (keyof typeof stood)[]).some(
      (key) => patch[key] !== undefined && patch[key] !== stood[key],
    );
    if (kept && changed) recordStep({ kind: 'classMeta', classId, ...stood });
    return kept;
  };

  // The open room cannot go — another opens first — nor the last one.
  const roomRemovalHint = (node: Extract<LibraryNode, { kind: 'room' }>) => {
    if (!classLibrary) return null;
    if (node.roomId === classLibrary.activeRoomId) {
      return t('library.room.deleteOpenHint');
    }
    if (classLibrary.rooms.length <= 1) return t('library.room.deleteLastHint');
    return null;
  };

  // As a room is added: under a free name, without opening it, chosen in
  // the columns with its name ready to be typed over.
  const addClass = async () => {
    const classId = await create(
      uniqueName(
        t('common.newClassName'),
        library.classes.map((entry) => entry.name),
        MAX_NAME_LENGTH,
      ),
      { activate: false },
    );
    if (!classId) return;
    const key = libraryKey({ kind: 'class', classId });
    setChosenPath([key]);
    showInspector(key);
    requestRenameOf(key);
  };

  const addRoom = async () => {
    if (!classLibrary) return;
    const outcome = await edit(classLibrary.id, {
      kind: 'createRoom',
      name: uniqueName(
        t('rooms.newName'),
        classLibrary.rooms.map((room) => room.name),
        MAX_NAME_LENGTH,
      ),
    });
    if (!outcome.ok) return;
    if (outcome.roomId) {
      const key = libraryKey({
        kind: 'room',
        classId: classLibrary.id,
        roomId: outcome.roomId,
      });
      setChosenPath([
        libraryKey({ kind: 'class', classId: classLibrary.id }),
        key,
      ]);
      showInspector(key);
      requestRenameOf(key);
    }
  };

  // Empty, as a new room is; its tables are arranged in a room opened from it.
  const addTemplate = async () => {
    const name = uniqueName(
      t('library.template.newName'),
      templates.map((entry) => entry.name),
      MAX_NAME_LENGTH,
    );
    try {
      const saved = await actions.saveTemplate(name, DEFAULT_CLASSROOM_SCENE);
      if (!saved.success) {
        showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
        return;
      }
      const list = await actions.loadTemplate();
      setTemplates(list);
      // Template names are unique, and a save does not say the new one's id.
      const made = list.find((entry) => entry.name === name);
      if (!made) return;
      recordStep({
        kind: 'template',
        templateId: made.id,
        template: null,
        index: list.length - 1,
      });
      const key = libraryKey({ kind: 'template', templateId: made.id });
      setChosenPath([libraryKey({ kind: 'templates' }), key]);
      showInspector(key);
      requestRenameOf(key);
    } catch (error: unknown) {
      logError('Failed to add a template', { error }, 'PlanLibrary');
      showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
    }
  };

  // From the basic settings, the way "Standard" is the way back to them; the
  // panel shows every criterion to change.
  const addPreset = async () => {
    const own = presets.recipes.filter((recipe) => !recipe.builtin);
    if (own.length >= MAX_MIX_PRESETS) {
      showToast('warning', t('mix.recipes.limit', { count: MAX_MIX_PRESETS }));
      return;
    }
    const standard = presets.recipes.find(
      (recipe) => recipe.builtin === 'standard',
    );
    const preset = await addMixPreset(
      uniqueName(
        t('library.preset.newName'),
        presets.recipes.map((recipe) => presetLabel(recipe, t)),
        MAX_NAME_LENGTH,
      ),
      fullRecipeWeights(standard?.weights ?? {}),
    );
    if (!preset) {
      showToast('error', 'toast:mixPresets.saveFailed');
      return;
    }
    recordStep({
      kind: 'ownPreset',
      presetId: preset.id,
      preset: null,
      index: own.length,
    });
    const key = libraryKey({ kind: 'preset', presetId: preset.id });
    setChosenPath([libraryKey({ kind: 'presets' }), key]);
    showInspector(key);
    requestRenameOf(key);
  };

  // What the inspector's panels change, each a step of the undo.
  const renameRoom = async (
    node: Extract<LibraryNode, { kind: 'room' }>,
    name: string,
  ) =>
    toProblem(
      await edit(node.classId, {
        kind: 'renameRoom',
        roomId: node.roomId,
        name,
      }),
    );
  const saveRoomAsTemplate = async (
    scene: ClassroomScene,
    name: string,
    overwriteId?: number,
  ) => {
    try {
      // A name a template carries is replaced only from the row's
      // own step, as in the room's inspector.
      const stood =
        overwriteId !== undefined ? templateStep(overwriteId) : null;
      const kept =
        overwriteId !== undefined
          ? await actions.updateTemplate(overwriteId, scene)
          : (await actions.saveTemplate(name, scene)).success;
      if (!kept) {
        showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
        return false;
      }
      if (stood) {
        recordStep(stood);
      } else {
        // Template names are unique, and a save does not say the id.
        const list = await actions.loadTemplate();
        const madeId = list.find((entry) => entry.name === name.trim())?.id;
        if (madeId !== undefined) {
          recordStep({
            kind: 'template',
            templateId: madeId,
            template: null,
            index: list.length - 1,
          });
        }
      }
      // The template stands in its column.
      announce(
        overwriteId !== undefined
          ? TOAST_MESSAGES.TEMPLATE_UPDATE_SUCCESS
          : TOAST_MESSAGES.SAVE_TEMPLATE_SUCCESS,
      );
      setTemplatesRevision((count) => count + 1);
      return true;
    } catch (error: unknown) {
      logError('Failed to keep a room as a template', { error }, 'PlanLibrary');
      showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
      return false;
    }
  };
  const renamePlan = async (
    node: Extract<LibraryNode, { kind: 'plan' }>,
    name: string,
  ) =>
    toProblem(
      await edit(node.classId, {
        kind: 'renamePlan',
        planId: node.planId,
        name,
      }),
    );
  const movePlan = async (
    node: Extract<LibraryNode, { kind: 'plan' }>,
    move: PlanMove,
  ) => {
    const outcome = await edit(
      node.classId,
      'roomId' in move
        ? { kind: 'movePlan', planId: node.planId, roomId: move.roomId }
        : {
            kind: 'movePlanToNewRoom',
            planId: node.planId,
            name: move.newRoomName,
          },
    );
    if (!outcome.ok) return toProblem(outcome);
    // The plan is followed into its new room.
    const latest = latestRef.current;
    const roomId =
      node.classId === latest.state.activeClass.id
        ? latest.state.seatingHistory.find((entry) => entry.id === node.planId)
            ?.roomId
        : 'roomId' in move
          ? move.roomId
          : undefined;
    if (roomId) {
      setChosenPath([
        path[0],
        libraryKey({
          kind: 'room',
          classId: node.classId,
          roomId,
        }),
        currentKey,
      ]);
    }
    return null;
  };
  const renamePreset = async (preset: MixRecipe, next: string) => {
    const step = ownPresetStep(preset.id);
    if (await updateMixPreset(preset.id, { name: next })) {
      recordStep(step);
      return null;
    }
    showToast('error', 'toast:mixPresets.saveFailed');
    return null;
  };
  const changePresetWeights = (
    preset: MixRecipe,
    weights: MixPresetWeights,
  ) => {
    const step = isEditableBuiltin(preset.builtin)
      ? overrideStep(preset.builtin)
      : ownPresetStep(preset.id);
    const written = isEditableBuiltin(preset.builtin)
      ? setMixPresetOverride(preset.builtin, weights)
      : updateMixPreset(preset.id, { weights });
    void written.then((ok) => {
      if (ok) recordStep(step);
      else showToast('error', 'toast:mixPresets.saveFailed');
    });
  };
  const renameTemplate = async (template: ClassroomTemplate, name: string) => {
    const step = templateStep(template.id);
    const result = await actions.renameTemplate(template.id, name);
    if (result.success) {
      recordStep(step);
      setTemplatesRevision((count) => count + 1);
      return null;
    }
    if (result.error === 'duplicate') return 'taken';
    if (result.error === 'empty') return 'empty';
    showToast('error', 'toast:errors.storage');
    return null;
  };

  return {
    edit,
    mixFits,
    openNode,
    requestRemoval,
    shareFiles,
    removeEntry,
    restorePreset,
    commitClassMetadata,
    roomRemovalHint,
    addClass,
    addRoom,
    addTemplate,
    addPreset,
    renameRoom,
    saveRoomAsTemplate,
    renamePlan,
    movePlan,
    renamePreset,
    changePresetWeights,
    renameTemplate,
  };
}
