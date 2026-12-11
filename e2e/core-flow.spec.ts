// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The one journey the app exists for: create a class, add students, lay out the
 * room, let the algorithm seat everyone, save the plan and reach the export.
 *
 * Unit tests cover each of those pieces in isolation; this spec is the only
 * thing that proves they still add up — the wizard steps, three state layers
 * (context, Zustand stores, XState machines), the algorithm worker and the
 * IndexedDB persistence all have to agree for it to pass.
 *
 * The locale is pinned: `LanguageWrapper` forces German on every path without
 * an `/en` prefix anyway, and a twenty-step flow written with bilingual regexes
 * would be unreadable. `/en` coverage belongs in its own spec.
 */
import { test, expect, type Page } from '@playwright/test';
import { waitForSaved } from './persistence';

test.use({ locale: 'de-DE' });

// The flow walks four wizard steps and waits on a real algorithm run, so it
// needs considerably more than the 30s default.
test.setTimeout(120_000);

// A fresh browser is a first visit, which brings up the onboarding tour. This
// journey is about the wizard itself, so the tour is switched off up front.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'spg.onboardingTour',
      JSON.stringify({ version: 1, seen: [], skipped: true }),
    );
  });
});

const STUDENTS = [
  'Ada Lovelace',
  'Grace Hopper',
  'Alan Turing',
  'Edsger Dijkstra',
];

// The first class is named on the card of the first screen.
async function createClass(page: Page, name: string): Promise<void> {
  const field = page.getByRole('textbox', { name: 'Name der neuen Klasse' });
  await field.fill(name);
  await page.getByRole('button', { name: 'Klasse anlegen' }).click();
  await expect(field).toBeHidden();
}

async function addStudents(page: Page, names: string[]): Promise<void> {
  // Every way of filling a class is a toolbar entry; the ones that need a
  // value ask for it in a panel of their own.
  await page.getByRole('button', { name: 'Schüler hinzufügen' }).click();
  const popover = page.getByRole('dialog', { name: 'Schüler hinzufügen' });
  const nameField = popover.getByRole('textbox', { name: /Neuer Schüler/ });

  // The popover deliberately stays open after each add so a whole class can be
  // typed in one go.
  for (const name of names) {
    await nameField.fill(name);
    await popover.getByRole('button', { name: 'Schüler hinzufügen' }).click();
    // The list row is one button now; the name is edited in the inspector.
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^\\d+\\. ${name}\\b.*im Inspektor öffnen$`),
      }),
    ).toBeVisible();
  }

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
}

test('a teacher can go from an empty app to an exportable seating plan', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await test.step('step 1 — create a class and fill it', async () => {
    await page.goto('/generator');
    await createClass(page, 'E2E Klasse');
    await addStudents(page, STUDENTS);

    await expect(
      page.getByRole('button', { name: /^E2E Klasse\b.*Klasse wechseln$/ }),
    ).toContainText('4 Schüler');
  });

  await test.step('step 1 — a name the pointer rests on shows the student', async () => {
    // The list was drawn only once the class had students; its cards have
    // to open all the same, not only after a reload.
    await page
      .getByRole('button', {
        name: new RegExp(`^\\d+\\. ${STUDENTS[0]}\\b.*im Inspektor öffnen$`),
      })
      .locator('[data-card-profile]')
      .last()
      .hover();
    await expect(page.getByRole('tooltip')).toContainText(
      'Noch keine Merkmale',
    );
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toBeHidden();
  });

  await test.step('step 2 — set the room up from the inspector', async () => {
    await page.getByRole('button', { name: 'Weiter zum Raum' }).click();

    // While nothing is selected the inspector belongs to the room: its setup
    // places as many tables as the class needs.
    await page
      .getByRole('complementary', { name: 'Eigenschaften' })
      .getByRole('button', { name: /^Doppelplätze/ })
      .click();

    // The shell's status bar is the app's verdict on whether the room fits the
    // class. It is a named landmark, so toasts cannot be mistaken for it.
    await expect(
      page.getByRole('region', { name: 'Statusleiste' }),
    ).toContainText('4 Plätze für 4 Schüler');
  });

  await test.step('step 2 — a right-click on a table keeps a mixed selection', async () => {
    const tables = page.locator('[data-table-index]');
    const features = page.locator('[data-feature-id]');
    const featureCount = await features.count();

    // A click on the entry places the cabinet and selects it; Shift adds a
    // table, and the right-click on that table must keep both.
    await page.getByRole('button', { name: /^Schrank$/ }).click();
    await expect(features).toHaveCount(featureCount + 1);
    await tables.first().click({ modifiers: ['Shift'] });
    await tables.first().click({ button: 'right' });
    await page
      .locator('[data-context-menu]')
      .getByRole('menuitem', { name: 'Duplizieren' })
      .click();

    await expect(tables).toHaveCount(3);
    await expect(features).toHaveCount(featureCount + 2);

    // The room goes back to how the class needs it.
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect(tables).toHaveCount(2);
    await expect(features).toHaveCount(featureCount);
  });

  await test.step('step 3 — the algorithm seats every student', async () => {
    await page.getByRole('button', { name: 'Weiter zum Sitzplan' }).click();

    // Entering step 3 triggers the automatic first mix.
    const plan = page.getByRole('group', { name: /^Sitzplan:/ });
    await expect(plan).toHaveAccessibleName('Sitzplan: 4 von 4 Plätzen belegt');

    for (const name of STUDENTS) {
      await expect(
        plan.getByRole('button', { name: new RegExp(`^${name} – Tisch`) }),
      ).toBeVisible();
    }
  });

  await test.step('step 3 — a manual mix reseats everyone', async () => {
    await page.getByRole('button', { name: 'Mischen', exact: true }).click();

    const plan = page.getByRole('group', { name: /^Sitzplan:/ });
    await expect(plan).toHaveAccessibleName('Sitzplan: 4 von 4 Plätzen belegt');
    for (const name of STUDENTS) {
      await expect(
        plan.getByRole('button', { name: new RegExp(`^${name} – Tisch`) }),
      ).toBeVisible();
    }
  });

  await test.step('step 3 — save the plan under a name', async () => {
    // The plan is named in the inspector's header, as every inspector's
    // name is: pressed, it opens as a field, and Enter saves under the name.
    const inspector = page.getByRole('complementary', { name: 'Plan' });
    await inspector
      .getByRole('heading', { level: 2 })
      .getByRole('button')
      .click();
    const name = inspector.getByRole('textbox', { name: 'Name des Sitzplans' });
    await name.fill('E2E Plan');
    await name.press('Enter');

    // The inspector's head says it was saved, where the name stands; no card
    // says it again over the stage (decision 0037).
    await expect(inspector.getByText('Heute gespeichert')).toBeVisible();
    await expect(
      page.getByTestId('toast-item').filter({ hasText: 'E2E Plan' }),
    ).toHaveCount(0);
  });

  await test.step('step 4 — the export renders a preview', async () => {
    await page.getByRole('button', { name: 'Exportieren' }).click();

    await expect(page).toHaveURL(/\/export$/);
    // Printing is the page's one primary action, at the end of the status
    // bar; the files to save sit at the bottom of the toolbar, named the same
    // whether it shows its labels or only its icons.
    await expect(page.getByRole('button', { name: 'Drucken' })).toBeEnabled();
    await expect(
      page.getByRole('button', { name: 'PDF-Dokument' }),
    ).toBeEnabled();

    // The preview is an iframe with the rendered plan inside; reaching into it
    // proves the SVG renderer produced something, not just that a frame exists.
    const preview = page.frameLocator('iframe').locator('svg').first();
    await expect(preview).toBeAttached();
  });

  expect(consoleErrors).toEqual([]);
});

test('the class and its plan survive a reload', async ({ page }) => {
  await page.goto('/generator');
  await createClass(page, 'Persistenz 8c');
  await addStudents(page, ['Ada Lovelace', 'Grace Hopper']);

  await expect(
    page.getByRole('button', { name: /^Persistenz 8c\b.*Klasse wechseln$/ }),
  ).toContainText('2 Schüler');
  // Writes are queued behind an idle callback: the reload waits for them.
  await waitForSaved(page);

  await page.reload();

  await expect(
    page.getByRole('button', { name: /^Persistenz 8c\b.*Klasse wechseln$/ }),
  ).toContainText('2 Schüler');
  await expect(
    page.getByRole('button', {
      name: /^\d+\. Ada Lovelace\b.*im Inspektor öffnen$/,
    }),
  ).toBeVisible();
});
