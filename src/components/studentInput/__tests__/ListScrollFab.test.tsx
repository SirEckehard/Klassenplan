// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import '@testing-library/jest-dom/vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import '@/i18n'; // Initialize i18n for tests
import ListScrollFab from '@/components/studentInput/ListScrollFab';
import { getButton } from '@/__tests__/utils';

describe('ListScrollFab', () => {
  it('renders nothing while both ends of the list are within reach', () => {
    const { container } = render(
      <ListScrollFab hint={null} onScroll={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('offers the way down to the action row', () => {
    render(<ListScrollFab hint="down" onScroll={vi.fn()} />);

    expect(getButton(/Zum Ende der Liste|Jump to end of list/i)).toBeVisible();
  });

  it('offers the way back to the top of the list', () => {
    render(<ListScrollFab hint="up" onScroll={vi.fn()} />);

    expect(getButton(/Zum Listenanfang|Jump to top of list/i)).toBeVisible();
    expect(
      screen.queryByRole('button', {
        name: /Zum Ende der Liste|Jump to end of list/i,
      }),
    ).not.toBeInTheDocument();
  });

  it('scrolls on click', () => {
    const onScroll = vi.fn();
    render(<ListScrollFab hint="down" onScroll={onScroll} />);

    fireEvent.click(getButton(/Zum Ende der Liste|Jump to end of list/i));

    expect(onScroll).toHaveBeenCalledTimes(1);
  });

  describe('fading while the page stands still', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const getJump = () => getButton(/Zum Ende der Liste|Jump to end of list/i);
    const isShown = () =>
      getJump().parentElement?.getAttribute('data-shown') === 'true';

    it('shows when the list opens and fades two seconds later, out of reach', () => {
      vi.useFakeTimers();
      render(<ListScrollFab hint="down" onScroll={vi.fn()} />);

      expect(isShown()).toBe(true);
      act(() => vi.advanceTimersByTime(1999));
      expect(isShown()).toBe(true);
      act(() => vi.advanceTimersByTime(1));

      expect(isShown()).toBe(false);
      expect(getJump().parentElement).toHaveAttribute('inert');
    });

    it('comes back while the page scrolls and fades again after it', () => {
      vi.useFakeTimers();
      render(<ListScrollFab hint="down" onScroll={vi.fn()} />);
      act(() => vi.advanceTimersByTime(2000));

      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
      expect(isShown()).toBe(true);
      expect(getJump().parentElement).not.toHaveAttribute('inert');

      act(() => vi.advanceTimersByTime(1500));
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
      act(() => vi.advanceTimersByTime(1500));
      expect(isShown()).toBe(true);
      act(() => vi.advanceTimersByTime(500));
      expect(isShown()).toBe(false);
    });

    it('stays while a finger is on it and for two seconds after', () => {
      vi.useFakeTimers();
      render(<ListScrollFab hint="down" onScroll={vi.fn()} />);

      fireEvent.pointerDown(getJump());
      act(() => vi.advanceTimersByTime(5000));
      expect(isShown()).toBe(true);

      fireEvent.pointerUp(getJump());
      act(() => vi.advanceTimersByTime(1999));
      expect(isShown()).toBe(true);
      act(() => vi.advanceTimersByTime(1));
      expect(isShown()).toBe(false);
    });
  });
});
