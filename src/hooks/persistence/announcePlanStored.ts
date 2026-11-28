// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { announcePlanSaved, logError } from '@/utils';
import { PLAN_PERSIST_KEYS, whenStored } from './persistStatus';

/**
 * Says a plan was saved once it is in storage, not when the stage took it:
 * the status bar's line and a screen reader confirm what a reload keeps
 * (I21 of the review of 2026-11-28). An explicit save is written at once
 * (`flushSoon`), so the wait is a few milliseconds; while writes fail it
 * lasts, and the status bar says "Nicht gespeichert" instead.
 *
 * @param name The name the plan was saved under
 */
export function announcePlanStored(name: string): void {
  whenStored(PLAN_PERSIST_KEYS)
    .then(() => announcePlanSaved(name))
    .catch((error: unknown) => {
      logError(
        'Failed to confirm a saved plan',
        { error },
        'announcePlanStored',
      );
    });
}
