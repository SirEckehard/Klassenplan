// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowCounterClockwiseIcon,
  ArrowSquareOutIcon,
  ClockCounterClockwiseIcon,
  CopySimpleIcon,
  FloppyDiskIcon,
  FolderOpenIcon,
  PencilSimpleIcon,
  TrashIcon,
  UserIcon,
} from '@phosphor-icons/react';
import AppShell, { ShellProviders } from '@/components/shell/AppShell';
import InspectorPortal from '@/components/shell/InspectorPortal';
import { ENTITY_ICONS } from '@/components/shell/entityIcons';
import {
  workspaceLayerClass,
  workspaceFitLayerClass,
  workspaceStageClass,
} from '@/components/shell/shellTokens';
import SeatingPlanHeader from '@/components/SeatingPlanGenerator/SeatingPlanHeader';
import SmartSidebar from '@/components/ui/panels/SmartSidebar';
import Seo from '@/components/Seo';
import ColumnBrowser from '@/components/library/ColumnBrowser';
import ContextMenu, {
  type ContextMenuItem,
  type ContextMenuRequest,
} from '@/components/ui/navigation/ContextMenu';
import LibraryPathHead from '@/components/library/LibraryPathHead';
import LibraryStatusBar from '@/components/library/LibraryStatusBar';
import LibraryToolPanel from '@/components/library/LibraryToolPanel';
import { TOUR_ANCHORS } from '@/components/onboarding/tours';
import {
  buildLibraryColumns,
  defaultLibraryPath,
  libraryKey,
  presetLabel,
  type LibraryNode,
} from '@/components/library/libraryColumns';
import ClassPanel from '@/components/library/inspectors/ClassPanel';
import FolderPanel from '@/components/library/inspectors/FolderPanel';
import MixPanel from '@/components/library/inspectors/MixPanel';
import NeighbourPairPanel from '@/components/library/inspectors/NeighbourPairPanel';
import NeighboursPanel from '@/components/library/inspectors/NeighboursPanel';
import PlanPanel, {
  type PlanMove,
} from '@/components/library/inspectors/PlanPanel';
import RoomPanel from '@/components/library/inspectors/RoomPanel';
import PresetPanel from '@/components/library/inspectors/PresetPanel';
import TemplatePanel from '@/components/library/inspectors/TemplatePanel';
import StudentAvatar from '@/components/students/StudentAvatar';
import { useInspector } from '@/contexts/InspectorContext';
import { useClassDialogs } from '@/contexts/ClassDialogsContext';
import {
  useSeatingPlanActions,
  useSeatingPlanState,
} from '@/contexts/SeatingPlanContext';
import { useClassManagementContext } from '@/contexts/seatingPlan/ClassManagementContext';
import {
  useClassLibrary,
  type LibraryEdit,
  type LibraryEditOutcome,
} from '@/hooks/library/useClassLibrary';
import {
  useLibraryHistory,
  type LibraryStep,
} from '@/hooks/library/useLibraryHistory';
import { usePlanUsageRecords } from '@/hooks/plan/usePlanUsageRecords';
import { useMixPresets } from '@/hooks/ui/useMixPresets';
import {
  subscribeToSharedImports,
  useShareFiles,
  type SharedImport,
} from '@/hooks/library/useShareFiles';
import { withRecipe } from '@/hooks/ui/useMixRecipes';
import {
  addMixPreset,
  deleteMixPreset,
  setMixPresetOverride,
  updateMixPreset,
} from '@/repositories/mixPresetStore';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useLocalizedNavigate } from '@/hooks/useLocalizedNavigate';
import { useBackThroughHistory } from '@/hooks/useReturnToApp';
import { usePageSeo } from '@/hooks/usePageSeo';
import { useLayoutMode } from '@/hooks/ui/useLayoutMode';
import { isAnyDialogOpen } from '@/hooks/ui/useDialogLayer';
import { confirmDialog } from '@/services/ui/dialogs';
import { roomFacts } from '@/components/ui/modals/confirmFacts';
import type {
  ClassroomTemplate,
  EditableMixRecipeId,
  UpdateClassMetadataPayload,
} from '@/types';
import {
  cardSurfaceClass,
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
import { buildUsageOrigins } from '@/utils/data/planUsage';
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

/**
 * "Bibliothek": the classes, their rooms and plans, their recent mixes
 * and neighbourhoods, and the room templates, as folders in columns
 * (decision 0024). It wears the workspace's shell — header, toolbar,
 * inspector, status bar — as the export page does; what is selected is read
 * and changed in the inspector, the status bar holds its path and the one
 * button that opens it in the workspace, and undo takes back what was changed
 * here (`useLibraryHistory`).
 *
 * It opens on the plan that is open, in its room, in its class, so the room a
 * plan belongs to is the first thing to see. Another class is browsed without
 * being opened; opening something of it opens the class first.
 *
 * The page reads the shell's inspector and class dialogs itself, so it stands
 * inside the shell's providers rather than above them.
 */
export default function PlanLibrary() {
  return (
    <ShellProviders>
      <PlanLibraryPage />
    </ShellProviders>
  );
}

function PlanLibraryPage() {
  const { t } = useTranslation('generator');
  const metadata = usePageSeo('/bibliothek');
  const navigate = useLocalizedNavigate();
  const state = useSeatingPlanState();
  const actions = useSeatingPlanActions();
  const { selectClass, updateClassMetadata } = useClassManagementContext();
  const { create, requestDelete } = useClassDialogs();
  const { setDrawerOpen, folded, helpOpen, showColumn, foldRevealedColumn } =
    useInspector();
  const layoutMode = useLayoutMode();
  const isDesktop = layoutMode === 'desktop';

  // What was chosen; until then the path leads to what is open.
  const [chosenPath, setChosenPath] = React.useState<string[] | null>(null);
  const requestedPath =
    chosenPath ??
    defaultLibraryPath(
      state.activeClass.id,
      state.activeRoomId,
      state.activePlanId,
    );
  const firstKey = requestedPath[0];
  const selectedClassId = firstKey?.startsWith('class:')
    ? firstKey.slice('class:'.length)
    : null;
  const library = useClassLibrary(selectedClassId);
  const usageRecords = usePlanUsageRecords(selectedClassId);

  const [templates, setTemplates] = React.useState<ClassroomTemplate[]>([]);
  const [templatesRevision, setTemplatesRevision] = React.useState(0);
  const loadTemplates = actions.loadTemplate;
  React.useEffect(() => {
    let current = true;
    loadTemplates()
      .then((list) => {
        if (current) setTemplates(list);
      })
      .catch((error: unknown) => {
        logError('Failed to load templates', { error }, 'PlanLibrary');
      });
    return () => {
      current = false;
    };
  }, [loadTemplates, templatesRevision]);

  const presets = useMixPresets();
  const presetOf = (presetId: string) =>
    presets.recipes.find((recipe) => recipe.id === presetId);

  const built = buildLibraryColumns({
    path: requestedPath,
    classes: library.classes,
    openClassId: library.openClassId,
    selected: library.selected,
    loadingClass: library.loading,
    templates,
    presets: presets.recipes,
    planUsage: usageRecords.planUsage,
    t,
  });
  const path = built.path;
  const currentKey = path[path.length - 1];
  const current: LibraryNode | undefined = currentKey
    ? built.nodes.get(currentKey)
    : undefined;
  const classLibrary = library.selected;
  // The saved plan and the room behind each plan the neighbourhoods rest on.
  const usageOrigins = React.useMemo(
    () =>
      classLibrary
        ? buildUsageOrigins(
            classLibrary.plans,
            classLibrary.mixes,
            classLibrary.rooms,
          )
        : undefined,
    [classLibrary],
  );

  // The entry whose name is asked for (F2, a class or room just added), or
  // whose row for keeping it as a template (its menu), so only its panel
  // opens it — not every panel shown after it. Choosing another entry lets
  // the request go.
  const [renameRequest, setRenameRequest] = React.useState<{
    key: string;
    kind: 'rename' | 'template';
    count: number;
  } | null>(null);

  const history = useLibraryHistory({
    classes: library.classes,
    openClassId: library.openClassId,
    reloadGeneration: state.reloadGeneration,
    path,
    choosePath: (next) => {
      setRenameRequest(null);
      setChosenPath(next);
    },
    editClass: library.edit,
    updateClassMetadata,
    loadTemplates: actions.loadTemplate,
    restoreTemplate: actions.restoreTemplate,
    onTemplatesChanged: () => setTemplatesRevision((count) => count + 1),
  });

  // The state and actions after an await — a class opened meanwhile.
  const latestRef = React.useRef({ state, actions, path: [] as string[] });
  // The path too: an entry's menu chose it in the same event, so a removal
  // the menu started leaves the path as it stands after that choice.
  React.useLayoutEffect(() => {
    latestRef.current = { state, actions, path };
  });

  const requestPanelPart = (key: string, kind: 'rename' | 'template') =>
    setRenameRequest((previous) => ({
      key,
      kind,
      count: (previous?.count ?? 0) + 1,
    }));
  const requestRenameOf = (key: string) => requestPanelPart(key, 'rename');
  const requestCountFor = (kind: 'rename' | 'template') =>
    renameRequest &&
    renameRequest.key === currentKey &&
    renameRequest.kind === kind
      ? renameRequest.count
      : 0;
  const renameRequestCount = requestCountFor('rename');

  const choose = (columnIndex: number, key: string) => {
    setRenameRequest(null);
    setChosenPath([...path.slice(0, columnIndex), key]);
  };
  const goUp = (index: number) => {
    setRenameRequest(null);
    setChosenPath(path.slice(0, index + 1));
  };

  // The inspector is where an entry is read, so an entry that opens nothing
  // further shows it: the column from `lg` up, unfolded until a second click
  // on that entry puts it away, or the drawer below `lg`. A folder needs no
  // inspector to be of use; its contents are the next column.
  const revealedEntryRef = React.useRef<string | null>(null);
  const showInspector = (key: string) => {
    if (!isDesktop) {
      setDrawerOpen(true);
      return;
    }
    revealedEntryRef.current = key;
    showColumn();
  };
  const handleItemClick = (_columnIndex: number, key: string) => {
    const node = built.nodes.get(key);
    if (!node) return;
    if (isDesktop && !folded && !helpOpen && revealedEntryRef.current === key) {
      revealedEntryRef.current = null;
      foldRevealedColumn();
      return;
    }
    if (!isFolder(node)) showInspector(key);
    else if (isDesktop) revealedEntryRef.current = null;
  };
  // Stepping through a column with the keyboard reads the entries as clicking
  // them does, but never puts the column away, and leaves a tablet's stage
  // uncovered.
  const handleItemStep = (_columnIndex: number, key: string) => {
    const node = built.nodes.get(key);
    if (isDesktop && node && !isFolder(node)) showInspector(key);
  };

  const goBack = useBackThroughHistory();

  const toLayer = React.useCallback(
    (step: 1 | 2 | 3) => navigate('/generator', { state: { step } }),
    [navigate],
  );

  useKeyboardShortcuts(
    {
      'alt+arrowleft': goBack,
      'ctrl+z': history.undo,
      'cmd+z': history.undo,
      'ctrl+shift+z': history.redo,
      'cmd+shift+z': history.redo,
      'ctrl+y': history.redo,
      'cmd+y': history.redo,
      '1': () => toLayer(1),
      '2': () => toLayer(2),
      '3': () => toLayer(3),
    },
    { condition: () => !isAnyDialogOpen() },
  );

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

  const openButton = (() => {
    const open = t('library.open');
    if (!current) return { label: open, hint: t('library.openHintNothing') };
    switch (current.kind) {
      case 'class':
      case 'room':
      case 'plan':
        return { label: open };
      case 'mix':
        return mixFits(current)
          ? { label: open }
          : { label: open, hint: t('toast:mix.doesNotFit') };
      case 'template':
        return state.activeClass.id
          ? { label: t('library.openAsRoom') }
          : {
              label: t('library.openAsRoom'),
              hint: t('library.openHintNoClass'),
            };
      case 'preset':
        return state.activeClass.id
          ? { label: t('library.applyPreset') }
          : {
              label: t('library.applyPreset'),
              hint: t('library.openHintNoClass'),
            };
      case 'neighbours':
      case 'neighbourStudent':
      case 'neighbourPair':
        return { label: open, hint: t('library.openHintNeighbours') };
      default:
        return { label: open, hint: t('library.openHintFolder') };
    }
  })();

  const requestRename = (node: LibraryNode | undefined) => {
    if (!node) return;
    if (
      node.kind === 'class' ||
      node.kind === 'room' ||
      node.kind === 'plan' ||
      node.kind === 'template' ||
      (node.kind === 'preset' && !presetOf(node.presetId)?.builtin)
    ) {
      showInspector(libraryKey(node));
      requestRenameOf(libraryKey(node));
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

  // The menu of an entry (a right-click, a long press, Shift+F10): what its
  // inspector, the status bar's button and the keys do, in one place.
  // Its rows are taken when it opens; it closes before anything changes them.
  const [contextMenu, setContextMenu] = React.useState<{
    label: string;
    items: ContextMenuItem[];
    request: ContextMenuRequest;
  } | null>(null);
  const contextMenuRowRef = React.useRef<HTMLElement | null>(null);
  const closeContextMenu = () => setContextMenu(null);

  const menuItemsFor = (node: LibraryNode | undefined): ContextMenuItem[] => {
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
          open(
            undefined,
            mixFits(node) ? undefined : t('toast:mix.doesNotFit'),
          ),
          remove(),
        ];
      case 'template':
        return [
          open(
            t('library.openAsRoom'),
            state.activeClass.id ? undefined : t('library.openHintNoClass'),
          ),
          rename,
          remove(),
        ];
      case 'preset': {
        const preset = presetOf(node.presetId);
        if (!preset) return [];
        const apply = open(
          t('library.applyPreset'),
          state.activeClass.id ? undefined : t('library.openHintNoClass'),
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

  const studentOf = (studentId: string) =>
    classLibrary?.students.find((student) => student.id === studentId);
  const studentName = (studentId: string) =>
    studentOf(studentId)?.name || t('storage.neighbors.unknownStudent');
  // Faces where the class has them; the icon tile otherwise.
  const photoMedia = (studentIds: string[]) => {
    const withPhoto = studentIds.flatMap((id) => {
      const student = studentOf(id);
      return student?.hasPhoto ? [student] : [];
    });
    if (withPhoto.length === 0) return undefined;
    return (
      <span className="flex shrink-0 -space-x-3">
        {withPhoto.map((student) => (
          <StudentAvatar key={student.id} student={student} size={40} />
        ))}
      </span>
    );
  };

  const inspector = (() => {
    if (!current) {
      return (
        <FolderPanel
          icon={FolderOpenIcon}
          title={t('storage.historyTitle')}
          meta={[
            {
              icon: ENTITY_ICONS.class,
              label: t('library.classesCount', {
                count: library.classes.length,
              }),
            },
          ]}
          hint={t('library.nothingSelected')}
        />
      );
    }
    switch (current.kind) {
      case 'class':
        return classLibrary ? (
          <ClassPanel
            name={classLibrary.name}
            label={classLibrary.label}
            notes={classLibrary.notes}
            studentCount={classLibrary.students.length}
            roomCount={classLibrary.rooms.length}
            planCount={classLibrary.plans.length}
            lastUsedAt={classLibrary.lastUsedAt}
            otherNames={library.classes
              .filter((entry) => entry.id !== classLibrary.id)
              .map((entry) => entry.name)}
            onCommit={(patch) => commitClassMetadata(classLibrary.id, patch)}
            onDelete={() => requestDelete(current.classId)}
            renameRequest={renameRequestCount}
          />
        ) : null;
      case 'room': {
        const room = classLibrary?.rooms.find(
          (entry) => entry.id === current.roomId,
        );
        if (!room || !classLibrary) return null;
        return (
          <RoomPanel
            key={room.id}
            room={room}
            otherRoomNames={classLibrary.rooms
              .filter((entry) => entry.id !== room.id)
              .map((entry) => entry.name)}
            planCount={
              classLibrary.plans.filter((plan) => plan.roomId === room.id)
                .length
            }
            onRename={async (name) =>
              toProblem(
                await edit(current.classId, {
                  kind: 'renameRoom',
                  roomId: room.id,
                  name,
                }),
              )
            }
            templates={templates}
            onSaveAsTemplate={async (name, overwriteId) => {
              try {
                // A name a template carries is replaced only from the row's
                // own step, as in the room's inspector.
                const stood =
                  overwriteId !== undefined ? templateStep(overwriteId) : null;
                const kept =
                  overwriteId !== undefined
                    ? await actions.updateTemplate(overwriteId, room.scene)
                    : (await actions.saveTemplate(name, room.scene)).success;
                if (!kept) {
                  showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
                  return false;
                }
                if (stood) {
                  recordStep(stood);
                } else {
                  // Template names are unique, and a save does not say the id.
                  const list = await actions.loadTemplate();
                  const madeId = list.find(
                    (entry) => entry.name === name.trim(),
                  )?.id;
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
                logError(
                  'Failed to keep a room as a template',
                  { error },
                  'PlanLibrary',
                );
                showToast('error', TOAST_MESSAGES.SAVE_TEMPLATE_ERROR);
                return false;
              }
            }}
            onDelete={() =>
              void (classLibrary.plans.some((plan) => plan.roomId === room.id)
                ? requestRemoval(current)
                : removeEntry(current))
            }
            deleteBlockedHint={roomRemovalHint(current)}
            renameRequest={renameRequestCount}
            templateRequest={requestCountFor('template')}
          />
        );
      }
      case 'plan': {
        const plan = classLibrary?.plans.find(
          (entry) => entry.id === current.planId,
        );
        if (!plan || !classLibrary) return null;
        return (
          <PlanPanel
            key={plan.id}
            plan={plan}
            records={usageRecords}
            rooms={classLibrary.rooms}
            plans={classLibrary.plans}
            students={classLibrary.students}
            experienceCounts={classLibrary.experienceCounts}
            onRename={async (name) =>
              toProblem(
                await edit(current.classId, {
                  kind: 'renamePlan',
                  planId: plan.id,
                  name,
                }),
              )
            }
            onMove={async (move: PlanMove) => {
              const outcome = await edit(
                current.classId,
                'roomId' in move
                  ? { kind: 'movePlan', planId: plan.id, roomId: move.roomId }
                  : {
                      kind: 'movePlanToNewRoom',
                      planId: plan.id,
                      name: move.newRoomName,
                    },
              );
              if (!outcome.ok) return toProblem(outcome);
              // The plan is followed into its new room.
              const latest = latestRef.current;
              const roomId =
                current.classId === latest.state.activeClass.id
                  ? latest.state.seatingHistory.find(
                      (entry) => entry.id === plan.id,
                    )?.roomId
                  : 'roomId' in move
                    ? move.roomId
                    : undefined;
              if (roomId) {
                setChosenPath([
                  path[0],
                  libraryKey({
                    kind: 'room',
                    classId: current.classId,
                    roomId,
                  }),
                  currentKey,
                ]);
              }
              return null;
            }}
            onDuplicate={() => {
              void edit(current.classId, {
                kind: 'duplicatePlan',
                planId: plan.id,
              });
            }}
            onDelete={() => void removeEntry(current)}
            renameRequest={renameRequestCount}
          />
        );
      }
      case 'mix': {
        const mix = classLibrary?.mixes.find(
          (entry) => entry.id === current.mixId,
        );
        if (!mix || !classLibrary) return null;
        return (
          <MixPanel
            key={mix.id}
            mix={mix}
            roomName={
              classLibrary.rooms.find((room) => room.id === mix.roomId)?.name
            }
            fits={mixFits(current)}
            onDelete={() => void removeEntry(current)}
          />
        );
      }
      case 'mixes':
        return (
          <FolderPanel
            icon={ClockCounterClockwiseIcon}
            title={t('storage.mixHistory')}
            meta={[
              {
                icon: ENTITY_ICONS.class,
                label: classLibrary?.name,
                srLabel: `${t('shell.layers.class')}:`,
              },
            ]}
            hint={t('library.mixesHint')}
          />
        );
      case 'neighbours':
        return classLibrary ? (
          <NeighboursPanel
            className={classLibrary.name}
            records={usageRecords}
            origins={usageOrigins}
          />
        ) : null;
      case 'neighbourStudent':
        return (
          <FolderPanel
            icon={UserIcon}
            title={studentName(current.studentId)}
            meta={[
              {
                icon: ENTITY_ICONS.students,
                label: t('storage.neighbors.tab'),
              },
            ]}
            media={photoMedia([current.studentId])}
            hint={t('library.neighbourStudentHint', {
              name: studentName(current.studentId),
            })}
          />
        );
      case 'neighbourPair':
        return (
          <NeighbourPairPanel
            studentId={current.studentId}
            neighbourId={current.neighbourId}
            studentName={studentName(current.studentId)}
            neighbourName={studentName(current.neighbourId)}
            planUsage={usageRecords.planUsage}
            origins={usageOrigins}
            onSetConfirmed={usageRecords.setUsageConfirmed}
            media={photoMedia([current.studentId, current.neighbourId])}
          />
        );
      case 'templates':
        return (
          <FolderPanel
            icon={ENTITY_ICONS.template}
            title={t('library.templates')}
            meta={[
              {
                icon: ENTITY_ICONS.template,
                label: t('library.templatesCount', {
                  count: templates.length,
                }),
              },
            ]}
            hint={t('library.templatesHint')}
          />
        );
      case 'presets':
        return (
          <FolderPanel
            icon={ENTITY_ICONS.preset}
            title={t('library.presets')}
            meta={[
              {
                icon: ENTITY_ICONS.preset,
                label: t('library.presetsCount', {
                  count: presets.recipes.length,
                }),
              },
            ]}
            hint={t('library.presetsHint')}
          />
        );
      case 'preset': {
        const preset = presetOf(current.presetId);
        if (!preset) return null;
        const name = presetLabel(preset, t);
        return (
          <PresetPanel
            key={preset.id}
            preset={preset}
            takenNames={presets.recipes
              .map((recipe) => presetLabel(recipe, t))
              .filter((other) => other !== name)}
            onRename={async (next) => {
              const step = ownPresetStep(preset.id);
              if (await updateMixPreset(preset.id, { name: next })) {
                recordStep(step);
                return null;
              }
              showToast('error', 'toast:mixPresets.saveFailed');
              return null;
            }}
            onSaveFile={() =>
              void shareFiles.savePresetFile({
                name,
                weights: fullRecipeWeights(preset.weights),
              })
            }
            onChangeWeights={(weights) => {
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
            }}
            onDelete={() => void removeEntry(current)}
            onRestore={() => void restorePreset(preset)}
            renameRequest={renameRequestCount}
          />
        );
      }
      case 'template': {
        const template = templates.find(
          (entry) => entry.id === current.templateId,
        );
        if (!template) return null;
        return (
          <TemplatePanel
            key={template.id}
            template={template}
            templates={templates}
            onRename={async (name) => {
              const step = templateStep(template.id);
              const result = await actions.renameTemplate(template.id, name);
              if (result.success) {
                recordStep(step);
                setTemplatesRevision((count) => count + 1);
                return null;
              }
              return result.error === 'duplicate' ? 'taken' : null;
            }}
            onSaveFile={() => void shareFiles.saveTemplateFile(template)}
            onDelete={() => void removeEntry(current)}
            renameRequest={renameRequestCount}
          />
        );
      }
      default:
        return null;
    }
  })();

  return (
    <AppShell
      header={<SeatingPlanHeader view="library" />}
      statusBar={
        <LibraryStatusBar
          path={
            isDesktop
              ? {
                  rootLabel: t('storage.historyTitle'),
                  crumbs: path.map((key) => ({
                    key,
                    label: built.labels.get(key) ?? '',
                  })),
                  onCrumb: (index) => goUp(index),
                }
              : undefined
          }
          onBack={goBack}
          history={{
            onUndo: history.undo,
            canUndo: history.canUndo,
            onRedo: history.redo,
            canRedo: history.canRedo,
          }}
          open={{
            ...openButton,
            onOpen: () => void openNode(current),
          }}
        />
      }
    >
      <Seo
        {...metadata}
        structuredData={{
          '@type': 'WebPage',
          name: metadata.title,
          description: metadata.description,
        }}
      />
      {/* Below `lg` the folders fill what the header and the status bar
          leave, as the plan does, instead of stopping at their minimum. */}
      <div className={`${workspaceLayerClass} ${workspaceFitLayerClass}`}>
        <SmartSidebar>
          {({ isExpanded }) => (
            <LibraryToolPanel
              density={isExpanded ? 'comfortable' : 'compact'}
              onNewClass={() => void addClass()}
              onNewRoom={classLibrary ? () => void addRoom() : undefined}
              onNewTemplate={() => void addTemplate()}
              onNewPreset={() => void addPreset()}
              onOpenFile={actions.triggerImport}
            />
          )}
        </SmartSidebar>

        {/* The folders lie on paper on the sunken stage, as the sheet does on
            the export page; nothing floats over them. */}
        <div
          className={`${workspaceStageClass} flex flex-col max-lg:self-stretch`}
        >
          <div
            data-tour={TOUR_ANCHORS.libraryColumns}
            className={`${cardSurfaceClass} flex min-h-96 flex-1 overflow-hidden lg:min-h-0`}
          >
            <ColumnBrowser
              className="flex-1"
              columns={built.columns}
              // Below `lg` the columns that fit stand, and a head above them
              // leads up to the rest — the status bar has no room for the path.
              fit={!isDesktop}
              onReveal={(columnIndex) => goUp(columnIndex - 1)}
              head={(firstShown) => (
                <LibraryPathHead
                  columns={built.columns}
                  firstShown={firstShown}
                  rootLabel={t('storage.historyTitle')}
                  onReveal={(columnIndex) => goUp(columnIndex - 1)}
                />
              )}
              onSelect={choose}
              onItemClick={handleItemClick}
              onItemStep={handleItemStep}
              onOpen={(_columnIndex, key) => {
                const node = built.nodes.get(key);
                if (node && !isFolder(node)) void openNode(node);
                else if (node?.kind === 'class') void openNode(node);
              }}
              onRename={(_columnIndex, key) =>
                requestRename(built.nodes.get(key))
              }
              onDelete={(_columnIndex, key) =>
                void requestRemoval(built.nodes.get(key))
              }
              onContextMenu={(_columnIndex, key, request, row) => {
                const items = menuItemsFor(built.nodes.get(key));
                if (items.length === 0) return;
                contextMenuRowRef.current = row;
                setContextMenu({
                  label: t('contextMenu.label', {
                    name: built.labels.get(key) ?? '',
                  }),
                  items,
                  request,
                });
              }}
            />
            {contextMenu && (
              <ContextMenu
                request={contextMenu.request}
                items={contextMenu.items}
                label={contextMenu.label}
                onClose={closeContextMenu}
                returnFocusRef={contextMenuRowRef}
              />
            )}
          </div>
        </div>

        <InspectorPortal label={t('storage.historyTitle')}>
          {inspector}
        </InspectorPortal>
      </div>
    </AppShell>
  );
}

/** An entry whose contents are the next column. */
function isFolder(node: LibraryNode) {
  return (
    node.kind === 'class' ||
    node.kind === 'templates' ||
    node.kind === 'presets' ||
    node.kind === 'room' ||
    node.kind === 'mixes' ||
    node.kind === 'neighbours' ||
    node.kind === 'neighbourStudent'
  );
}
