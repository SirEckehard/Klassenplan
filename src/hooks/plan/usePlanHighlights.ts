// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildDropConfirmLookup,
  buildSeatHighlightLookup,
  getTooltipName,
} from '@/utils';
import { buildBadgeHighlightLookup } from '@/utils/ui/seatBadges';
import {
  calculateCriteriaWeightedScore,
  type CriterionFulfillment,
} from '@/utils/algorithm/seatingStatistics';
import { buildCriterionHighlightEntries } from '@/utils/algorithm/criterionHighlights';
import { useInspector } from '@/contexts/InspectorContext';
import { isBreakpointUp } from '@/hooks/ui/useBreakpoint';
import type { useLayoutMode } from '@/hooks/ui/useLayoutMode';
import type { useSeatBadgeView } from '@/hooks/canvas/useSeatBadgeView';
import type { DragOrigin } from '@/hooks/ui/useDragDropState';
import type { SeatingPlanEditorProps } from '@/components/SeatingPlanGenerator/SeatingPlanEditorView';

/** The props the view has defaulted by the time it hands them on. */
type Defaulted =
  | 'seatingStale'
  | 'statisticsHighlight'
  | 'seatingHistory'
  | 'planUsage'
  | 'planUsageSince'
  | 'planUsageManual';

export type PlanHighlightsInput = Pick<
  SeatingPlanEditorProps,
  | 'lastStatistics'
  | 'showStatisticsBadge'
  | 'currentSeating'
  | 'emptySeating'
  | 'students'
  | 'setStatisticsHighlight'
  | 'setStatisticsHighlightMode'
  | 'clearStatisticsHighlight'
  | 'classroomScene'
  | 'settings'
  | 'onCloseStatistics'
  | 'onOpenStatistics'
> &
  Required<Pick<SeatingPlanEditorProps, Defaulted>> & {
    layoutMode: ReturnType<typeof useLayoutMode>;
    isPhone: boolean;
    /** The badge a pointer is on, whose students light up. */
    badgeFocus: ReturnType<typeof useSeatBadgeView>['badgeFocus'];
  };

/**
 * What the plan layer shows of how well the plan meets the criteria: the
 * score and the values per criterion, the seats a criterion marks while it is
 * pointed at or pinned, the seats a badge points at, and the ring a drop
 * leaves on the two seats for a moment. The status bar's switch turns the
 * values on and off.
 */
export function usePlanHighlights({
  badgeFocus,
  classroomScene,
  clearStatisticsHighlight,
  currentSeating,
  emptySeating,
  isPhone,
  layoutMode,
  lastStatistics: mixStatistics,
  onCloseStatistics,
  onOpenStatistics,
  planUsage,
  planUsageManual,
  planUsageSince,
  seatingHistory,
  seatingStale,
  setStatisticsHighlight,
  setStatisticsHighlightMode,
  settings,
  showStatisticsBadge,
  statisticsHighlight,
  students,
}: PlanHighlightsInput) {
  const { t } = useTranslation('generator');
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
    if (!showStatisticsBadge) {
      clearStatisticsHighlight?.();
    }
  }, [showStatisticsBadge, clearStatisticsHighlight]);

  return {
    lastStatistics,
    hasStatistics,
    statisticsScore,
    effectiveSeating,
    showsFulfillmentBand,
    dropAnnouncement,
    handleSeatDropped,
    canvasSeatHighlights,
    highlightNotice,
    fulfillmentButtonRef,
    handleHighlightClear,
    activeHighlightKey,
    activeHighlightMode,
    handleCriterionHover,
    handleCriterionHoverEnd,
    handleCriterionToggle,
    fulfillmentProps,
    handleFulfillmentToggle,
  };
}
