// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * axe on the screens a teacher works in, light and dark (WCAG 2.2 AA and
 * axe's best practices). The review of 2026-11-28 found none of its rules
 * broken for the first time, where every review before had left one; this
 * keeps it so, rather than waiting for the next review to notice (A15).
 *
 * A rule that has to give way is excluded here by its id, with the reason —
 * never by turning the spec off.
 */
import { AxeBuilder } from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';

test.use({ locale: 'de-DE' });
test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'spg.onboardingTour',
      JSON.stringify({ version: 1, seen: [], skipped: true }),
    );
    window.localStorage.setItem('cookieConsent', 'true');
  });
});

/**
 * Rules left out, each with why. None at present: `label-content-name-mismatch`
 * (WCAG 2.5.3) was, until the class switch and the rows of the class list
 * were named by what they show (review of 2026-12-11, N52).
 */
const RULES_LEFT_OUT: string[] = [];

/** The violations, each with the first places it was found, for a message. */
async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .disableRules(RULES_LEFT_OUT)
    .analyze();
  return results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.nodes
        .slice(0, 3)
        .map((node) => node.target.join(' '))
        .join(' | ')}`,
  );
}

async function loadSampleClass(page: Page): Promise<void> {
  await page.goto('/generator');
  await page
    .getByRole('button', { name: 'Beispielklasse laden', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: /^Beispielklasse\b.*Klasse wechseln$/ }),
  ).toContainText('24 Schüler');
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the workspace breaks no axe rule, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });

    await test.step('the start page', async () => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    await test.step('the class list', async () => {
      await loadSampleClass(page);
      await expect(
        page.getByRole('button', {
          name: /^\d+\. Emma Becker\b.*im Inspektor/,
        }),
      ).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    const layers = page.getByRole('group', { name: /Ebene/ });

    await test.step('the room', async () => {
      await layers.getByRole('button', { name: 'Raum' }).click();
      await expect(
        page.getByRole('region', { name: 'Statusleiste' }),
      ).toContainText('26 Plätze für 24 Schüler');
      expect(await violations(page)).toEqual([]);
    });

    await test.step('the seating plan', async () => {
      await layers.getByRole('button', { name: 'Sitzplan' }).click();
      await expect(
        page.getByRole('group', { name: /^Sitzplan:/ }),
      ).toHaveAccessibleName(/24 von 26 Plätzen belegt/);
      expect(await violations(page)).toEqual([]);
    });

    await test.step('the export page', async () => {
      await page.getByRole('button', { name: 'Exportieren' }).click();
      await expect(page).toHaveURL(/\/export$/);
      await expect(page.getByRole('button', { name: 'Drucken' })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    await test.step('"Bibliothek"', async () => {
      await page.getByRole('link', { name: 'Bibliothek' }).click();
      await expect(page).toHaveURL(/\/bibliothek$/);
      await expect(
        page.getByRole('option', { name: /^Beispielklasse/ }),
      ).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    await test.step('the FAQ', async () => {
      await page.goto('/faq');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  });
}

// What the journey above leaves out, and where the review of 2027-01-02 found
// rules broken (N57): the projection, English, and a low window, in which
// whatever scrolls has to be in the keyboard's reach.
test('the projection, English and a low window break no axe rule', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 640 });

  await test.step('the first screen', async () => {
    await page.goto('/generator');
    await expect(
      page.getByRole('button', { name: 'Klasse anlegen' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  await test.step('the projection', async () => {
    await loadSampleClass(page);
    await page
      .getByRole('group', { name: /Ebene/ })
      .getByRole('button', { name: 'Sitzplan' })
      .click();
    await page.getByRole('button', { name: 'Präsentieren' }).click();
    const exit = page.getByRole('button', { name: 'Präsentation beenden' });
    await expect(exit).toBeVisible();
    expect(await violations(page)).toEqual([]);

    // Short of room the bar breaks into two rows, never with the way out
    // alone in the second.
    const bar = exit.locator('..');
    const [exitBox, barBox] = [
      await exit.boundingBox(),
      await bar.boundingBox(),
    ];
    expect(exitBox && barBox).toBeTruthy();
    const middle = (box: { y: number; height: number }) =>
      box.y + box.height / 2;
    expect(Math.abs(middle(exitBox!) - middle(barBox!))).toBeLessThan(2);
  });

  await test.step('"Wer kommt dran?"', async () => {
    await page.goto('/wer-kommt-dran');
    await expect(page.getByRole('button', { name: 'Ziehen' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  await test.step('the class and the room in English', async () => {
    await page.goto('/en/generator');
    const layers = page.getByRole('group', { name: 'Switch layer' });
    await expect(
      page.getByRole('button', { name: 'Next: room' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await layers.getByRole('button', { name: 'Room' }).click();
    await expect(
      page.getByRole('button', { name: 'Next: seating plan' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});
