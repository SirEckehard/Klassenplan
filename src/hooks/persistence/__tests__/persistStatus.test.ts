// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPersistPending,
  isPersistPendingFor,
  notePersistOutcome,
  PLAN_PERSIST_KEYS,
  setPersistPending,
  whenStored,
} from '../persistStatus';

/**
 * What has not reached storage yet, by field: the plan's head says "Wird
 * gespeichert …" only while the plan itself is on its way, and the status
 * bar confirms a save once it is stored (review of 2026-11-28, I21).
 */
describe('pending fields', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setPersistPending([]);
    vi.useRealTimers();
  });

  it('tells the plan apart from the other fields', () => {
    setPersistPending(['mixSettings']);
    expect(isPersistPending()).toBe(true);
    expect(isPersistPendingFor(PLAN_PERSIST_KEYS)).toBe(false);

    setPersistPending(['mixSettings', 'seatingHistory']);
    expect(isPersistPendingFor(PLAN_PERSIST_KEYS)).toBe(true);
  });

  it('resolves once a change queued after the call is stored', async () => {
    let stored = false;
    const wait = whenStored(PLAN_PERSIST_KEYS).then(() => {
      stored = true;
    });

    // The save's effects queue its fields a moment later…
    setPersistPending(['seatingHistory', 'activePlanId']);
    await vi.advanceTimersByTimeAsync(5000);
    // …and while they are written, or fail and wait, nothing is confirmed.
    expect(stored).toBe(false);

    setPersistPending([]);
    await wait;
    expect(stored).toBe(true);
  });

  it('resolves false when a field was let go unwritten', async () => {
    const wait = whenStored(PLAN_PERSIST_KEYS);

    setPersistPending(['seatingHistory', 'students']);
    // Another field written says nothing; the plan refused does.
    notePersistOutcome(['students'], true);
    notePersistOutcome(['seatingHistory'], false);
    setPersistPending([]);

    await expect(wait).resolves.toBe(false);
  });

  it('resolves after its grace when nothing was queued', async () => {
    let stored = false;
    const wait = whenStored(PLAN_PERSIST_KEYS, 1000).then(() => {
      stored = true;
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(stored).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(stored).toBe(true);
  });

  it('ignores the other fields', async () => {
    let stored = false;
    const wait = whenStored(PLAN_PERSIST_KEYS).then(() => {
      stored = true;
    });

    setPersistPending(['students']);
    setPersistPending([]);
    await vi.advanceTimersByTimeAsync(0);
    // A student written meanwhile says nothing about the plan.
    expect(stored).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    await wait;
    expect(stored).toBe(true);
  });
});
