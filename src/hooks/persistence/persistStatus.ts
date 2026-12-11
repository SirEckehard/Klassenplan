// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Whether the class data on screen has reached storage.
 *
 * The persist queue writes in the background, so a write that fails has no
 * button of its own to report to. It sets this status instead; the status bar
 * reads it and shows "Nicht gespeichert" with a way to try again, and leaving
 * the page asks first while it holds. A module of its own rather than a
 * context: the queue lives deep inside the seating plan providers, the status
 * bar beside them.
 */
import { useSyncExternalStore } from 'react';
import {
  hasNewerStoredData,
  subscribeNewerStoredData,
} from '@/repositories/newerStoredData';

/**
 * `newer`: what is stored comes from a newer version, so nothing is written
 * until a reload (`newerStoredData`). It wins over the other two, which a
 * write can change; this one only a reload does.
 */
export type PersistStatus = 'saved' | 'failed' | 'newer';

let status: PersistStatus = 'saved';
/**
 * The fields of the open class (`PersistKey`) the queue holds or is writing:
 * each from its change until it is in storage. The status above says how the
 * last write went; this says what has not landed yet.
 */
let pendingKeys: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let retryHandler: (() => void) | null = null;

const notify = () => {
  for (const listener of [...listeners]) listener();
};

export function getPersistStatus(): PersistStatus {
  return hasNewerStoredData() ? 'newer' : status;
}

export function setPersistStatus(next: PersistStatus): void {
  if (next === status) return;
  status = next;
  notify();
}

/** The fields that make a saved plan: the plans and which one is open. */
export const PLAN_PERSIST_KEYS = ['seatingHistory', 'activePlanId'] as const;

/** Whether a change of the open class has not reached storage yet. */
export function isPersistPending(): boolean {
  return pendingKeys.size > 0;
}

/** Whether a change of one of these fields has not reached storage yet. */
export function isPersistPendingFor(keys: readonly string[]): boolean {
  return keys.some((key) => pendingKeys.has(key));
}

/** Set by the persist queue whenever it gains, writes or loses jobs. */
export function setPersistPending(keys: Iterable<string>): void {
  const next = new Set(keys);
  if (
    next.size === pendingKeys.size &&
    [...next].every((key) => pendingKeys.has(key))
  ) {
    return;
  }
  pendingKeys = next;
  notify();
}

/** Told, for fields that stopped pending, whether they reached storage. */
type OutcomeListener = (keys: readonly string[], stored: boolean) => void;
const outcomeListeners = new Set<OutcomeListener>();

/**
 * Set by the persist queue for fields that stop pending without a retry:
 * written (`stored`), or let go unwritten — refused because a newer version
 * wrote what is stored, dropped because their class is no longer open, or
 * cleared with the queue. Called before the fields stop pending.
 */
export function notePersistOutcome(
  keys: readonly string[],
  stored: boolean,
): void {
  if (keys.length === 0) return;
  for (const listener of [...outcomeListeners]) listener(keys, stored);
}

/**
 * Resolves once a change of these fields has left the queue: after they were
 * pending and are no more. A change that is queued only by the effects after
 * the call counts too; when none arrives within `graceMs`, there was nothing
 * to wait for. While writes fail it waits — the status bar says so instead.
 *
 * @param keys The fields a change touched
 * @param graceMs How long a change may take to be queued
 * @returns Whether what is stored is what the change made: `false` when the
 *   queue let one of the fields go unwritten (`notePersistOutcome`)
 */
export function whenStored(
  keys: readonly string[],
  graceMs = 1000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let seen = isPersistPendingFor(keys);
    let lost = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onOutcome: OutcomeListener = (written, stored) => {
      if (!stored && written.some((key) => keys.includes(key))) lost = true;
    };
    const done = () => {
      if (timer !== null) clearTimeout(timer);
      listeners.delete(check);
      outcomeListeners.delete(onOutcome);
      resolve(!lost);
    };
    function check() {
      if (isPersistPendingFor(keys)) {
        seen = true;
        return;
      }
      if (seen) done();
    }
    listeners.add(check);
    outcomeListeners.add(onOutcome);
    timer = setTimeout(() => {
      timer = null;
      if (!seen) done();
    }, graceMs);
  });
}

function subscribePersistStatus(listener: () => void): () => void {
  listeners.add(listener);
  const stopNewer = subscribeNewerStoredData(listener);
  return () => {
    listeners.delete(listener);
    stopNewer();
  };
}

/** The status, re-rendering whoever reads it when it changes. */
export function usePersistStatus(): PersistStatus {
  return useSyncExternalStore(
    subscribePersistStatus,
    getPersistStatus,
    getPersistStatus,
  );
}

/** {@link isPersistPending}, re-rendering whoever reads it. */
export function usePersistPending(): boolean {
  return useSyncExternalStore(
    subscribePersistStatus,
    isPersistPending,
    isPersistPending,
  );
}

/**
 * {@link isPersistPendingFor}, re-rendering whoever reads it.
 *
 * @param keys The fields, a constant such as {@link PLAN_PERSIST_KEYS}
 */
export function usePersistPendingFor(keys: readonly string[]): boolean {
  const read = () => isPersistPendingFor(keys);
  return useSyncExternalStore(subscribePersistStatus, read, read);
}

/**
 * The queue hands in how to write what it holds right away; the status bar's
 * button calls it. Returns the way to take it back again.
 */
export function registerPersistRetry(handler: () => void): () => void {
  retryHandler = handler;
  return () => {
    if (retryHandler === handler) retryHandler = null;
  };
}

/** Write what failed now instead of at the next scheduled attempt. */
export function retryPersistNow(): void {
  retryHandler?.();
}
