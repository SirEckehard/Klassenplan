// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Whether the classes could not be read, so no class is open on screen
 * although there are classes in storage.
 *
 * A failed read once put an empty class in place of the stored one, and the
 * next change was written over it. Now nothing is open until a read succeeds:
 * the workspace shows that in place of a layer, with a way to try again. A
 * plain module, like `persistStatus`: the load lives deep inside the seating
 * plan providers, the workspace beside them.
 */
import { useSyncExternalStore } from 'react';

let failed = false;
let retryHandler: (() => Promise<void>) | null = null;
const listeners = new Set<() => void>();

const isClassLoadFailed = () => failed;

/** Set by every load: whether it left no class open because a read failed. */
export function setClassLoadFailed(next: boolean): void {
  if (next === failed) return;
  failed = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useClassLoadFailed(): boolean {
  return useSyncExternalStore(subscribe, isClassLoadFailed, isClassLoadFailed);
}

/** How the workspace loads the classes again; returns the way to undo it. */
export function registerClassLoadRetry(
  handler: () => Promise<void>,
): () => void {
  retryHandler = handler;
  return () => {
    if (retryHandler === handler) retryHandler = null;
  };
}

/** Loads the classes again; resolves once it is known whether it worked. */
export async function retryClassLoad(): Promise<void> {
  await retryHandler?.();
}
