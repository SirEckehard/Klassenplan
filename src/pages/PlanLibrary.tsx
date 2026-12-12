// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import AppShell, { ShellProviders } from '@/components/shell/AppShell';
import InspectorPortal from '@/components/shell/InspectorPortal';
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
import { libraryMenuItems } from '@/components/library/libraryMenuItems';
import { TOUR_ANCHORS } from '@/components/onboarding/tours';
import {
  buildLibraryColumns,
  defaultLibraryPath,
  libraryKey,
  type LibraryNode,
} from '@/components/library/libraryColumns';
import LibraryInspector from '@/components/library/LibraryInspector';
import { useInspector } from '@/contexts/InspectorContext';
import { useClassDialogs } from '@/contexts/ClassDialogsContext';
import {
  useSeatingPlanActions,
  useSeatingPlanState,
} from '@/contexts/SeatingPlanContext';
import { useClassManagementContext } from '@/contexts/seatingPlan/ClassManagementContext';
import { useClassLibrary } from '@/hooks/library/useClassLibrary';
import { useLibraryActions } from '@/hooks/library/useLibraryActions';
import { useLibraryHistory } from '@/hooks/library/useLibraryHistory';
import { usePlanUsageRecords } from '@/hooks/plan/usePlanUsageRecords';
import { useMixPresets } from '@/hooks/ui/useMixPresets';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useLocalizedNavigate } from '@/hooks/useLocalizedNavigate';
import { useBackThroughHistory } from '@/hooks/useReturnToApp';
import { usePageSeo } from '@/hooks/usePageSeo';
import { useLayoutMode } from '@/hooks/ui/useLayoutMode';
import { isAnyDialogOpen } from '@/hooks/ui/useDialogLayer';
import type { ClassroomTemplate } from '@/types';
import { cardSurfaceClass, logError } from '@/utils';
import { buildUsageOrigins } from '@/utils/data/planUsage';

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

  // Opening, adding, deleting and every change, each a step of the undo.
  const {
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
  } = useLibraryActions({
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
  });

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

  const menuItemsFor = (node: LibraryNode | undefined): ContextMenuItem[] =>
    libraryMenuItems(node, {
      t,
      hasOpenClass: Boolean(state.activeClass.id),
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
    });

  const inspector = (
    <LibraryInspector
      current={current}
      classes={library.classes}
      classLibrary={classLibrary}
      templates={templates}
      presets={presets.recipes}
      usageRecords={usageRecords}
      usageOrigins={usageOrigins}
      renameRequest={renameRequestCount}
      templateRequest={requestCountFor('template')}
      actions={{
        commitClassMetadata,
        requestDelete,
        renameRoom,
        saveRoomAsTemplate,
        requestRemoval,
        removeEntry,
        roomRemovalHint,
        renamePlan,
        movePlan,
        edit,
        mixFits,
        renamePreset,
        savePresetFile: shareFiles.savePresetFile,
        changePresetWeights,
        restorePreset,
        renameTemplate,
        saveTemplateFile: shareFiles.saveTemplateFile,
      }}
    />
  );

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
