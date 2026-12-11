// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { formatDate, formatTime } from './dateTimeFormat';
import { uniqueName } from './nameFormatting';

/**
 * Generates a localized timestamp-based name for seating plans: the date and
 * the time to the minute, as `Plan 11.12.2026, 14:05`. A second plan of the
 * same minute is told apart as a copy is, `… (2)`; the seconds that once did
 * it only lengthened every name (review of 2026-12-11, I22).
 *
 * The name is a display string that gets stored verbatim, so it stays in the
 * language it was created in — renaming a plan is the user's call, not ours.
 *
 * @param date Optional date instance to base the timestamp on.
 * @param taken The names the plan may not take (`namesTakenBySave`).
 * @returns Formatted plan name including the localized timestamp.
 */
export function createTimestampPlanName(
  date: Date = new Date(),
  taken: Iterable<string> = [],
): string {
  return uniqueName(`Plan ${formatDate(date)}, ${formatTime(date)}`, taken);
}
