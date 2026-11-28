// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { expect, type Page } from '@playwright/test';

/**
 * Waits until every change of the open class is in storage, for a spec that
 * reloads the page next. The queue writes once the browser is idle, and a
 * reload before that loses the change — a full run once lost a plan saved a
 * moment before the reload (review of 2026-11-28, A13). The status bar says
 * where the data stands (`data-persist-status`, `saving` until stored).
 */
export async function waitForSaved(page: Page): Promise<void> {
  await expect(page.locator('[data-shell-status-bar]')).toHaveAttribute(
    'data-persist-status',
    'saved',
  );
}
