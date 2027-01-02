// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import React from 'react';

interface ScrollEdges {
  /** Taller inside than out. */
  scrolls: boolean;
  /** Something lies out of sight above, below. */
  above: boolean;
  below: boolean;
  /**
   * It scrolls and holds nothing that takes the focus, so the keyboard
   * reaches the rest only when the container itself does (`tabIndex`).
   */
  needsFocus: boolean;
}

const AT_REST: ScrollEdges = {
  scrolls: false,
  above: false,
  below: false,
  needsFocus: false,
};

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/** Watches a scroll container for what its height leaves out of sight. */
export function useScrollEdges(
  ref: React.RefObject<HTMLElement | null>,
): ScrollEdges {
  const [edges, setEdges] = React.useState(AT_REST);

  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const { scrollHeight, clientHeight, scrollTop } = element;
      const scrolls = scrollHeight > clientHeight + 1;
      const next: ScrollEdges = {
        scrolls,
        above: scrolls && scrollTop > 1,
        below: scrolls && scrollTop + clientHeight < scrollHeight - 1,
        needsFocus: scrolls && element.querySelector(FOCUSABLE) === null,
      };
      setEdges((previous) =>
        (Object.keys(next) as (keyof ScrollEdges)[]).every(
          (key) => previous[key] === next[key],
        )
          ? previous
          : next,
      );
    };
    measure();
    // The box changes with the window, the content with its entries; entries
    // come and go, and turn usable once there is a class.
    const resized = new ResizeObserver(measure);
    resized.observe(element);
    for (const child of Array.from(element.children)) resized.observe(child);
    const changed = new MutationObserver(measure);
    changed.observe(element, {
      childList: true,
      subtree: true,
      attributeFilter: ['disabled'],
    });
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      resized.disconnect();
      changed.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [ref]);

  return edges;
}
