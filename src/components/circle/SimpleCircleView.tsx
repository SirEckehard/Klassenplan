// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React, { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { CircleLayout } from '@/types/Circle';
import type { PhotoDisplayMode, Student } from '@/types';
import {
  boxAroundSlots,
  circleArcPath,
  circleSlots,
  CLASSROOM_BOUNDS,
  ringRadiusClearOfPhotos,
} from '@/utils/math/circleGeometry';
import { turnPoint, type PlanTurn } from '@/utils/canvas/turn';
import { summarizeCircle } from '@/utils/algorithm/circleSummary';
import {
  getDisplayNameForMode,
  getTooltipName,
  isSilencedCharacterKey,
  LOCAL_STORAGE_KEYS,
  logDebug,
  type NameDisplayMode,
} from '@/utils';
import {
  getStudentAppearance,
  type StudentBadge,
} from '@/utils/ui/studentAppearance';
import {
  fitSeatBadges,
  getBadgeHighlightStudentIds,
  getSeatBadges,
  LEGIBLE_BADGE_ICON_SIZE,
  BADGE_MORE_KEY,
  type BadgeFocus,
  type SeatBadgeView,
} from '@/utils/ui/seatBadges';
import {
  fitNameInCircle,
  planNameFontSize,
  tokenNameMaxFontSize,
} from '@/utils/ui/seatLabelLayout';
import BadgeTooltipLayer from '@/components/scene/BadgeTooltip';
import { useCircleDragDrop } from '@/hooks/circle/useCircleDragDrop';
import { useSeatFlight } from '@/hooks/scene/useSeatFlight';
import { useCircleKeyboardMove } from '@/hooks/circle/useCircleKeyboardMove';
import { useHasHoverPointer } from '@/hooks/ui/useHasHoverPointer';
import { useTouchScrollLock } from '@/hooks/ui/useTouchScrollLock';
import { useTapGesture } from '@/hooks/ui/useDragGesture';
import { useDwellKey } from '@/hooks/ui/useDragDropState';
import DragGhost from '@/components/scene/DragGhost';
import CircleSpotlight from '@/components/circle/CircleSpotlight';
import CircleToken, {
  LOCK_CLEARANCE_Y,
  type CircleTokenRing,
} from '@/components/circle/CircleToken';
import { useLayoutMode } from '@/hooks/ui/useLayoutMode';
import { useIsCoarsePointer } from '@/hooks/ui/useCoarsePointer';
import { useStudentPhotoUrls } from '@/hooks/student/useStudentPhoto';
import { useNameLabels } from '@/hooks/student/useNameLabels';

// Connection display modes
export type ConnectionDisplayMode = 'off' | 'subtle';

type SimpleCircleViewProps = {
  layout: CircleLayout;
  isDark?: boolean;
  showSpecialNeeds?: boolean;
  /** When false, the gender tint is dropped for a paper seat (the beamer's colour switch). */
  showGenderColors?: boolean;
  /** Drop the canvas background so the circle blends into the page (present mode). */
  transparentBackground?: boolean;
  editable?: boolean;
  onStudentMove?: (studentId: string, targetPosition: number) => void;
  onSyncCircle?: () => void;
  connectionMode?: ConnectionDisplayMode;
  onConnectionModeChange?: (mode: ConnectionDisplayMode) => void;
  /** How student photos show on the circle tokens: all / hover / off. */
  photoMode?: PhotoDisplayMode;
  /** Uniform name rule for the tokens (see {@link NameDisplayMode}). */
  nameDisplay?: NameDisplayMode;
  /** Which badges the tokens show and how (see `SeatBadgeView`). */
  badgeView?: SeatBadgeView;
  /** The badge being pointed at — here or in the legend — whose seats light up. */
  badgeFocus?: BadgeFocus | null;
  /** Reports the badge under the pointer, so the host can keep one focus. */
  onBadgeFocusChange?: (focus: BadgeFocus | null) => void;
  /** Whether pointing at a badge explains it in a tooltip. */
  showBadgeTooltip?: boolean;
  /** Locks a student to their place, or lets them go (editable circle only). */
  onToggleLock?: (studentId: string) => void;
  /**
   * Frames the drawing on the ring rather than on the 900×600 room and fills
   * the box it is given, as the projection's table plan is framed on its
   * furniture. Without it the circle keeps the room's shape the editor and
   * the exports share.
   */
  fit?: boolean;
  /**
   * A quarter turn for a screen held upright (`usePortraitCircleTurn`): the
   * ring is drawn standing in a 600×900 room instead of lying in the 900×600
   * one. Only the drawing turns — the places keep their order, and the
   * tokens, names and photos stand upright as they always do.
   */
  turn?: PlanTurn | null;
  /** The student "Wer kommt dran?" drew: lit, ringed, the rest dimmed unless `spotlightDims` is false. */
  spotlightStudentId?: string | null;
  /** Whether the spotlight darkens the rest of the circle (the projection does). */
  spotlightDims?: boolean;
  /**
   * The projection's contrast mode, as the table plan draws it: black on
   * white whatever the theme, thicker contours and bold names.
   */
  contrast?: boolean;
};

/** Room around the framed ring, beyond the tokens and their photos. */
const FIT_MARGIN = 12;

/**
 * Simplified circle view with real drag-and-drop like table seating
 */
function SimpleCircleView({
  layout,
  isDark = false,
  showSpecialNeeds = true,
  showGenderColors = true,
  transparentBackground = false,
  editable = false,
  onStudentMove,
  connectionMode: externalConnectionMode,
  onConnectionModeChange,
  photoMode: externalPhotoMode,
  nameDisplay,
  badgeView,
  badgeFocus = null,
  onBadgeFocusChange,
  showBadgeTooltip = true,
  onToggleLock,
  fit = false,
  turn = null,
  spotlightStudentId = null,
  spotlightDims = true,
  contrast = false,
}: SimpleCircleViewProps) {
  const { t } = useTranslation('generator');
  const nameWeight = contrast ? 700 : 400;
  // A wall needs the thicker edge, and a mark keeps clear of it.
  const tokenEdgeWidth = contrast ? 1.5 : 1;
  const layoutMode = useLayoutMode();
  const isCoarsePointer = useIsCoarsePointer();
  // Connection display mode - with localStorage persistence
  const [localConnectionMode, setLocalConnectionMode] =
    useState<ConnectionDisplayMode>(() => {
      if (externalConnectionMode) return externalConnectionMode;
      try {
        const stored = localStorage.getItem(
          LOCAL_STORAGE_KEYS.circleConnectionMode,
        );
        return (stored as ConnectionDisplayMode) || 'subtle';
      } catch (error) {
        logDebug('Failed to read circle connection mode from localStorage', {
          error,
        });
        return 'subtle';
      }
    });

  // Use external mode if provided, otherwise local
  const connectionMode = externalConnectionMode || localConnectionMode;

  const handleConnectionModeToggle = useCallback(() => {
    const nextMode: ConnectionDisplayMode =
      connectionMode === 'off' ? 'subtle' : 'off';

    if (onConnectionModeChange) {
      onConnectionModeChange(nextMode);
    } else {
      setLocalConnectionMode(nextMode);
      try {
        localStorage.setItem(LOCAL_STORAGE_KEYS.circleConnectionMode, nextMode);
      } catch (error) {
        logDebug('Failed to persist circle connection mode to localStorage', {
          error,
        });
      }
    }
  }, [connectionMode, onConnectionModeChange]);

  // Photo display mode: the host passes the setting the table plan shares
  // (`CanvasPreferencesContext`); on its own the circle shows every photo.
  const photoMode: PhotoDisplayMode = externalPhotoMode ?? 'all';
  // Hover mode tracks the pointer-hovered token so only its photo is revealed.
  const [hoveredPhotoPosition, setHoveredPhotoPosition] = useState<
    number | null
  >(null);

  const seatRadius = 30;
  const seatDiameter = seatRadius * 2;
  // A fit constant, not a touch target: the badge rows have to stay inside the
  // seat wherever the whole circle is scaled down. It follows the layout tier,
  // not the pointer, so a mouse and a finger see the same drawing.
  const badgeBaseIconSize = layoutMode === 'desktop' ? 10 : 9;
  const badgeMinNameSpacing = 4;
  const badgeMinBottomSpacing = 4;
  // Allow 4px more vertical space for the badge so 3 rows fit in the circle.
  const badgeMaxHeightValue = seatRadius - 4;
  const badgeMaxHeight =
    badgeMaxHeightValue > 0 ? badgeMaxHeightValue : undefined;
  const computeBadgeOffset = (radius: number, height: number) => {
    const rawOffset = radius - height - 6;
    const maxAllowedOffset = Math.max(
      badgeMinNameSpacing,
      radius - height - badgeMinBottomSpacing,
    );
    const desiredOffset = Math.max(rawOffset, badgeMinNameSpacing);
    return Math.min(desiredOffset, maxAllowedOffset);
  };

  // Memoize allStudents to avoid N map+filter operations per render
  const allStudents = React.useMemo(
    () =>
      layout.students
        .map((sp) => sp.student)
        .filter((s): s is Student => s !== null),
    [layout.students],
  );

  const photoUrls = useStudentPhotoUrls(allStudents);
  const nameLabels = useNameLabels(allStudents, nameDisplay);

  // The arcs join table neighbours who are still side by side. Read off the
  // current order: the neighbour lists stored on each position describe the
  // order the circle was built in, and a drag leaves them behind.
  const keptTablePairs = React.useMemo(
    () => summarizeCircle(layout).tableNeighbors.kept,
    [layout],
  );
  const slotIndexById = React.useMemo(() => {
    const byId = new Map<string, number>();
    layout.students.forEach((position, index) => {
      if (position?.student) byId.set(position.student.id, index);
    });
    return byId;
  }, [layout.students]);

  // When any student has a photo, shrink the ring so the avatars docked just
  // outside each token still fit inside the room (`ringRadiusClearOfPhotos`).
  // With no photos the layout is left untouched.
  const renderRadius = React.useMemo(() => {
    const anyPhoto = allStudents.some((s) => s.hasPhoto);
    // A framed circle takes its box from the ring, photos included, so the
    // ring keeps its size.
    if (!anyPhoto || fit) return layout.radius;
    return ringRadiusClearOfPhotos(layout.radius, layout.center, seatRadius);
  }, [allStudents, fit, layout.radius, layout.center]);

  // The room the ring is drawn in: the stored 900×600, or standing on its
  // short side when the circle is turned for a screen held upright.
  const roomWidth =
    turn === null ? CLASSROOM_BOUNDS.width : CLASSROOM_BOUNDS.height;
  const roomHeight =
    turn === null ? CLASSROOM_BOUNDS.height : CLASSROOM_BOUNDS.width;
  const drawnCenter = React.useMemo(
    () =>
      turn === null
        ? layout.center
        : turnPoint(
            turn,
            layout.center,
            CLASSROOM_BOUNDS.width,
            CLASSROOM_BOUNDS.height,
          ),
    [layout.center, turn],
  );

  // Where every place is drawn. The drag finds its target among these, so it
  // agrees with the drawing — also when photos make the circle smaller.
  const studentSlots = React.useMemo(
    () =>
      circleSlots(layout.students.length, layout.center, renderRadius, turn),
    [layout.students.length, layout.center, renderRadius, turn],
  );

  // The framed drawing's box: the ring's tokens, the photos docked outside
  // them where any show, and a margin. The projection fills the wall with it
  // instead of with the empty room around the ring.
  const viewBox = React.useMemo(() => {
    if (!fit || studentSlots.length === 0) {
      return { x: 0, y: 0, width: roomWidth, height: roomHeight };
    }
    const showsPhotos =
      photoMode !== 'off' && allStudents.some((student) => student.hasPhoto);
    const reach =
      (showsPhotos ? seatRadius + 2 * 18 + 6 : seatRadius) + FIT_MARGIN;
    return boxAroundSlots(studentSlots, reach);
  }, [allStudents, fit, photoMode, roomHeight, roomWidth, studentSlots]);
  const spotlightSlot =
    spotlightStudentId === null
      ? null
      : (studentSlots[slotIndexById.get(spotlightStudentId) ?? -1] ?? null);

  // Held places: they neither give their student away nor take another. Only
  // the editable circle knows about them — the projection shows a circle.
  const lockedIds = React.useMemo(
    () => new Set(editable ? (layout.lockedStudentIds ?? []) : []),
    [editable, layout.lockedStudentIds],
  );
  const isPositionLocked = useCallback(
    (position: number) => {
      const id = layout.students[position]?.student?.id;
      return id !== undefined && lockedIds.has(id);
    },
    [layout.students, lockedIds],
  );

  // The places a student just moved between ring green for a moment.
  const [dropConfirm, setDropConfirm] = useState<{
    id: number;
    positions: number[];
  } | null>(null);
  React.useEffect(() => {
    if (!dropConfirm) return undefined;
    const timeout = window.setTimeout(() => setDropConfirm(null), 900);
    return () => window.clearTimeout(timeout);
  }, [dropConfirm]);
  // A drop the circle already showed lands without a flight: both students
  // stand where they are drawn. Set below, once the preview is known.
  const holdPreviewedRef = React.useRef<(from: number, to: number) => void>(
    () => {},
  );
  const handleMoved = useCallback((from: number, to: number) => {
    holdPreviewedRef.current(from, to);
    setDropConfirm({ id: Date.now(), positions: [from, to] });
  }, []);

  const keyboard = useCircleKeyboardMove({
    layout,
    editable,
    isPositionLocked,
    onStudentMove,
    onMoved: handleMoved,
  });
  const { announce } = keyboard;

  // Drag and drop functionality
  const { dragState, handlePointerDown, svgRef } = useCircleDragDrop({
    layout,
    editable,
    onStudentMove,
    slotPositions: studentSlots,
    viewBox,
    isPositionLocked,
    onMoved: (from, to) => handlePointerMovedRef.current(from, to),
  });

  // Whoever changed places glides there in a straight line across the
  // circle; the student a finger put down is already where it belongs.
  const flightLayerRef = React.useRef<SVGGElement | null>(null);
  const slotGeometry = React.useMemo(
    () => studentSlots.map((slot) => `${slot.x},${slot.y}`).join('|'),
    [studentSlots],
  );
  const { holdStill } = useSeatFlight({
    svgRef,
    layerRef: flightLayerRef,
    arrangement: layout.students,
    geometry: slotGeometry,
  });

  // A pointer drop is said in the keyboard's live region too.
  const handlePointerMoved = useCallback(
    (from: number, to: number) => {
      holdStill(String(to));
      handleMoved(from, to);
      announce(
        t('drag.announce.swapped', {
          name: getTooltipName(layout.students[from]?.student?.name ?? ''),
          other: getTooltipName(layout.students[to]?.student?.name ?? ''),
        }),
      );
    },
    [announce, handleMoved, holdStill, layout.students, t],
  );
  const handlePointerMovedRef = React.useRef(handlePointerMoved);
  React.useLayoutEffect(() => {
    handlePointerMovedRef.current = handlePointerMoved;
  }, [handlePointerMoved]);
  // A finger dragging a student must not scroll the page instead.
  useTouchScrollLock(svgRef, editable);

  // One origin and one target, whichever of pointer and keyboard moves.
  const originPosition = dragState.draggedPosition ?? keyboard.keyboardOrigin;
  const targetPosition = dragState.isDragging
    ? dragState.hoverPosition
    : keyboard.keyboardTarget;
  const targetBlocked =
    targetPosition !== null && isPositionLocked(targetPosition);
  // Once the drag rests on a free place, the circle shows the swap a drop
  // would make: the dragged student there, the one it displaces on the place
  // it came from. The ring follows the pointer at once; the students wait.
  const settledKey = useDwellKey(
    originPosition !== null &&
      targetPosition !== null &&
      targetPosition !== originPosition &&
      !targetBlocked
      ? `${originPosition}>${targetPosition}`
      : null,
  );
  const previewing = settledKey !== null;
  React.useLayoutEffect(() => {
    holdPreviewedRef.current = (from, to) => {
      if (settledKey === `${from}>${to}`) {
        holdStill(String(from));
        holdStill(String(to));
      }
    };
  }, [settledKey, holdStill]);

  const hasHoverPointer = useHasHoverPointer();
  const [hoveredToken, setHoveredToken] = useState<number | null>(null);
  const [focusedToken, setFocusedToken] = useState<number | null>(null);
  const [focusedLock, setFocusedLock] = useState<number | null>(null);
  const beginLockTap = useTapGesture();
  const [visibleFocusLock, setVisibleFocusLock] = useState<number | null>(null);

  const getCircleAppearance = (student: Student | null) => {
    const locked = student ? lockedIds.has(student.id) : false;
    return {
      ...getStudentAppearance(
        student,
        isDark,
        locked,
        contrast,
        showGenderColors,
      ),
      flags: getSeatBadges(
        student,
        allStudents,
        showSpecialNeeds,
        badgeView?.filter,
      ),
    };
  };
  const collapseBadges = Boolean(badgeView?.collapse);

  // The seats a hovered badge points at, ringed like a drop target.
  const highlightedIds = React.useMemo(
    () =>
      badgeFocus && badgeFocus.badgeKey !== BADGE_MORE_KEY
        ? getBadgeHighlightStudentIds(
            badgeFocus.badgeKey,
            badgeFocus.studentId,
            allStudents,
          )
        : null,
    [allStudents, badgeFocus],
  );

  // Handle drag start
  // Keyboard navigation for connection toggle
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Only handle if no input field is focused
      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement
      ) {
        return;
      }

      // 'C' key toggles connections, unless character keys are switched off
      // (WCAG 2.1.4); the toolbar's view settings do the same.
      if (isSilencedCharacterKey(event)) return;
      if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        handleConnectionModeToggle();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleConnectionModeToggle]);

  // Map students to their current positions
  const studentPositionMap = new Map<number, (typeof layout.students)[0]>();
  layout.students.forEach((studentPos, index) => {
    studentPositionMap.set(index, studentPos);
  });

  // The student in hand, by pointer or keyboard.
  const draggedStudent =
    originPosition !== null
      ? (layout.students[originPosition]?.student ?? null)
      : null;
  // Who a place is drawn with: its own student, or the one the previewed
  // swap would bring there.
  const shownStudentAt = (position: number, student: Student | null) => {
    if (!previewing || targetPosition === null) return student;
    if (position === originPosition) {
      return layout.students[targetPosition]?.student ?? null;
    }
    if (position === targetPosition) return draggedStudent;
    return student;
  };
  const circleName = (student: Student) =>
    getDisplayNameForMode(student.name, 'circle', nameDisplay, nameLabels);

  const fitTokenBadges = (flags: StudentBadge[]) =>
    fitSeatBadges(
      flags,
      {
        availableWidth: seatDiameter - 14,
        baseIconSize: badgeBaseIconSize,
        minIconSize: collapseBadges ? LEGIBLE_BADGE_ICON_SIZE : 5,
        horizontalPadding: 4,
        verticalPadding: 1,
        rowGap: 2,
        maxRows: 3,
        maxHeight: badgeMaxHeight,
        minIconsForWrap: 5,
      },
      { collapse: collapseBadges, prioritize: badgeView?.prioritize },
    );
  // Where a token's name may stand: above its badges and, in the editor,
  // below the lock in its upper left.
  const hasLockToggle = editable && Boolean(onToggleLock);
  const nameBandFor = (badgeFit: ReturnType<typeof fitTokenBadges>) => ({
    radius: seatRadius,
    top: hasLockToggle ? LOCK_CLEARANCE_Y : -seatRadius + 3,
    bottom:
      badgeFit && badgeFit.layout.height > 0
        ? computeBadgeOffset(seatRadius, badgeFit.layout.height) - 2
        : seatRadius - 3,
  });
  const tokenNameMax = tokenNameMaxFontSize(seatRadius);
  // One name size for the whole circle; only a conspicuously long name
  // shrinks on its own place.
  const circleNameFontSize = planNameFontSize(
    layout.students.flatMap(({ student }) =>
      student
        ? [
            fitNameInCircle(
              circleName(student),
              nameBandFor(
                fitTokenBadges(
                  getSeatBadges(
                    student,
                    allStudents,
                    showSpecialNeeds,
                    badgeView?.filter,
                  ),
                ),
              ),
              {
                weight: nameWeight,
                maxFont: tokenNameMax,
                split: nameDisplay === 'full',
              },
            ).fontSize,
          ]
        : [],
    ),
  );

  // What every place of the ring reads, handed to each `CircleToken`.
  const tokenRing: CircleTokenRing = {
    studentPositionMap,
    originPosition,
    targetPosition,
    targetBlocked,
    previewing,
    shownStudentAt,
    getCircleAppearance,
    circleName,
    fitTokenBadges,
    nameBandFor,
    computeBadgeOffset,
    spotlightStudentId,
    nameWeight,
    tokenEdgeWidth,
    lockedIds,
    tokenNameMax,
    circleNameFontSize,
    nameDisplay,
    seatRadius,
    seatDiameter,
    highlightedIds,
    dropConfirm,
    editable,
    onToggleLock,
    hasHoverPointer,
    hoveredToken,
    setHoveredToken,
    focusedToken,
    setFocusedToken,
    focusedLock,
    setFocusedLock,
    visibleFocusLock,
    setVisibleFocusLock,
    hoveredPhotoPosition,
    setHoveredPhotoPosition,
    keyboard,
    isCoarsePointer,
    handlePointerDown,
    photoMode,
    isDark,
    contrast,
    photoUrls,
    drawnCenter,
    beginLockTap,
  };

  return (
    <div className={`relative w-full ${fit ? 'h-full' : ''}`}>
      {/* CSS Animations */}
      <style>{`
        @keyframes drag-feedback {
          0% { transform: scale(1); }
          50% { transform: scale(1.05); }
          100% { transform: scale(1); }
        }
      `}</style>

      {/* Text equivalent of the circle, in order. The editable circle's
          tokens are focusable as well; the projection's are not. */}
      <ol className="sr-only" aria-label={t('circleView.orderLabel')}>
        {layout.students.map((studentPosition) => (
          <li key={studentPosition.student.id}>
            {studentPosition.student.name}
          </li>
        ))}
      </ol>

      <svg
        ref={svgRef}
        width="100%"
        height={fit ? '100%' : undefined}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        preserveAspectRatio={fit ? 'xMidYMid meet' : undefined}
        className={fit ? 'block h-full w-full' : 'block h-auto w-full'}
        // Focusable tokens need a group: an image hides its children.
        role={editable ? 'group' : 'img'}
        aria-label={t('circleView.canvasLabel', {
          count: layout.students.length,
        })}
        style={{
          aspectRatio: fit ? undefined : `${roomWidth} / ${roomHeight}`,
          backgroundColor: transparentBackground
            ? 'transparent'
            : 'var(--canvas-bg)',
          touchAction: editable ? 'none' : 'auto',
        }}
      >
        {/* Table neighbours still side by side, drawn before the slots so
            they sit behind them */}
        {connectionMode === 'subtle' &&
          keptTablePairs.map(([firstId, secondId]) => {
            const firstSlot = studentSlots[slotIndexById.get(firstId) ?? -1];
            const secondSlot = studentSlots[slotIndexById.get(secondId) ?? -1];
            if (!firstSlot || !secondSlot) return null;

            const pathData = circleArcPath(
              firstSlot.x,
              firstSlot.y,
              secondSlot.x,
              secondSlot.y,
              drawnCenter.x,
              drawnCenter.y,
            );

            return (
              <path
                key={`${firstId}-${secondId}`}
                d={pathData}
                fill="none"
                stroke="var(--text-muted)"
                strokeWidth="2"
                opacity="0.4"
                strokeLinecap="round"
              />
            );
          })}

        {/* Position slots */}
        {studentSlots.map((slot) => (
          <CircleToken key={slot.position} slot={slot} ring={tokenRing} />
        ))}
        {/* Students on their way to another place (`useSeatFlight`). */}
        <g ref={flightLayerRef} aria-hidden="true" pointerEvents="none" />
        {spotlightSlot && (
          <CircleSpotlight
            cx={spotlightSlot.x}
            cy={spotlightSlot.y}
            tokenRadius={seatRadius}
            viewBox={viewBox}
            dim={spotlightDims}
          />
        )}
      </svg>
      <BadgeTooltipLayer
        svgRef={svgRef}
        allStudents={allStudents}
        enabled={!dragState.isDragging}
        showTooltip={showBadgeTooltip}
        onFocusChange={onBadgeFocusChange}
      />
      {/* The circle shows where the student would land; the chip says
          who is in hand. */}
      {dragState.isDragging && dragState.pointer && draggedStudent && (
        <DragGhost
          x={dragState.pointer.x}
          y={dragState.pointer.y}
          pointerType={dragState.pointerType ?? ''}
          name={circleName(draggedStudent)}
          appearance={getCircleAppearance(draggedStudent)}
          blocked={dragState.hoverBlocked}
        />
      )}
      {editable && (
        <span role="status" aria-live="polite" className="sr-only">
          {keyboard.announcement}
        </span>
      )}
    </div>
  );
}

// Memoize for better performance with complex SVG rendering
export default React.memo(SimpleCircleView);
