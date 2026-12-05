// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react';
import { mutedIconButtonClass, onVisualViewport } from '@/utils';
import type { ListScrollHint } from '@/components/studentInput/hooks/useStudentListLayout';

type ListScrollFabProps = {
  /** Which way to jump, or `null` to render nothing. */
  hint: ListScrollHint;
  onScroll: () => void;
};

/** How long the button stays after the page last scrolled. */
const LIST_SCROLL_FAB_AWAKE_MS = 2000;

/**
 * Whether the page scrolled a moment ago: `true` when the button mounts — the
 * list just opened, so it shows once — and again on every scroll, `false`
 * once the page has stood still for `LIST_SCROLL_FAB_AWAKE_MS`. `wake` starts
 * the time anew, for a finger or the focus that just let go of the button.
 */
function useAwakeWhileScrolling(): [boolean, () => void] {
  const [awake, setAwake] = useState(true);
  const timerRef = useRef<number | null>(null);

  const sleepLater = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setAwake(false);
    }, LIST_SCROLL_FAB_AWAKE_MS);
  }, []);

  const wake = useCallback(() => {
    setAwake(true);
    sleepLater();
  }, [sleepLater]);

  useEffect(() => {
    sleepLater();
    window.addEventListener('scroll', wake, { passive: true });
    const removeViewportScroll = onVisualViewport('scroll', wake);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      window.removeEventListener('scroll', wake);
      removeViewportScroll();
    };
  }, [sleepLater, wake]);

  return [awake, wake];
}

/** Whether the focus came by keyboard, not by the tap that pressed it. */
function isFocusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return false;
  }
}

/**
 * Jumps between the two ends of the step-1 class list.
 *
 * Below `lg` the list has no inner scroll container — it flows in the page
 * scroll, so a class of 30 puts several thousand pixels between the list's
 * head (search, filter, "Markieren") and its last student. One button covers
 * both ways: it points down until the list's end shows above the status bar,
 * then back up to the head. The way on, "Weiter", stands in the status bar
 * and needs no jump. Two permanent arrows would cost twice the area on the
 * viewport that has the least of it, and the direction is unambiguous from
 * the scroll position anyway.
 *
 * It hangs above the status bar's right end (`StatusBarPortal`, slot
 * `float`) and moves with the bar. Measured from the window's bottom edge
 * instead, it slid into the bar on an iPhone, where Safari ends the window
 * below the bar's sticky edge.
 *
 * It shows while the page scrolls and fades out two seconds after it stood
 * still, at both ends as in between: there it covers a row's unfold arrow,
 * and a teacher who stops scrolling is about to tap one. Who wants to jump is
 * scrolling anyway. Once out it is inert, so the arrow beneath answers the
 * tap; a finger on it or the keyboard's focus keeps it in.
 */
export default function ListScrollFab({ hint, onScroll }: ListScrollFabProps) {
  const { t } = useTranslation('students');
  const [awake, wake] = useAwakeWhileScrolling();
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);

  const release = useCallback(() => {
    setPressed(false);
    wake();
  }, [wake]);

  const handleFocus = useCallback((event: FocusEvent<HTMLButtonElement>) => {
    setFocused(isFocusVisible(event.currentTarget));
  }, []);

  const handleBlur = useCallback(() => {
    setFocused(false);
    wake();
  }, [wake]);

  if (!hint) {
    return null;
  }

  const shown = awake || pressed || focused;
  const label =
    hint === 'up'
      ? t('studentInput.scrollToListTop')
      : t('studentInput.scrollToActions');
  const ArrowIcon = hint === 'up' ? ArrowUpIcon : ArrowDownIcon;

  return (
    // The fade is the wrapper's: the button's own transition belongs to its
    // colours. The slot sets its children's pointer events, so the faded
    // wrapper gives them up with the postfix modifier.
    <span
      inert={!shown}
      data-shown={shown ? 'true' : 'false'}
      className={`flex transition-opacity lg:hidden ${
        shown
          ? 'opacity-100 duration-150 ease-out'
          : 'pointer-events-none! opacity-0 duration-100 ease-in'
      }`}
    >
      <button
        type="button"
        onClick={onScroll}
        onPointerDown={() => setPressed(true)}
        onPointerUp={release}
        onPointerCancel={release}
        onFocus={handleFocus}
        onBlur={handleBlur}
        // At the right end, where a thumb finds it: the unfold arrow it
        // covers comes free when it fades.
        className={`${mutedIconButtonClass} h-12 w-12 shadow-lg`}
        aria-label={label}
        title={label}
      >
        <ArrowIcon size={20} aria-hidden />
      </button>
    </span>
  );
}
