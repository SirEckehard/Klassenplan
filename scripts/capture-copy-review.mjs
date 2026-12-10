// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
//
// Builds the copy review: a page on which an editor reads and corrects every
// German text of the app — the six translation files (of the changelog only
// its frame and the newest release), the titles and descriptions search
// engines show and the old-browser notice — each with the place it stands,
// marked on a screenshot of the app wherever one shows it.
//
// Two steps, both by default:
//
//   capture  starts a Vite dev server and opens the app in Chromium with every
//            translation marked (scripts/utils/copyReviewProbe.mjs). It walks
//            the screens of scripts/utils/copyReviewScenes.mjs and writes a
//            WebP and the position of each text on it.
//   build    joins the texts (scripts/utils/copyReviewTexts.mjs) with what the
//            capture found and writes the page: index.html, texts.json and
//            screens.json beside the pictures.
//
// The result lies in copy-review/ (git-ignored) and is published as an
// artifact; its database keeps the editor's suggestions, keyed by the text's
// key, so a page built anew after the texts changed keeps them.
//
// Usage: npm run capture:copy-review [-- --only=<scene>,… --build-only --debug]
//   --only        captures these scenes again and keeps the others' results
//   --build-only  rebuilds the page from the last capture
//   --debug       also writes <screen>-debug.png with every text framed
// Needs Chromium for Playwright (npx playwright install chromium) and cwebp.
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, selectors } from 'playwright';
import { createServer } from 'vite';
import {
  copyReviewProbe,
  copyReviewSelectorEngine,
} from './utils/copyReviewProbe.mjs';
import { SCENES } from './utils/copyReviewScenes.mjs';
import { readCopyReviewTexts } from './utils/copyReviewTexts.mjs';
import { logError, logInfo, logWarn } from './utils/logger.mjs';

const SOURCE = 'capture-copy-review';
const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const outDir = path.join(projectRoot, 'copy-review');
const screensDir = path.join(outDir, 'screens');
const captureFile = path.join(outDir, 'capture.json');
const pageTemplate = path.join(
  projectRoot,
  'scripts',
  'utils',
  'copyReviewPage.html',
);

const APP_VERSION = JSON.parse(
  await fs.readFile(path.join(projectRoot, 'package.json'), 'utf-8'),
).version;
const VIEWPORT = { width: 1440, height: 900 };
/** Pictures are written at this density: text stays sharp on a laptop's screen. */
const SCALE = 1.5;
const WEBP_QUALITY = '74';
/** How far a scrolled part of a page overlaps the one before it. */
const SCROLL_OVERLAP = 160;

let keyList = null;

/** Every `namespace:key` of the German translation files, in file order. */
async function allKeys() {
  if (keyList) return keyList;
  const localesDir = path.join(projectRoot, 'src', 'i18n', 'locales', 'de');
  keyList = [];
  for (const file of (await fs.readdir(localesDir)).sort()) {
    const namespace = file.replace(/\.json$/, '');
    const walk = (value, prefix) => {
      for (const [name, child] of Object.entries(value)) {
        const key = prefix ? `${prefix}.${name}` : name;
        if (child && typeof child === 'object') walk(child, key);
        else keyList.push(`${namespace}:${key}`);
      }
    };
    walk(
      JSON.parse(await fs.readFile(path.join(localesDir, file), 'utf-8')),
      '',
    );
  }
  return keyList;
}

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf-8' });
  if (result.error?.code === 'ENOENT') {
    throw new Error(`${command} not found — install libwebp`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} failed: ${result.stderr || result.stdout}`);
  }
}

/** Waits until the page has loaded what it asked for and its fonts. */
async function settle(page, ms = 500) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(ms);
}

/**
 * Reads the marked texts until two reads a moment apart agree, so a panel that
 * is still sliding in is not caught halfway.
 */
async function collectStable(page) {
  let previous = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await page.evaluate(() => window.__copyReview.collect());
    const signature = JSON.stringify(
      result.occurrences.map((occurrence) => occurrence.visible),
    );
    if (signature === previous) return result;
    previous = signature;
    await page.waitForTimeout(350);
  }
  return page.evaluate(() => window.__copyReview.collect());
}

/** Draws a frame round every text found, for --debug. */
async function debugOverlay(page, occurrences, on) {
  await page.evaluate(
    ({ list, show }) => {
      document.getElementById('copy-review-debug')?.remove();
      if (!show) return;
      const layer = document.createElement('div');
      layer.id = 'copy-review-debug';
      layer.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      for (const occurrence of list) {
        if (!occurrence.visible) continue;
        let [x, y, w, h] = occurrence.visible;
        // A screen-reader text is framed by the element it hides in; where that
        // is most of the screen, the frame says nothing and the text is listed
        // without one.
        if (occurrence.srOnly && w * h > 0.3 * screen.width * screen.height) {
          [x, y, w, h] = [0, 0, 0, 0];
        }
        const box = document.createElement('div');
        const colour = occurrence.covered
          ? 'orange'
          : occurrence.kind === 'text'
            ? 'red'
            : 'blue';
        box.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;outline:1px solid ${colour}`;
        layer.append(box);
      }
      document.body.append(layer);
    },
    { list: occurrences, show: on },
  );
}

/**
 * The scene's tools. `shot` captures what is on screen as one screen of the
 * review; with `scroll: 'page'` it scrolls down the page and captures each
 * part, with `scroll: <selector>` the column that selector names.
 */
function sceneApi({ page, baseUrl, results, tmpDir, debug, sceneId }) {
  const key = (name) => page.locator(`key=${name}`);
  const api = {
    page,
    baseUrl,
    appVersion: APP_VERSION,
    key,
    async goto(route, { wait = 600 } = {}) {
      await page.goto(`${baseUrl}${route}`);
      await settle(page, wait);
    },
    /** Clicks the `nth` element on screen that carries `name`. */
    async click(name, { nth = 0, within = null, wait = 400, ...options } = {}) {
      const scope = within ? page.locator(within).first() : page;
      await scope
        .locator(`key=${name}`)
        .filter({ visible: true })
        .nth(nth)
        .click({ timeout: 8000, ...options });
      await settle(page, wait);
    },
    /**
     * Closes what is open: Escape, then the close or cancel button of a
     * dialog that does not listen to Escape.
     */
    async close() {
      await page.keyboard.press('Escape');
      await settle(page, 300);
      for (const name of [
        'common:common.closeDialog',
        'common:buttons.cancel',
      ]) {
        const button = page
          .locator('[role=dialog], [role=alertdialog]')
          .locator(`key=${name}`)
          .filter({ visible: true })
          .first();
        if (await button.isVisible().catch(() => false)) {
          await button.click({ timeout: 3000 }).catch(() => {});
          await settle(page, 300);
        }
      }
    },
    async press(keys, wait = 300) {
      await page.keyboard.press(keys);
      await settle(page, wait);
    },
    async rest() {
      await page.mouse.move(VIEWPORT.width - 2, VIEWPORT.height - 2);
    },
    /**
     * A part of a scene that may fail on its own: it is logged with a picture
     * of the screen, Escape closes what it left open and the scene goes on.
     */
    async step(name, fn) {
      try {
        await fn();
      } catch (error) {
        const file = path.join(outDir, `failure-${sceneId}-${name}.png`);
        await page.screenshot({ path: file }).catch(() => {});
        logWarn(
          'Step failed',
          { scene: sceneId, step: name, error: error.message.split('\n')[0] },
          SOURCE,
        );
        await api.close().catch(() => {});
      }
    },
    wait: (ms) => page.waitForTimeout(ms),
    settle: (ms) => settle(page, ms),
    async storage(values) {
      await page.evaluate((entries) => {
        for (const [name, value] of Object.entries(entries)) {
          if (value === null) localStorage.removeItem(name);
          else localStorage.setItem(name, value);
        }
      }, values);
    },
    async shot(id, title, options = {}) {
      const { scroll = null, keepPointer = false, maxParts = 12 } = options;
      if (!keepPointer) await api.rest();
      await settle(page, options.settle ?? 400);
      if (!scroll) {
        await captureOne(id, title);
        return;
      }
      // A column is named by an element around it; what scrolls is the
      // first element inside that does, tagged so it can be found again.
      let scroller = null;
      if (scroll !== 'page') {
        const found = await page.evaluate((selector) => {
          for (const node of document.querySelectorAll(
            '[data-copy-review-scroller]',
          )) {
            node.removeAttribute('data-copy-review-scroller');
          }
          for (const root of document.querySelectorAll(selector)) {
            for (const node of [root, ...root.querySelectorAll('*')]) {
              const style = getComputedStyle(node);
              if (
                /auto|scroll/.test(style.overflowY) &&
                node.scrollHeight > node.clientHeight + 4 &&
                node.clientHeight > 80
              ) {
                node.setAttribute('data-copy-review-scroller', '');
                return true;
              }
            }
          }
          return false;
        }, scroll);
        if (!found) {
          await captureOne(id, title);
          return;
        }
        scroller = page.locator('[data-copy-review-scroller]').first();
      }
      const metrics = async () =>
        scroller
          ? scroller.evaluate((node) => ({
              top: node.scrollTop,
              height: node.scrollHeight,
              view: node.clientHeight,
            }))
          : page.evaluate(() => ({
              top: window.scrollY,
              height: document.documentElement.scrollHeight,
              view: window.innerHeight,
            }));
      const scrollTo = async (top) => {
        if (scroller) {
          await scroller.evaluate((node, y) => {
            node.scrollTop = y;
          }, top);
        } else {
          await page.evaluate((y) => window.scrollTo(0, y), top);
        }
        await settle(page, 350);
      };
      // Draw everything once from top to bottom, so what fades in on
      // scrolling is there when its part is captured.
      const first = await metrics();
      for (let y = 0; y < first.height; y += first.view) await scrollTo(y);
      await scrollTo(0);
      let part = 1;
      for (;;) {
        const { top, height, view } = await metrics();
        await captureOne(
          `${id}-${part}`,
          part === 1 ? title : `${title} (Teil ${part})`,
        );
        if (top + view >= height - 2 || part >= maxParts) break;
        await scrollTo(top + view - SCROLL_OVERLAP);
        part += 1;
      }
      await scrollTo(0);
    },
  };

  async function captureOne(id, title) {
    const data = await collectStable(page);
    const png = path.join(tmpDir, `${id}.png`);
    await page.screenshot({ path: png, animations: 'disabled', caret: 'hide' });
    run('cwebp', [
      '-quiet',
      '-q',
      WEBP_QUALITY,
      '-m',
      '6',
      png,
      '-o',
      path.join(screensDir, `${id}.webp`),
    ]);
    if (debug) {
      await debugOverlay(page, data.occurrences, true);
      await page.screenshot({ path: path.join(outDir, 'debug', `${id}.png`) });
      await debugOverlay(page, [], false);
    }
    const { width, height } = page.viewportSize();
    const visibleKeys = new Set(
      data.occurrences.filter((o) => o.visible).map((o) => o.key),
    );
    results.push({
      id,
      scene: sceneId,
      title,
      width,
      height,
      occurrences: data.occurrences,
    });
    logInfo('Captured', { id, texts: visibleKeys.size }, SOURCE);
  }

  return api;
}

async function newContext(browser, scene) {
  const context = await browser.newContext({
    viewport: scene.viewport ?? VIEWPORT,
    deviceScaleFactor: SCALE,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    hasTouch: Boolean(scene.touch),
    isMobile: Boolean(scene.mobile),
  });
  await context.addInitScript(copyReviewProbe, await allKeys());
  // A fresh visit keeps the cookie notice and the tours; every other scene
  // starts with them answered, and with the toolbar's labels showing.
  // `lastSeenVersion` holds back the notice of what the release brought,
  // which a scene of its own asks for with an older version.
  await context.addInitScript(
    ({ firstVisit, version }) => {
      if (firstVisit || localStorage.getItem('cookieConsent')) return;
      localStorage.setItem('cookieConsent', 'true');
      localStorage.setItem('spg.theme', 'light');
      localStorage.setItem('spg.sidebarExpanded', 'true');
      localStorage.setItem('spg.lastSeenVersion', JSON.stringify(version));
      localStorage.setItem(
        'spg.onboardingTour',
        JSON.stringify({ version: 1, seen: [], skipped: true }),
      );
    },
    { firstVisit: Boolean(scene.firstVisit), version: APP_VERSION },
  );
  // The module that sets i18next up ends, on its way to the browser, with the
  // call that marks every translation. `globalThis`: a worker imports it too.
  await context.route(/\/src\/i18n\/i18n\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body: `${body}\nglobalThis.__copyReview?.install(i18next);\n`,
    });
  });
  return context;
}

async function capture({ only, debug }) {
  run('cwebp', ['-version']);
  await fs.mkdir(screensDir, { recursive: true });
  if (debug) await fs.mkdir(path.join(outDir, 'debug'), { recursive: true });

  const previous = only
    ? JSON.parse(await fs.readFile(captureFile, 'utf-8').catch(() => '[]'))
    : [];
  const chosen = only
    ? SCENES.filter((scene) => only.includes(scene.id))
    : SCENES;
  if (only && chosen.length !== only.length) {
    throw new Error(
      `unknown scene in --only; known: ${SCENES.map((s) => s.id).join(', ')}`,
    );
  }

  const server = await createServer({
    root: projectRoot,
    server: {
      port: 5198,
      strictPort: false,
      open: false,
      forwardConsole: false,
    },
    logLevel: 'warn',
  });
  await server.listen();
  const baseUrl = server.resolvedUrls.local[0].replace(/\/$/, '');
  await selectors.register('key', copyReviewSelectorEngine);
  const browser = await chromium.launch();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kp-copy-review-'));
  const results = [];
  const failed = [];

  try {
    // Scenes that share a context run one after the other in it: the sample
    // class is loaded once and every later scene finds it.
    const contexts = new Map();
    for (const scene of chosen) {
      const shared = scene.context ?? null;
      let context = shared ? contexts.get(shared) : null;
      let isNew = false;
      if (!context) {
        context = await newContext(browser, scene);
        isNew = true;
        if (shared) contexts.set(shared, context);
      }
      const page = context.pages()[0] ?? (await context.newPage());
      if (scene.viewport) await page.setViewportSize(scene.viewport);
      else await page.setViewportSize(VIEWPORT);
      const api = sceneApi({
        page,
        baseUrl,
        results,
        tmpDir,
        debug,
        sceneId: scene.id,
      });
      const before = results.length;
      try {
        // A shared profile is prepared by the first scene of its context,
        // even when --only leaves that scene out.
        const prepare = shared
          ? SCENES.find((other) => other.context === shared && other.prepare)
              ?.prepare
          : scene.prepare;
        if (isNew && prepare) await prepare(api);
        await scene.run(api);
      } catch (error) {
        results.splice(before);
        failed.push(scene.id);
        const shot = path.join(tmpDir, `failure-${scene.id}.png`);
        await page.screenshot({ path: shot }).catch(() => {});
        const kept = path.join(outDir, `failure-${scene.id}.png`);
        await fs.copyFile(shot, kept).catch(() => {});
        logWarn(
          'Scene failed',
          {
            scene: scene.id,
            error: error.message.split('\n')[0],
            screen: kept,
          },
          SOURCE,
        );
      }
      if (!shared) await context.close();
    }
    for (const context of contexts.values()) await context.close();
  } finally {
    await browser.close();
    await server.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  const rerun = new Set(chosen.map((scene) => scene.id));
  const order = new Map(SCENES.map((scene, index) => [scene.id, index]));
  const merged = [
    ...previous.filter(
      (screen) => order.has(screen.scene) && !rerun.has(screen.scene),
    ),
    ...results,
  ];
  merged.sort((a, b) => order.get(a.scene) - order.get(b.scene));
  await fs.writeFile(captureFile, JSON.stringify(merged));
  if (failed.length) {
    logWarn('Scenes that failed', { failed }, SOURCE);
  }
  return merged;
}

/**
 * The page's data. texts.json: one record per text, one per line. screens.json:
 * per screen its picture and the texts on it as rows of
 * [text index, kind, role, region, x, y, w, h, flags], in CSS pixels of the
 * window the picture shows.
 */
async function build() {
  const { texts, sections } = await readCopyReviewTexts(projectRoot);
  const captured = JSON.parse(await fs.readFile(captureFile, 'utf-8'));
  const indexById = new Map(texts.map((text, index) => [text.id, index]));
  const kinds = [];
  const roles = [];
  const regions = [];
  const code = (list, value) => {
    if (value === null || value === undefined) return -1;
    let index = list.indexOf(value);
    if (index === -1) index = list.push(value) - 1;
    return index;
  };

  const screens = [];
  const seenOn = new Map();
  for (const screen of captured) {
    const rows = [];
    const regionLabels = {};
    // Texts behind a dialog or a tour mark count only where nothing else on
    // the screen shows them uncovered.
    const uncovered = new Set(
      screen.occurrences
        .filter((o) => o.visible && !o.covered)
        .map((o) => `${o.key}|${o.kind}`),
    );
    for (const occurrence of screen.occurrences) {
      const index = indexById.get(occurrence.key);
      if (index === undefined) continue;
      if (occurrence.kind === 'documentTitle') {
        rows.push([index, code(kinds, 'documentTitle'), -1, -1, 0, 0, 0, 0, 0]);
        continue;
      }
      if (!occurrence.visible) continue;
      if (
        occurrence.covered &&
        uncovered.has(`${occurrence.key}|${occurrence.kind}`)
      ) {
        continue;
      }
      let [x, y, w, h] = occurrence.visible;
      // A screen-reader text is framed by the element it hides in; where that
      // is most of the screen, the frame says nothing and the text is listed
      // without one.
      if (occurrence.srOnly && w * h > 0.3 * screen.width * screen.height) {
        [x, y, w, h] = [0, 0, 0, 0];
      }
      const flags = (occurrence.covered ? 1 : 0) | (occurrence.srOnly ? 2 : 0);
      const region = code(regions, occurrence.region);
      if (region >= 0 && occurrence.regionLabel) {
        regionLabels[region] = occurrence.regionLabel;
      }
      rows.push([
        index,
        code(kinds, occurrence.kind),
        code(
          roles,
          occurrence.inside
            ? `${occurrence.role}<${occurrence.inside}`
            : occurrence.role,
        ),
        region,
        x,
        y,
        w,
        h,
        flags,
      ]);
      const list = seenOn.get(index) ?? new Set();
      list.add(screen.id);
      seenOn.set(index, list);
    }
    // Several identical rows — one text in a list repeated per item — stay one.
    const unique = [
      ...new Map(rows.map((row) => [row.join(','), row])).values(),
    ];
    screens.push({
      id: screen.id,
      title: screen.title,
      scene: screen.scene,
      file: `screens/${screen.id}.webp`,
      width: screen.width,
      height: screen.height,
      regionLabels,
      rows: unique,
    });
  }

  // Pictures of screens no scene captures any more do not go out with the page.
  const kept = new Set(screens.map((screen) => `${screen.id}.webp`));
  for (const file of await fs.readdir(screensDir)) {
    if (!kept.has(file)) await fs.rm(path.join(screensDir, file));
  }

  const sceneTitles = Object.fromEntries(
    SCENES.map((scene) => [scene.id, scene.title]),
  );
  await fs.writeFile(
    path.join(outDir, 'texts.json'),
    `[\n${texts.map((text) => JSON.stringify(text)).join(',\n')}\n]\n`,
  );
  await fs.writeFile(
    path.join(outDir, 'screens.json'),
    JSON.stringify({ kinds, roles, regions, sceneTitles, sections, screens }),
  );
  const template = await fs.readFile(pageTemplate, 'utf-8');
  const stamp = new Date().toLocaleString('de-DE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Berlin',
  });
  await fs.writeFile(
    path.join(outDir, 'index.html'),
    template.replace('{{BUILT_AT}}', stamp),
  );

  // How much of each section a screen shows: what to capture next.
  const report = sections
    .map((section) => {
      const ids = texts
        .map((text, index) => [text, index])
        .filter(([text]) => text.section === section.id);
      const shown = ids.filter(([, index]) => seenOn.has(index)).length;
      return { section: section.id, shown, total: ids.length };
    })
    .filter((row) => row.total > 0);
  const shown = report.reduce((sum, row) => sum + row.shown, 0);
  const total = report.reduce((sum, row) => sum + row.total, 0);
  await fs.writeFile(
    path.join(outDir, 'coverage.txt'),
    report.map((row) => `${row.section}\t${row.shown}/${row.total}`).join('\n'),
  );
  logInfo(
    'Copy review built',
    {
      texts: total,
      onScreen: shown,
      screens: screens.length,
      out: path.relative(projectRoot, outDir),
    },
    SOURCE,
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      'build-only': { type: 'boolean', default: false },
      debug: { type: 'boolean', default: false },
    },
  });
  if (!values['build-only']) {
    await capture({
      only: values.only ? values.only.split(',').map((id) => id.trim()) : null,
      debug: values.debug,
    });
  }
  await build();
}

main().catch((error) => {
  logError('Building the copy review failed', { error: error.message }, SOURCE);
  process.exitCode = 1;
});
