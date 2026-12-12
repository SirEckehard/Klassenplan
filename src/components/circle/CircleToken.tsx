// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import type React from 'react';
import { useTranslation } from 'react-i18next';
import { LockIcon, LockOpenIcon } from '@phosphor-icons/react';
import type { CircleLayout } from '@/types/Circle';
import type { PhotoDisplayMode, Student } from '@/types';
import { getTooltipName, type NameDisplayMode } from '@/utils';
import {
  describeBadge,
  type getStudentAppearance,
  type StudentBadge,
} from '@/utils/ui/studentAppearance';
import type {
  fitSeatBadges,
  getBadgeHighlightStudentIds,
} from '@/utils/ui/seatBadges';
import SeatBadgePill from '@/components/scene/SeatBadgePill';
import SeatNameText from '@/components/scene/SeatNameText';
import {
  fitNameInCircle,
  type NameWeight,
  type planNameFontSize,
} from '@/utils/ui/seatLabelLayout';
import { computeTokenPhotoLayout } from '@/utils/ui/studentTokenLayout';
import {
  SEAT_MARK_COLORS,
  SEAT_MARK_WIDTH,
  tokenMarkRadius,
  type SeatMarkKind,
} from '@/utils/ui/seatMark';
import type { useCircleDragDrop } from '@/hooks/circle/useCircleDragDrop';
import {
  SEAT_CENTRE_ATTR,
  SEAT_FLIGHT_ATTR,
  SEAT_STUDENT_ATTR,
} from '@/hooks/scene/useSeatFlight';
import type { useCircleKeyboardMove } from '@/hooks/circle/useCircleKeyboardMove';
import type { useTapGesture } from '@/hooks/ui/useDragGesture';
import { spotlightSeatFill } from '@/components/scene/PresentationSpotlight';
import type { useStudentPhotoUrls } from '@/hooks/student/useStudentPhoto';

/** A student's token on the ring. */
const TOKEN_RADIUS = 30;

/**
 * The lock in a token's upper left, as an offset from the token's centre: its
 * icon, drawn without a plate, stays inside a mark's ring.
 */
const LOCK_OFFSET = { x: -13, y: -15 };
/** The lock's icon. */
const LOCK_ICON_SIZE = 9;
/** The lock's keyboard focus ring, round its icon. */
const LOCK_FOCUS_RADIUS = 6.5;

/** Where a name may begin under the lock's icon, a unit clear of it. */
export const LOCK_CLEARANCE_Y = LOCK_OFFSET.y + LOCK_ICON_SIZE / 2 + 1;

/**
 * Where a student would land, where one cannot, where one just did, and whom
 * a badge points at: the mark a seat of the table plan wears
 * (`utils/ui/seatMark`), a tint over the token and a ring inside its edge.
 */
function TokenMark({
  cx,
  cy,
  kind,
  edgeWidth,
}: {
  cx: number;
  cy: number;
  kind: Extract<SeatMarkKind, 'target' | 'blocked' | 'focus' | 'confirm'>;
  edgeWidth: number;
}) {
  const colors = SEAT_MARK_COLORS[kind];
  return (
    <g
      data-token-ring={kind}
      className={kind === 'confirm' ? 'seat-drop-confirm' : undefined}
      pointerEvents="none"
    >
      <circle cx={cx} cy={cy} r={TOKEN_RADIUS} style={{ fill: colors.tint }} />
      <circle
        cx={cx}
        cy={cy}
        r={tokenMarkRadius(TOKEN_RADIUS, edgeWidth)}
        fill="none"
        strokeWidth={SEAT_MARK_WIDTH}
        style={{ stroke: colors.ring }}
      />
    </g>
  );
}

/** Keyboard focus only, like `:focus-visible`; true where that is unknown. */
const isFocusVisible = (element: Element) => {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
};

type PlaceSetter = React.Dispatch<React.SetStateAction<number | null>>;
type BadgeFit = ReturnType<typeof fitSeatBadges>;

/** What every place of the circle reads from the ring around it. */
export interface CircleTokenRing {
  studentPositionMap: Map<number, CircleLayout['students'][number]>;
  /** The place a student was lifted from, by pointer or keyboard. */
  originPosition: number | null;
  targetPosition: number | null;
  targetBlocked: boolean;
  /** The drag rests on a free place: the circle shows the swap. */
  previewing: boolean;
  shownStudentAt: (position: number, student: Student | null) => Student | null;
  getCircleAppearance: (
    student: Student | null,
  ) => ReturnType<typeof getStudentAppearance> & { flags: StudentBadge[] };
  circleName: (student: Student) => string;
  fitTokenBadges: (flags: StudentBadge[]) => BadgeFit;
  nameBandFor: (badgeFit: BadgeFit) => Parameters<typeof fitNameInCircle>[1];
  computeBadgeOffset: (radius: number, height: number) => number;
  spotlightStudentId: string | null;
  nameWeight: NameWeight;
  tokenEdgeWidth: number;
  lockedIds: ReadonlySet<string>;
  tokenNameMax: number;
  circleNameFontSize: ReturnType<typeof planNameFontSize>;
  nameDisplay: NameDisplayMode | undefined;
  seatRadius: number;
  seatDiameter: number;
  highlightedIds: ReturnType<typeof getBadgeHighlightStudentIds> | null;
  dropConfirm: { id: number; positions: number[] } | null;
  editable: boolean;
  onToggleLock: ((studentId: string) => void) | undefined;
  hasHoverPointer: boolean;
  hoveredToken: number | null;
  setHoveredToken: PlaceSetter;
  focusedToken: number | null;
  setFocusedToken: PlaceSetter;
  focusedLock: number | null;
  setFocusedLock: PlaceSetter;
  visibleFocusLock: number | null;
  setVisibleFocusLock: PlaceSetter;
  hoveredPhotoPosition: number | null;
  setHoveredPhotoPosition: PlaceSetter;
  keyboard: ReturnType<typeof useCircleKeyboardMove>;
  isCoarsePointer: boolean;
  handlePointerDown: ReturnType<typeof useCircleDragDrop>['handlePointerDown'];
  photoMode: PhotoDisplayMode;
  isDark: boolean;
  contrast: boolean;
  photoUrls: ReturnType<typeof useStudentPhotoUrls>;
  /** The ring's centre as drawn: the photos dock away from it. */
  drawnCenter: { x: number; y: number };
  beginLockTap: ReturnType<typeof useTapGesture>;
}

/**
 * One place of the circle: its student's token with name, badges, photo and
 * lock, or an empty seat's contour. The ring hands in what every place reads
 * (`CircleTokenRing`); the place reads its own part of it.
 */
export default function CircleToken({
  slot,
  ring,
}: {
  slot: { position: number; x: number; y: number };
  ring: CircleTokenRing;
}) {
  const { t } = useTranslation('generator');
  const {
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
  } = ring;
  const studentPosition = studentPositionMap.get(slot.position);
  const student = studentPosition?.student ?? null;
  const isOrigin = originPosition === slot.position;
  const isTarget = targetPosition === slot.position;
  // The drawing follows the previewed swap; the place's name for the
  // screen reader, its lock and its flight stay its own student's.
  const shownStudent = shownStudentAt(slot.position, student);
  const appearance = getCircleAppearance(shownStudent);
  const ariaFlags =
    shownStudent === student
      ? appearance.flags
      : getCircleAppearance(student).flags;
  const studentDisplayName = shownStudent ? circleName(shownStudent) : '';
  const studentTooltip = shownStudent ? getTooltipName(shownStudent.name) : '';
  // The place the student was lifted from fades until the drag rests.
  const seatOpacity = isOrigin && !previewing ? 0.3 : 1;
  // The drawn student's token lights up, as a lit seat of the plan.
  const spotlit =
    spotlightStudentId !== null && student?.id === spotlightStudentId;
  const tokenNameWeight = spotlit ? 700 : nameWeight;
  const locked = student ? lockedIds.has(student.id) : false;
  const badgeFit = fitTokenBadges(appearance.flags);
  const nameFit = fitNameInCircle(studentDisplayName, nameBandFor(badgeFit), {
    weight: tokenNameWeight,
    maxFont: Math.min(tokenNameMax, circleNameFontSize ?? Infinity),
    split: nameDisplay === 'full',
  });
  const badgeOffset =
    badgeFit && badgeFit.layout.height > 0
      ? computeBadgeOffset(seatRadius, badgeFit.layout.height)
      : 0;
  const isBadgeHighlighted = Boolean(
    student && highlightedIds?.has(student.id),
  );
  const confirmed = dropConfirm?.positions.includes(slot.position) ?? false;
  const canToggleLock = editable && Boolean(onToggleLock) && student;
  // The closed lock always shows; the open one on hover, on focus,
  // and always where nothing can hover.
  const lockVisible =
    locked ||
    !hasHoverPointer ||
    hoveredToken === slot.position ||
    focusedLock === slot.position;
  const tokenLabel = student
    ? [
        t('circleView.keyboard.tokenLabel', {
          name: getTooltipName(student.name),
          position: slot.position + 1,
        }),
        locked ? t('seat.ariaLocked') : null,
        ariaFlags.length > 0
          ? t('seat.ariaBadges', {
              list: ariaFlags
                .map((flag) => describeBadge(flag).heading)
                .join(', '),
            })
          : null,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <g
      {...{
        [SEAT_FLIGHT_ATTR]: String(slot.position),
        [SEAT_STUDENT_ATTR]: student?.id,
        [SEAT_CENTRE_ATTR]: `${slot.x} ${slot.y}`,
      }}
    >
      {/* Student or empty slot */}
      {student ? (
        <g
          onPointerEnter={() => setHoveredToken(slot.position)}
          onPointerLeave={() =>
            setHoveredToken((current) =>
              current === slot.position ? null : current,
            )
          }
          style={{
            opacity: seatOpacity,
            transition: 'opacity 160ms ease',
          }}
        >
          {/* Drag target: sized for the pointer, not the viewport —
              a tablet in landscape is 1180px wide, and every drag on
              it is a fingertip. In the editable circle it is also the
              keyboard's handle on the student. */}
          <circle
            ref={editable ? keyboard.registerToken(slot.position) : undefined}
            cx={slot.x}
            cy={slot.y}
            r={isCoarsePointer ? '48' : '35'}
            fill="transparent"
            tabIndex={editable ? 0 : undefined}
            role={editable ? 'button' : undefined}
            aria-label={editable ? tokenLabel : undefined}
            aria-pressed={editable ? isOrigin : undefined}
            onKeyDown={
              editable
                ? (event) => keyboard.handleKeyDown(event, slot.position)
                : undefined
            }
            onFocus={
              editable
                ? (event) => {
                    setFocusedToken(
                      isFocusVisible(event.currentTarget)
                        ? slot.position
                        : null,
                    );
                    keyboard.handleFocus(slot.position);
                  }
                : undefined
            }
            onBlur={
              editable
                ? () =>
                    setFocusedToken((current) =>
                      current === slot.position ? null : current,
                    )
                : undefined
            }
            onPointerDown={(e) =>
              handlePointerDown(e, slot.position, student.id)
            }
            onPointerEnter={
              photoMode === 'hover'
                ? () => setHoveredPhotoPosition(slot.position)
                : undefined
            }
            onPointerLeave={
              photoMode === 'hover'
                ? () =>
                    setHoveredPhotoPosition((current) =>
                      current === slot.position ? null : current,
                    )
                : undefined
            }
            style={{
              // The place a drag holds keeps the pointer captured,
              // so its cursor is the one shown across the circle.
              cursor:
                editable && isOrigin
                  ? 'grabbing'
                  : editable && !locked
                    ? 'grab'
                    : 'default',
              touchAction: 'none',
              outline: 'none',
            }}
          />

          {/* Student circle */}
          <circle
            cx={slot.x}
            cy={slot.y}
            r={TOKEN_RADIUS}
            fill={
              spotlit ? spotlightSeatFill(isDark && !contrast) : appearance.fill
            }
            stroke={appearance.stroke}
            strokeWidth={tokenEdgeWidth}
            pointerEvents="none"
            style={{
              transition: 'fill 0.2s ease, stroke 0.2s ease',
            }}
          />

          {/* Where the dragged student would land, and where one
              just did: a tint under the name and a ring inside the
              token, as on a seat of the table plan. */}
          {isTarget && (
            <TokenMark
              cx={slot.x}
              cy={slot.y}
              kind={targetBlocked ? 'blocked' : 'target'}
              edgeWidth={tokenEdgeWidth}
            />
          )}
          {/* A badge being pointed at marks this student: the same
              steady ring a seat of the table plan wears for it. */}
          {isBadgeHighlighted && !isTarget && (
            <TokenMark
              cx={slot.x}
              cy={slot.y}
              kind="focus"
              edgeWidth={tokenEdgeWidth}
            />
          )}
          {confirmed && !isTarget && (
            <TokenMark
              key={dropConfirm?.id}
              cx={slot.x}
              cy={slot.y}
              kind="confirm"
              edgeWidth={tokenEdgeWidth}
            />
          )}

          {/* Keyboard focus: a white halo and a blue ring round the
              token, visible on any tint. */}
          {focusedToken === slot.position && (
            <g pointerEvents="none">
              <circle
                cx={slot.x}
                cy={slot.y}
                r={33}
                fill="none"
                stroke="#ffffff"
                strokeWidth={4.5}
              />
              <circle
                cx={slot.x}
                cy={slot.y}
                r={33}
                fill="none"
                strokeWidth={2}
                style={{ stroke: 'var(--border-option-selected)' }}
              />
            </g>
          )}

          {/* Optional student photo: small circular avatar docked
              radially just outside the token, away from the circle
              centre, so it never overlaps the name. */}
          {(() => {
            const photoVisible =
              photoMode === 'all' ||
              (photoMode === 'hover' && hoveredPhotoPosition === slot.position);
            if (!photoVisible) return null;
            const photoUrl = shownStudent?.hasPhoto
              ? photoUrls.get(shownStudent.id)
              : undefined;
            if (!photoUrl) return null;
            const { avatar } = computeTokenPhotoLayout({
              shape: 'circle',
              centerX: slot.x,
              centerY: slot.y,
              width: seatDiameter,
              height: seatDiameter,
              hasPhoto: true,
              nameFontSize: nameFit.fontSize,
              outward: {
                dirX: slot.x - drawnCenter.x,
                dirY: slot.y - drawnCenter.y,
                tokenRadius: seatRadius,
              },
            });
            if (!avatar) return null;
            const clipId = `circle-photo-${slot.position}`;
            return (
              <g pointerEvents="none">
                <defs>
                  <clipPath id={clipId}>
                    <circle cx={avatar.cx} cy={avatar.cy} r={avatar.r} />
                  </clipPath>
                </defs>
                <image
                  href={photoUrl}
                  x={avatar.cx - avatar.r}
                  y={avatar.cy - avatar.r}
                  width={avatar.r * 2}
                  height={avatar.r * 2}
                  preserveAspectRatio="xMidYMid slice"
                  clipPath={`url(#${clipId})`}
                />
                <circle
                  cx={avatar.cx}
                  cy={avatar.cy}
                  r={avatar.r}
                  fill="none"
                  stroke={appearance.stroke}
                  strokeWidth={1}
                />
              </g>
            );
          })()}

          {/* Student name with improved readability */}
          <SeatNameText
            x={slot.x}
            y={slot.y}
            fit={nameFit}
            title={studentTooltip}
            fontWeight={tokenNameWeight}
            fill={appearance.text}
            style={{ userSelect: 'none', pointerEvents: 'none' }}
          />

          {/* Special needs and partner indicators */}
          {badgeFit && (
            <g style={{ pointerEvents: 'none' }}>
              <SeatBadgePill
                fit={badgeFit}
                studentId={(shownStudent ?? student).id}
                isDark={isDark}
                x={slot.x - badgeFit.layout.width / 2}
                y={slot.y + badgeOffset}
              />
            </g>
          )}

          {/* The lock: inside the token's upper left, as on a seat
              of the table plan, clear of the name and the photo. */}
          {canToggleLock && (
            <g
              role="button"
              tabIndex={0}
              aria-label={locked ? t('seat.unlockSeat') : t('seat.lockSeat')}
              aria-pressed={locked}
              className="seat-lock"
              onFocus={(event) => {
                setFocusedLock(slot.position);
                setVisibleFocusLock(
                  isFocusVisible(event.currentTarget) ? slot.position : null,
                );
              }}
              onBlur={() => {
                setFocusedLock((current) =>
                  current === slot.position ? null : current,
                );
                setVisibleFocusLock((current) =>
                  current === slot.position ? null : current,
                );
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
                // The lock switches on a tap alone; a press that
                // travels picks the student up, as one beside the
                // lock does.
                beginLockTap(event, () => onToggleLock?.(student.id));
                handlePointerDown(event, slot.position, student.id);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  onToggleLock?.(student.id);
                }
              }}
              style={{
                cursor: 'pointer',
                opacity: lockVisible ? 1 : 0,
                pointerEvents: lockVisible ? 'auto' : 'none',
                // A finger's tap must not turn into a scroll that
                // cancels it
                touchAction: 'none',
                transition: 'opacity 150ms ease',
              }}
            >
              <title>
                {locked ? t('seat.unlockSeat') : t('seat.lockSeat')}
              </title>
              <circle
                cx={slot.x + LOCK_OFFSET.x}
                cy={slot.y + LOCK_OFFSET.y}
                r={12}
                fill="transparent"
              />
              {/* Keyboard focus: the two-tone ring a focused token
                  wears, round the icon. */}
              {visibleFocusLock === slot.position && (
                <g pointerEvents="none">
                  <circle
                    cx={slot.x + LOCK_OFFSET.x}
                    cy={slot.y + LOCK_OFFSET.y}
                    r={LOCK_FOCUS_RADIUS}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={4.5}
                  />
                  <circle
                    cx={slot.x + LOCK_OFFSET.x}
                    cy={slot.y + LOCK_OFFSET.y}
                    r={LOCK_FOCUS_RADIUS}
                    fill="none"
                    strokeWidth={2}
                    style={{ stroke: 'var(--border-option-selected)' }}
                  />
                </g>
              )}
              {/* The icon alone, in a held place's blue when closed
                  (`.seat-lock` in index.css). */}
              <g
                transform={`translate(${slot.x + LOCK_OFFSET.x - LOCK_ICON_SIZE / 2} ${slot.y + LOCK_OFFSET.y - LOCK_ICON_SIZE / 2})`}
              >
                {locked ? (
                  <LockIcon size={LOCK_ICON_SIZE} color="currentColor" />
                ) : (
                  <LockOpenIcon size={LOCK_ICON_SIZE} color="currentColor" />
                )}
              </g>
            </g>
          )}
        </g>
      ) : (
        /* Empty slot: the contour of an empty seat in the plan */
        <g>
          <circle
            cx={slot.x}
            cy={slot.y}
            r="25"
            fill="none"
            stroke="var(--border-option-hover)"
            strokeWidth="2"
            strokeDasharray="3,3"
          />
        </g>
      )}
    </g>
  );
}
