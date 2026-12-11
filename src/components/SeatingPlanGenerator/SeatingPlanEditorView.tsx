// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChartBarIcon,
  WarningIcon,
  InfoIcon,
  ShuffleIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react';
import { PlanFeedbackContext } from '@/contexts/PlanFeedbackContext';
import { usePlanFeedbackFlow } from '@/hooks/plan/usePlanFeedbackFlow';
import { usePlanFeedbackTables } from '@/hooks/plan/usePlanFeedbackTables';
import MixFeedbackQuestion from '@/components/SeatingPlanGenerator/views/MixFeedbackQuestion';
import PlanFeedbackPicker from '@/components/SeatingPlanGenerator/views/PlanFeedbackPicker';
import { CRITERIA_ICON_MAP } from '@/utils/ui/criteriaIcons';
import SmartSidebar from '@/components/ui/panels/SmartSidebar';
import SmartMixControls, {
  MixRecipeSection,
} from '@/components/ui/controls/SmartMixControls';
import PlanToolPanel from '@/components/SeatingPlanGenerator/views/PlanToolPanel';
import {
  PlanInspectorHeader,
  PlanSection,
} from '@/components/SeatingPlanGenerator/views/PlanInspectorParts';
import InspectorPortal from '@/components/shell/InspectorPortal';
import MixHintsSection from '@/components/SeatingPlanGenerator/views/MixHintsSection';
import { InspectorBody } from '@/components/shell/InspectorPanel';
import StatusBarPortal from '@/components/shell/StatusBarPortal';
import { statusBarWordClass } from '@/components/shell/StatusBarFrame';
import { useInspector } from '@/contexts/InspectorContext';
import { isBreakpointUp } from '@/hooks/ui/useBreakpoint';
import SeatingPlanCanvas from '@/components/SeatingPlanGenerator/SeatingPlanCanvas';
import FulfillmentBand from '@/components/SeatingPlanGenerator/FulfillmentBand';
import HighlightStatus from '@/components/SeatingPlanGenerator/HighlightStatus';
import { TOUR_ANCHORS } from '@/components/onboarding/tours';
import {
  getDisplayNameForMode,
  type NameDisplayMode,
  canvasFrameClass,
  canvasStageClass,
  canvasFitClass,
  canvasFillClass,
  canvasFitTurnedClass,
  getViewportMetrics,
  primaryButtonClass,
  secondaryButtonClass,
  onVisualViewport,
  buildSeatHighlightLookup,
  buildDropConfirmLookup,
  getTooltipName,
  withoutUnavailableWeights,
  formatPercent,
} from '@/utils';
import { hasPlanFeedback, poorTableKey } from '@/utils/data/planUsage';
import {
  buildBadgeHighlightLookup,
  type BadgeDisplayMode,
  type BadgeHoverSettings,
} from '@/utils/ui/seatBadges';
import { buildBadgeDisplayGroup } from '@/components/SeatingPlanGenerator/canvas/badgeDisplayGroup';
import {
  buildFeatureVisibilityGroup,
  getFeatureAvailability,
} from '@/components/SeatingPlanGenerator/canvas/featureVisibilityGroup';
import { buildNameDisplayGroup } from '@/components/SeatingPlanGenerator/canvas/nameDisplayGroup';
import { buildPhotoDisplayGroup } from '@/components/SeatingPlanGenerator/canvas/photoDisplayGroup';
import { useSeatBadgeView } from '@/hooks/canvas/useSeatBadgeView';
import type { FeatureVisibilityFlags } from '@/utils/ui';
import type {
  MixSettings,
  SeatingArrangement,
  ClassroomTable,
  ClassroomScene,
  ClassroomFeatureType,
  Student,
  SavedPlan,
  PlanUsage,
  PhotoDisplayMode,
} from '@/types';
import {
  calculateCriteriaWeightedScore,
  type CriterionFulfillment,
} from '@/utils/algorithm/seatingStatistics';
import { useIsDarkMode } from '@/hooks/useIsDarkMode';
import { usePlanExits } from '@/hooks/plan/usePlanExits';
import type { MixOutcome } from '@/hooks/useSeatingMixHandler';
import { usePlanShortcuts } from '@/hooks/plan/usePlanShortcuts';
import { useFirstVisit } from '@/hooks/ui/useFirstVisit';
import { useLayoutMode } from '@/hooks/ui/useLayoutMode';
import { usePortraitTurn } from '@/hooks/ui/usePortraitTurn';
import { turnPlanScene } from '@/utils/ui/portraitPlan';
import { createSuspendedWeights } from '@/hooks/ui/useMixCriteria';
import { buildCriterionHighlightEntries } from '@/utils/algorithm/criterionHighlights';
import type {
  DragPreview,
  DragOrigin,
  DragHover,
  LockedDropTarget,
  DragSeatConfig,
} from '@/hooks/ui/useDragDropState';
import DragGhost from '@/components/scene/DragGhost';
import { useHasHoverPointer } from '@/hooks/ui/useHasHoverPointer';
import type { TemplateDragPreview } from '@/types/templateDrag';
import {
  touchHitAreaBorderlessClass,
  workspaceFitLayerClass,
  workspaceFitStageClass,
  workspaceLayerClass,
  workspaceStageClass,
} from '@/components/shell/shellTokens';

/**
 * A line about the plan, above the plan: what changed or went wrong, and what
 * can be done about it in grey. It sits inside the stage because it concerns
 * the plan alone — a strip across the layer would push the toolbar out of line
 * with the inspector — and its buttons are never blue, because the layer's one
 * primary button is the status bar's.
 */
function PlanNotice({
  role = 'status',
  icon,
  action,
  children,
}: {
  role?: 'status' | 'alert';
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      role={role}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-(--border-card) bg-(--surface-card) px-3 py-2 text-sm text-(--text-page)"
    >
      {/* The words keep a width of their own: `flex-1` alone starts them at
          none, so the row never wrapped and on a phone the buttons lay over
          a column one word wide. Too narrow for both, the buttons go under. */}
      <div className="flex min-w-64 flex-1 items-start gap-2">
        {icon}
        <div className="min-w-0">{children}</div>
      </div>
      {action}
    </div>
  );
}

/** The symbol of "Erfahrung", which the band asking for the tables wears. */
const FeedbackIcon = CRITERIA_ICON_MAP.considerPlanFeedback;

const planNoticeActionClass = `${secondaryButtonClass} h-8 shrink-0 px-3 text-xs`;

type Props = {
  settings: MixSettings;
  setMixSettings: React.Dispatch<React.SetStateAction<MixSettings>>;
  handleMix: () => Promise<MixOutcome>;
  isMixing: boolean;
  autoMixing?: boolean;
  autoMixError?: string | null;
  featureVisibility: FeatureVisibilityFlags;
  setFeatureVisible: (type: ClassroomFeatureType, visible: boolean) => void;
  canvasWidth: number;
  classroomHeight: number;
  photoDisplayMode: PhotoDisplayMode;
  setPhotoDisplayMode: React.Dispatch<React.SetStateAction<PhotoDisplayMode>>;
  nameDisplay: NameDisplayMode;
  setNameDisplay: React.Dispatch<React.SetStateAction<NameDisplayMode>>;
  /** Which badges the seats show; see `BadgeDisplayMode`. */
  badgeDisplay: BadgeDisplayMode;
  setBadgeDisplay: React.Dispatch<React.SetStateAction<BadgeDisplayMode>>;
  /** What pointing at a badge does; see `BadgeHoverSettings`. */
  badgeHover: BadgeHoverSettings;
  setBadgeHover: React.Dispatch<React.SetStateAction<BadgeHoverSettings>>;
  sceneTables: ClassroomTable[];
  /** What the canvas draws: the arrangement, or empty seats where it does not fit. */
  currentSeating: SeatingArrangement;
  /**
   * A plan made for other tables is in the state — the room was set up anew
   * under it — and nothing has mixed it over yet. Its statistics describe
   * tables that are gone.
   */
  seatingStale?: boolean;
  students: Student[];
  emptySeating: SeatingArrangement;
  moveStudent?: (
    fromTable: number,
    fromSeat: number,
    toTable: number,
    toSeat: number,
  ) => boolean;
  isSeatLocked?: (table: number, seat: number) => boolean;
  toggleLock?: (studentId: string, table: number, seat: number) => void;
  handleSeatDragStart: (student: Student, config: DragSeatConfig) => void;
  handleSeatDrag: (x: number, y: number) => void;
  handleSeatDragEnd: () => void;
  dragOrigin: DragOrigin | null;
  dragHover: DragHover | null;
  lockedDropTarget: LockedDropTarget | null;
  handleSeatHoverChange: (hover: DragHover | null) => void;
  handleLockedDrop: (target: DragHover) => void;
  dragPreview: DragPreview | null;
  planName: string;
  saveSeatingPlan: (name: string, scene: ClassroomScene) => void;
  classroomScene: ClassroomScene;
  seatingMode?: 'table' | 'circle';
  onModeChange?: (mode: 'table' | 'circle') => void;
  showModeToggle?: boolean;
  lastStatistics?: CriterionFulfillment[] | null;
  onCloseStatistics?: () => void;
  onOpenStatistics?: () => void;
  showStatisticsBadge?: boolean;
  templateDragPreview?: TemplateDragPreview | null;
  hasPendingStudentUpdates?: boolean;
  onAcknowledgeStudentUpdates?: () => void;
  statisticsHighlight?: import('@/types').StatisticHighlightState | null;
  setStatisticsHighlight?: React.Dispatch<
    React.SetStateAction<import('@/types').StatisticHighlightState | null>
  >;
  setStatisticsHighlightMode?: (
    mode: import('@/types').StatisticHighlightMode | null,
  ) => void;
  clearStatisticsHighlight?: () => void;
  seatingHistory?: SavedPlan[];
  /** Records of plans that were really in use; see `buildPreviousPairs`. */
  planUsage?: PlanUsage[];
  /** When the neighbourhoods were last reset; see `buildPreviousPairs`. */
  planUsageSince?: string | null;
  /** Whether the class marks its plans by hand; see `buildPreviousPairs`. */
  planUsageManual?: boolean;
};

export default function SeatingPlanEditorView({
  settings,
  setMixSettings,
  handleMix,
  isMixing,
  autoMixing = false,
  autoMixError = null,
  featureVisibility,
  setFeatureVisible,
  canvasWidth,
  classroomHeight,
  photoDisplayMode,
  setPhotoDisplayMode,
  nameDisplay,
  setNameDisplay,
  badgeDisplay,
  setBadgeDisplay,
  badgeHover,
  setBadgeHover,
  sceneTables,
  currentSeating,
  seatingStale = false,
  students,
  emptySeating,
  moveStudent,
  isSeatLocked,
  toggleLock,
  handleSeatDragStart,
  handleSeatDrag,
  handleSeatDragEnd,
  dragOrigin,
  dragHover,
  lockedDropTarget,
  handleSeatHoverChange,
  handleLockedDrop,
  dragPreview,
  planName,
  saveSeatingPlan,
  classroomScene,
  seatingMode,
  onModeChange,
  showModeToggle,
  lastStatistics: mixStatistics,
  onCloseStatistics,
  onOpenStatistics,
  showStatisticsBadge,
  templateDragPreview = null,
  hasPendingStudentUpdates = false,
  onAcknowledgeStudentUpdates,
  statisticsHighlight = null,
  setStatisticsHighlight,
  setStatisticsHighlightMode,
  clearStatisticsHighlight,
  seatingHistory = [],
  planUsage = [],
  planUsageSince = null,
  planUsageManual = false,
}: Props) {
  const isDark = useIsDarkMode();
  const { t } = useTranslation('generator');
  // "Erfahrung" shows once a plan in use has feedback (decision 0054).
  const planFeedback = React.useMemo(
    () => hasPlanFeedback(planUsage),
    [planUsage],
  );
  // Marks the visit (`spg.hasVisitedApp`) for the onboarding tour record.
  useFirstVisit();
  const layoutMode = useLayoutMode();
  const isPhone = layoutMode === 'phone';
  // A phone or a tablet held upright shows the plan turned a quarter, the
  // board at the bottom: a 3:2 room took a third of the stage there and left the
  // rest empty. Only the drawing turns — saving, the criteria and the
  // highlights keep the stored room (`turnPlanScene`). The room layer turns
  // the same way, and the turn of the device turns the frame into place.
  const planTurn = usePortraitTurn(classroomScene);
  const shownPlan = React.useMemo(
    () =>
      planTurn === null
        ? {
            tables: sceneTables,
            features: classroomScene.features ?? [],
            width: canvasWidth,
            height: classroomHeight,
          }
        : turnPlanScene(
            sceneTables,
            classroomScene.features ?? [],
            planTurn,
            canvasWidth,
            classroomHeight,
          ),
    [
      canvasWidth,
      classroomHeight,
      classroomScene.features,
      planTurn,
      sceneTables,
    ],
  );
  // The floor takes the canvas surface as a custom property, so light and
  // dark come from the one place that defines it. No grid: it helps to align
  // on the room layer and would only add noise behind the students.
  const backgroundColor = 'var(--canvas-bg)';

  const handlePhotoDisplayModeChange = React.useCallback(
    (next: PhotoDisplayMode) => setPhotoDisplayMode(() => next),
    [setPhotoDisplayMode],
  );
  const studentNames = React.useMemo(
    () => students.map((student) => student.name),
    [students],
  );
  const hasHoverPointer = useHasHoverPointer();
  const handleBadgeDisplayChange = React.useCallback(
    (next: BadgeDisplayMode) => setBadgeDisplay(() => next),
    [setBadgeDisplay],
  );
  const handleBadgeHoverChange = React.useCallback(
    (next: BadgeHoverSettings) => setBadgeHover(() => next),
    [setBadgeHover],
  );
  // The badges the seats show, and the one a pointer is on, whose students
  // light up — shared with the circle (`useSeatBadgeView`).
  const { badgeView, badgeFocus, reportBadgeFocus } = useSeatBadgeView(
    badgeDisplay,
    settings,
    badgeHover.highlight,
  );
  const featureAvailability = React.useMemo(
    () => getFeatureAvailability(classroomScene.features),
    [classroomScene.features],
  );

  const seatingSettingsGroups = React.useMemo(
    () => [
      buildPhotoDisplayGroup({
        id: 'editor-photos',
        optionId: 'photo-display-mode',
        value: photoDisplayMode,
        onChange: handlePhotoDisplayModeChange,
        hasHover: hasHoverPointer,
        t,
      }),
      buildNameDisplayGroup({
        id: 'editor-names',
        value: nameDisplay,
        onChange: setNameDisplay,
        names: studentNames,
        t,
      }),
      buildBadgeDisplayGroup({
        id: 'editor-badges',
        value: badgeDisplay,
        onChange: handleBadgeDisplayChange,
        hover: badgeHover,
        onHoverChange: handleBadgeHoverChange,
        students,
        onFocusChange: reportBadgeFocus,
        t,
      }),
      buildFeatureVisibilityGroup({
        id: 'editor-features',
        title: t('layout.roomElements'),
        t,
        isChecked: (type) =>
          featureAvailability[type] === true &&
          featureVisibility[type] !== false,
        isDisabled: (type) => featureAvailability[type] !== true,
        onToggle: setFeatureVisible,
      }),
    ],
    [
      featureAvailability,
      featureVisibility,
      hasHoverPointer,
      setFeatureVisible,
      handlePhotoDisplayModeChange,
      nameDisplay,
      setNameDisplay,
      studentNames,
      badgeDisplay,
      handleBadgeDisplayChange,
      badgeHover,
      handleBadgeHoverChange,
      reportBadgeFocus,
      students,
      photoDisplayMode,
      t,
    ],
  );
  const [viewportOffset, setViewportOffset] = React.useState({
    left: 0,
    top: 0,
  });
  // The fulfilment of a plan for other tables is not this plan's.
  const lastStatistics = seatingStale ? null : mixStatistics;
  const hasStatistics = Boolean(lastStatistics && lastStatistics.length > 0);
  const statisticsScore = React.useMemo(() => {
    if (!lastStatistics || lastStatistics.length === 0) {
      return 0;
    }
    return Math.round(calculateCriteriaWeightedScore(lastStatistics));
  }, [lastStatistics]);
  const effectiveSeating = React.useMemo(
    () =>
      currentSeating.map((seating, tIndex) =>
        seating?.length ? seating : (emptySeating[tIndex] ?? []),
      ),
    [currentSeating, emptySeating],
  );
  // The fulfilment in the status bar turns the values per criterion on and
  // off: from `lg` up beside each criterion in the inspector's column, below
  // it in a band under the plan as well, since there the inspector is a sheet
  // or a drawer over the stage — see `FulfillmentBand`.
  const statisticsVisible = Boolean(
    showStatisticsBadge && lastStatistics && lastStatistics.length > 0,
  );
  const showsFulfillmentBand = statisticsVisible && layoutMode !== 'desktop';
  const seatHighlightLookup = React.useMemo(
    () => buildSeatHighlightLookup(statisticsHighlight),
    [statisticsHighlight],
  );
  const badgeHighlightLookup = React.useMemo(
    () => buildBadgeHighlightLookup(badgeFocus, effectiveSeating, students),
    [badgeFocus, effectiveSeating, students],
  );
  // A criterion the teacher pinned stays on the plan; a hovered badge only
  // takes over from a passing criterion hover, the way two hovers would.
  // The seats a student has just moved between ring green for a moment.
  const [dropConfirm, setDropConfirm] = React.useState<{
    id: number;
    seats: DragOrigin[];
  } | null>(null);
  const [dropAnnouncement, setDropAnnouncement] = React.useState('');
  React.useEffect(() => {
    if (!dropConfirm) return undefined;
    const timeout = window.setTimeout(() => setDropConfirm(null), 900);
    return () => window.clearTimeout(timeout);
  }, [dropConfirm]);
  const dropConfirmLookup = React.useMemo(
    () => buildDropConfirmLookup(dropConfirm?.seats ?? []),
    [dropConfirm],
  );
  const handleSeatDropped = React.useCallback(
    (from: DragOrigin, to: DragOrigin, source: 'pointer' | 'keyboard') => {
      // Read before the move lands: the seat it went to held the other one.
      const moved = effectiveSeating[from.tableIndex]?.[from.seatIndex];
      const other = effectiveSeating[to.tableIndex]?.[to.seatIndex] ?? null;
      setDropConfirm({ id: Date.now(), seats: other ? [to, from] : [to] });
      // The keyboard path speaks for itself (`useSeatKeyboardMove`).
      if (source !== 'pointer' || !moved) return;
      setDropAnnouncement(
        other
          ? t('drag.announce.swapped', {
              name: getTooltipName(moved.name),
              other: getTooltipName(other.name),
            })
          : t('drag.announce.moved', {
              name: getTooltipName(moved.name),
              table: to.tableIndex + 1,
              seat: to.seatIndex + 1,
            }),
      );
    },
    [effectiveSeating, t],
  );

  const canvasSeatHighlights =
    dropConfirmLookup ??
    (statisticsHighlight?.mode === 'persistent'
      ? seatHighlightLookup
      : (badgeHighlightLookup ?? seatHighlightLookup));
  const mixingLocked = isMixing || autoMixing;
  /**
   * What the highlight is showing, in words: the criterion and how many of the
   * seats it touches are short of it.
   */
  const highlightNotice = React.useMemo(() => {
    if (!statisticsHighlight || statisticsHighlight.mode !== 'persistent') {
      return null;
    }
    const criterion = lastStatistics?.find(
      (entry) => entry.key === statisticsHighlight.key,
    );
    if (!criterion) return null;
    const open = statisticsHighlight.entries.filter(
      (entry) => entry.status !== 'ok',
    ).length;
    return { key: criterion.key, open };
  }, [lastStatistics, statisticsHighlight]);

  // The cross that takes the marking off leaves with it; the focus goes on
  // to the fulfilment that takes its place, not to the page.
  const fulfillmentButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const refocusFulfillmentRef = React.useRef(false);
  const handleHighlightClear = React.useCallback(() => {
    refocusFulfillmentRef.current = true;
    clearStatisticsHighlight?.();
  }, [clearStatisticsHighlight]);
  React.useEffect(() => {
    if (highlightNotice || !refocusFulfillmentRef.current) return;
    refocusFulfillmentRef.current = false;
    fulfillmentButtonRef.current?.focus();
  }, [highlightNotice]);

  const activeHighlightKey = statisticsHighlight?.key ?? null;
  const activeHighlightMode = statisticsHighlight?.mode ?? null;
  const buildHighlightEntriesForCriterion = React.useCallback(
    (criterion: CriterionFulfillment) =>
      buildCriterionHighlightEntries({
        criterionKey: criterion.key,
        arrangement: effectiveSeating,
        scene: classroomScene,
        students,
        settings,
        seatingHistory,
        planUsage,
        planUsageSince,
        planUsageManual,
      }),
    [
      classroomScene,
      effectiveSeating,
      students,
      settings,
      planUsage,
      planUsageSince,
      planUsageManual,
      seatingHistory,
    ],
  );

  const handleCriterionHover = React.useCallback(
    (criterion: CriterionFulfillment) => {
      if (!setStatisticsHighlight) return;
      if (statisticsHighlight?.mode === 'persistent') return;
      const entries = buildHighlightEntriesForCriterion(criterion);
      if (!entries.length) {
        setStatisticsHighlight(null);
        return;
      }
      setStatisticsHighlight({
        key: criterion.key,
        mode: 'hover',
        entries,
      });
      setStatisticsHighlightMode?.('hover');
    },
    [
      buildHighlightEntriesForCriterion,
      setStatisticsHighlight,
      setStatisticsHighlightMode,
      statisticsHighlight?.mode,
    ],
  );

  const handleCriterionHoverEnd = React.useCallback(() => {
    if (!setStatisticsHighlight) return;
    setStatisticsHighlight((current) =>
      current && current.mode === 'hover' ? null : current,
    );
  }, [setStatisticsHighlight]);

  const handleCriterionToggle = React.useCallback(
    (criterion: CriterionFulfillment) => {
      if (!setStatisticsHighlight) return;
      setStatisticsHighlight((current) => {
        const isSamePersistent =
          current &&
          current.key === criterion.key &&
          current.mode === 'persistent';
        if (isSamePersistent) {
          return null;
        }
        const entries = buildHighlightEntriesForCriterion(criterion);
        if (!entries.length) {
          return null;
        }
        return {
          key: criterion.key,
          mode: 'persistent',
          entries,
        };
      });
      setStatisticsHighlightMode?.('persistent');
    },
    [
      buildHighlightEntriesForCriterion,
      setStatisticsHighlight,
      setStatisticsHighlightMode,
    ],
  );

  const sidebarFulfillment = statisticsVisible
    ? (lastStatistics ?? undefined)
    : undefined;
  const fulfillmentProps = React.useMemo(
    () => ({
      fulfillment: sidebarFulfillment,
      // A phone shows the criteria in a sheet that covers the plan, so marking
      // seats from there would point at something nobody can see. The values
      // themselves still show.
      onHighlightHover: isPhone ? undefined : handleCriterionHover,
      onHighlightLeave: isPhone ? undefined : handleCriterionHoverEnd,
      onHighlightToggle: isPhone ? undefined : handleCriterionToggle,
      activeHighlightKey,
      activeHighlightMode,
    }),
    [
      activeHighlightKey,
      activeHighlightMode,
      handleCriterionHover,
      handleCriterionHoverEnd,
      handleCriterionToggle,
      isPhone,
      sidebarFulfillment,
    ],
  );

  // The fulfilment in the status bar switches the values per criterion — the
  // one place that states it, the inspector repeats it nowhere. Turning them
  // on from `lg` up unfolds the inspector's column; below it they come as a
  // band under the plan, and a drawer would cover the seats they light.
  // Turning them off leaves the inspector as it is.
  const { setFolded } = useInspector();
  const handleFulfillmentToggle = React.useCallback(() => {
    if (showStatisticsBadge) {
      onCloseStatistics?.();
      return;
    }
    onOpenStatistics?.();
    if (isBreakpointUp('lg')) setFolded(false);
  }, [onCloseStatistics, onOpenStatistics, setFolded, showStatisticsBadge]);

  React.useEffect(() => {
    if (!statisticsHighlight || !setStatisticsHighlight) {
      return;
    }
    const targetCriterion = lastStatistics?.find(
      (criterion) => criterion.key === statisticsHighlight.key,
    );
    if (!targetCriterion) {
      return;
    }

    const nextEntries = buildHighlightEntriesForCriterion(targetCriterion);
    const prevEntries = statisticsHighlight.entries;
    const entriesChanged =
      prevEntries.length !== nextEntries.length ||
      prevEntries.some((entry, index) => {
        const next = nextEntries[index];
        if (!next) return true;
        return (
          entry.target.tableIndex !== next.target.tableIndex ||
          entry.target.seatIndex !== next.target.seatIndex ||
          entry.status !== next.status ||
          Math.round(entry.percentage) !== Math.round(next.percentage)
        );
      });

    if (!entriesChanged) {
      return;
    }

    setStatisticsHighlight((current) => {
      if (!current || current.key !== statisticsHighlight.key) {
        return current;
      }
      return {
        ...current,
        entries: nextEntries,
      };
    });
  }, [
    buildHighlightEntriesForCriterion,
    lastStatistics,
    statisticsHighlight,
    setStatisticsHighlight,
  ]);

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const updateOffset = () => {
      const { offsetLeft, offsetTop } = getViewportMetrics();
      const nextOffset = {
        left: offsetLeft,
        top: offsetTop,
      };
      setViewportOffset((previous) =>
        previous.left === nextOffset.left && previous.top === nextOffset.top
          ? previous
          : nextOffset,
      );
    };

    updateOffset();

    const removeScroll = onVisualViewport('scroll', updateOffset);
    const removeResize = onVisualViewport('resize', updateOffset);

    return () => {
      removeScroll();
      removeResize();
    };
  }, []);

  React.useEffect(() => {
    if (!showStatisticsBadge) {
      clearStatisticsHighlight?.();
    }
  }, [showStatisticsBadge, clearStatisticsHighlight]);

  // Exporting and presenting live at the end of the status bar, which saves
  // first through `usePlanExits`; Ctrl/⌘+E reaches the same one
  // implementation. The circle registers the same keys (`usePlanShortcuts`).
  const { exportPlan } = usePlanExits();
  const handleSaveShortcut = React.useCallback(
    () => saveSeatingPlan(planName, classroomScene),
    [classroomScene, planName, saveSeatingPlan],
  );
  // "Mischen" asks once how a plan in use went before it mixes it over, and
  // the stage asks for the tables where it did not work (decision 0054).
  const feedbackFlow = usePlanFeedbackFlow({ handleMix, mixingLocked });
  const { requestMix, picking, finishPicking } = feedbackFlow;
  const feedbackTables = usePlanFeedbackTables(
    currentSeating,
    classroomScene,
    students,
  );
  const chosenFeedbackTables = React.useMemo(
    () => new Set((feedbackFlow.feedback?.poorTables ?? []).map(poorTableKey)),
    [feedbackFlow.feedback],
  );
  // A button that asks passes itself as where the question stands
  // (`requestMix(anchor)`); the status bar's "Mischen" stands in for the
  // keyboard.
  const mixButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const requestMixFrom = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => requestMix(event.currentTarget),
    [requestMix],
  );
  // From the keyboard the question stands at the status bar's "Mischen".
  const requestMixByKey = React.useCallback(
    () => requestMix(mixButtonRef.current),
    [requestMix],
  );
  // Escape ends choosing the tables, without mixing.
  React.useEffect(() => {
    if (!picking) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      finishPicking(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [finishPicking, picking]);
  usePlanShortcuts({
    onSave: handleSaveShortcut,
    onExport: exportPlan,
    onMix: requestMixByKey,
  });

  // What "all criteria off" cleared, for "all on" to bring back — shared by the
  // switch beside the inspector's heading and the panel under it, so each can
  // undo the other.
  // Kept for this visit of the step only: classes are switched in step 1, so
  // one class's weights can never come back in another.
  const [suspendedWeights] = React.useState(createSuspendedWeights);

  // Criteria the class has no data for are hidden in every sidebar density, so
  // their weights are cleared whichever density is on screen. `settings` is a
  // dependency because "all on" and the default weights set hidden ones too —
  // hence the check first: an update that clears nothing must not be sent, or
  // a setter that returns a new object each time would restart this effect
  // forever.
  React.useEffect(() => {
    if (withoutUnavailableWeights(settings, students) === settings) {
      return;
    }
    setMixSettings((prev) => withoutUnavailableWeights(prev, students));
  }, [students, settings, setMixSettings]);

  return (
    <div className="flex flex-1 flex-col lg:min-h-0">
      {/* The rail stands beside the canvas from `md` up, the step at which
          `useLayoutMode` stops making it a drawer (`BREAKPOINTS` mirrors
          Tailwind's scale), so the two cannot leave it stacked on top. */}
      <div className={`${workspaceLayerClass} ${workspaceFitLayerClass}`}>
        <SmartSidebar>
          {({ isExpanded }) => (
            <PlanToolPanel
              density={isExpanded ? 'comfortable' : 'compact'}
              seatingMode={seatingMode}
              onModeChange={onModeChange}
              showModeToggle={showModeToggle}
              settingsGroups={seatingSettingsGroups}
            />
          )}
        </SmartSidebar>

        {/* The plan is the inspector's, as the room is the room's: its name,
            saving it and opening another first, then why it looks like this
            — the recipe and the criteria — not in the toolbar opposite. How
            well it meets them is the status bar's to state. */}
        <InspectorPortal label={t('planSave.section')}>
          <PlanInspectorHeader />
          <InspectorBody>
            {/* How the plan went, which it shares with the stage and with
                "Mischen" (decision 0054). */}
            <PlanFeedbackContext.Provider value={feedbackFlow}>
              <PlanSection />
            </PlanFeedbackContext.Provider>
            {/* The recipe first: it sets every criterion below at once. */}
            <MixRecipeSection
              settings={settings}
              setMixSettings={setMixSettings}
              students={students}
              suspendedWeights={suspendedWeights}
              planFeedback={planFeedback}
            />
            {/* What the mixing cannot meet in this class and room, there
                only while there is something to say. */}
            <MixHintsSection
              students={students}
              scene={classroomScene}
              settings={settings}
              nameDisplay={nameDisplay}
            />
            <SmartMixControls
              settings={settings}
              setMixSettings={setMixSettings}
              students={students}
              suspendedWeights={suspendedWeights}
              planFeedback={planFeedback}
              {...fulfillmentProps}
            />
          </InspectorBody>
        </InspectorPortal>

        {/* The layer's one primary action, in the middle of the status bar
            beside undo/redo, which take a mix back; below `md` it hangs over
            the bar's middle instead, where its word has room. */}
        <StatusBarPortal slot="action">
          <span className="relative flex">
            <button
              ref={mixButtonRef}
              type="button"
              data-tour={TOUR_ANCHORS.mixButton}
              onClick={requestMixFrom}
              disabled={mixingLocked}
              title={t('mixButton.shortcut')}
              aria-label={t('actions.mixAgain')}
              className={`${primaryButtonClass} ${touchHitAreaBorderlessClass} flex h-9 items-center gap-2 whitespace-nowrap ${
                mixingLocked ? 'cursor-not-allowed opacity-60' : ''
              }`}
            >
              <ShuffleIcon className="h-4 w-4" aria-hidden="true" />
              <span>{t('actions.mixAgain')}</span>
            </button>
          </span>
        </StatusBarPortal>
        {/* The question before a mix stands at the button that asked, over
            the stage or over the status bar (review of 2026-11-28, N46). */}
        {feedbackFlow.question?.anchor && (
          <MixFeedbackQuestion
            question={feedbackFlow.question}
            onAnswer={feedbackFlow.answer}
            anchor={feedbackFlow.question.anchor}
          />
        )}

        {/* How well the plan meets the criteria, at the bar's left end where
            the other layers state their numbers. The chart icon of the values
            per criterion it switches on says what the figure is where the bar
            is too narrow for the word, and stands beside the word elsewhere,
            so the button looks the same on every screen. While a criterion's
            marking stands, the same place names it instead. */}
        {hasStatistics && onOpenStatistics && highlightNotice && (
          <StatusBarPortal slot="status">
            <HighlightStatus
              criterionKey={highlightNotice.key}
              openCount={highlightNotice.open}
              onClear={handleHighlightClear}
            />
          </StatusBarPortal>
        )}
        {hasStatistics && onOpenStatistics && !highlightNotice && (
          <StatusBarPortal slot="status">
            <button
              ref={fulfillmentButtonRef}
              type="button"
              data-tour={TOUR_ANCHORS.planFulfillment}
              onClick={handleFulfillmentToggle}
              aria-pressed={Boolean(showStatisticsBadge)}
              aria-label={`${t('editor.fulfillmentLabel')} ${formatPercent(statisticsScore)}`}
              title={
                showStatisticsBadge
                  ? t('editor.hideFulfillment')
                  : t('editor.showFulfillment')
              }
              className={`${touchHitAreaBorderlessClass} inline-flex min-w-0 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 py-1 text-xs tabular-nums text-(--text-muted) transition hover:bg-(--surface-sunken) hover:text-(--text-page) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring) pointer-coarse:h-9 sm:gap-1.5 sm:px-1.5 sm:text-sm`}
            >
              <ChartBarIcon size={16} aria-hidden="true" className="shrink-0" />
              <span className={statusBarWordClass}>
                {t('editor.fulfillmentLabel')}
              </span>{' '}
              <span className="font-semibold text-(--text-page)">
                {formatPercent(statisticsScore)}
              </span>
            </button>
          </StatusBarPortal>
        )}

        <div
          className={`${workspaceStageClass} ${workspaceFitStageClass} relative flex flex-col`}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-4 lg:min-h-0">
            {!autoMixing && autoMixError && (
              <PlanNotice
                role="alert"
                icon={
                  <WarningIcon
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-(--button-icon-danger-text)"
                  />
                }
                action={
                  <button
                    type="button"
                    onClick={() => void handleMix()}
                    disabled={mixingLocked}
                    className={planNoticeActionClass}
                  >
                    {t('actions.retryMix')}
                  </button>
                }
              >
                <p className="font-semibold">{t('editor.autoMixFailed')}</p>
                <p className="text-(--text-muted)">{autoMixError}</p>
              </PlanNotice>
            )}
            {/* Grey, not blue: the status bar's "Neu mischen" stays the one
                primary button, the notice only offers the same step where
                the reason for it is written. */}
            {/* Mixing a plan for other tables over is what the plan layer
                does on its own; this stands in where it could not — a run
                that failed, a student without a gender. */}
            {seatingStale && !mixingLocked && (
              <PlanNotice
                icon={
                  <InfoIcon
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-(--text-muted)"
                  />
                }
                action={
                  <button
                    type="button"
                    onClick={() => void handleMix()}
                    className={planNoticeActionClass}
                  >
                    {t('actions.mixNow')}
                  </button>
                }
              >
                <p className="font-semibold">{t('editor.tablesChanged')}</p>
                <p className="text-(--text-muted)">
                  {t('editor.tablesChangedHint')}
                </p>
              </PlanNotice>
            )}
            {hasPendingStudentUpdates && !seatingStale && (
              <PlanNotice
                icon={
                  <InfoIcon
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-(--text-muted)"
                  />
                }
                action={
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={requestMixFrom}
                      disabled={mixingLocked}
                      className={planNoticeActionClass}
                    >
                      {t('actions.mixNow')}
                    </button>
                    {onAcknowledgeStudentUpdates && (
                      <button
                        type="button"
                        onClick={onAcknowledgeStudentUpdates}
                        className={planNoticeActionClass}
                      >
                        {t('editor.hideNotice')}
                      </button>
                    )}
                  </div>
                }
              >
                <p className="font-semibold">{t('editor.classDataChanged')}</p>
                <p className="text-(--text-muted)">
                  {t('editor.classDataChangedHint')}
                </p>
              </PlanNotice>
            )}
            {/* While the teacher says where a plan in use did not work: the
                tables are buttons over the plan (`PlanFeedbackPicker`). */}
            {picking && (
              <PlanNotice
                icon={
                  <FeedbackIcon
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-(--data-history)"
                  />
                }
                action={
                  <button
                    type="button"
                    onClick={() => finishPicking(picking === 'mix')}
                    className={planNoticeActionClass}
                  >
                    {picking === 'mix'
                      ? t('actions.mixAgain')
                      : t('planFeedback.pickDone')}
                  </button>
                }
              >
                <p className="font-semibold">{t('planFeedback.tables')}</p>
                <p className="text-(--text-muted)">
                  {chosenFeedbackTables.size > 0
                    ? t('planFeedback.picked', {
                        count: chosenFeedbackTables.size,
                      })
                    : t('planFeedback.pickedNone')}
                </p>
              </PlanNotice>
            )}
            {/* The notices above take their height out of the stage, so the
                plan is fitted into what is left rather than into the whole
                stage, which would push its bottom edge out of sight. */}
            <div
              className={`${canvasStageClass} ${canvasFillClass} lg:min-h-0 lg:flex-1`}
            >
              <div
                data-testid="classroom-canvas"
                data-tour={TOUR_ANCHORS.planCanvas}
                className={`${canvasFrameClass} ${canvasFitClass} relative select-none ${
                  planTurn === null ? '' : `${canvasFitTurnedClass} mx-auto`
                }`}
                style={{ maxWidth: '100vw' }}
              >
                <div
                  style={{
                    backgroundColor,
                  }}
                  className="relative h-auto w-full rounded-none"
                >
                  {picking && (
                    <PlanFeedbackPicker
                      width={shownPlan.width}
                      height={shownPlan.height}
                      tables={shownPlan.tables}
                      units={feedbackTables}
                      chosen={chosenFeedbackTables}
                      onToggle={feedbackFlow.toggleTable}
                    />
                  )}
                  <SeatingPlanCanvas
                    canvasWidth={shownPlan.width}
                    classroomHeight={shownPlan.height}
                    sceneTables={shownPlan.tables}
                    features={shownPlan.features}
                    currentSeating={effectiveSeating}
                    allStudents={students}
                    selectedTableIds={[]}
                    featureVisibility={featureVisibility}
                    selectionBox={null}
                    handlePointerMove={() => {}}
                    handlePointerUp={() => {}}
                    beginSelection={() => {}}
                    startTablePointerDrag={() => {}}
                    templateDragPreview={templateDragPreview}
                    toggleSelect={() => []}
                    handleSeatDragStart={handleSeatDragStart}
                    handleSeatDrag={handleSeatDrag}
                    handleSeatDragEnd={handleSeatDragEnd}
                    dragOrigin={dragOrigin}
                    dragHover={dragHover}
                    lockedDropTarget={lockedDropTarget}
                    onSeatHoverChange={handleSeatHoverChange}
                    onLockedSeatDrop={handleLockedDrop}
                    moveStudent={moveStudent}
                    isSeatLocked={isSeatLocked}
                    toggleLock={toggleLock}
                    isDark={isDark}
                    seatHighlights={canvasSeatHighlights}
                    photoDisplayMode={photoDisplayMode}
                    nameDisplay={nameDisplay}
                    badgeView={badgeView}
                    onBadgeFocusChange={reportBadgeFocus}
                    showBadgeTooltip={badgeHover.tooltip}
                    onSeatDropped={handleSeatDropped}
                    dropAnnouncement={dropAnnouncement}
                  />
                  {autoMixing && (
                    <div
                      role="status"
                      className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-(--surface-card)/80 backdrop-blur-sm"
                    >
                      <div className="flex flex-col items-center gap-2 text-sm font-medium text-(--text-page)">
                        <SpinnerGapIcon className="h-5 w-5 animate-spin text-(--text-badge)" />
                        <span>{t('editor.autoMixRunning')} …</span>
                      </div>
                    </div>
                  )}
                </div>
                {/* The plan shows where the student would land; the chip
                    says who is in hand. */}
                {dragPreview && (
                  <DragGhost
                    x={dragPreview.x + viewportOffset.left}
                    y={dragPreview.y + viewportOffset.top}
                    pointerType={dragPreview.pointerType}
                    name={getDisplayNameForMode(
                      dragPreview.student.name,
                      'table',
                      dragPreview.nameDisplay,
                      dragPreview.nameLabels,
                    )}
                    appearance={dragPreview.appearance}
                    blocked={Boolean(dragHover?.locked)}
                  />
                )}
              </div>
            </div>
            {/* Below `lg` the criteria are in the drawer from the switch at
                the right end of the status bar; only their values come under
                the plan, where the seats they light stay in view. */}
            {showsFulfillmentBand && lastStatistics && (
              <FulfillmentBand
                criteria={lastStatistics}
                onHighlightHover={handleCriterionHover}
                onHighlightLeave={handleCriterionHoverEnd}
                onHighlightToggle={handleCriterionToggle}
                activeHighlightKey={activeHighlightKey}
                activeHighlightMode={activeHighlightMode}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
