// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
//
// Updates the npm packages within their ranges and checks the result before
// it is committed. An update pushed unchecked left CI red twice (jsdom in
// December 2026, the font on 2 January 2027), and the unit tests would have
// said so in both cases.
//
// Usage: npm run update:packages
// It commits nothing. The full run of CI stays `npm run check:ci`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logError, logInfo } from './utils/logger.mjs';

const SOURCE = 'update-packages';
const NAME_FONT = '@fontsource-variable/atkinson-hyperlegible-next';
const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

/** Runs a command in sight; false when it failed. */
function run(command, args) {
  logInfo('Running', { command: [command, ...args].join(' ') }, SOURCE);
  const { status } = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
  });
  return status === 0;
}

const installedVersion = (name) =>
  JSON.parse(
    readFileSync(
      path.join(rootDir, 'node_modules', name, 'package.json'),
      'utf8',
    ),
  ).version;

const fontBefore = installedVersion(NAME_FONT);
if (!run('npm', ['update'])) {
  logError('The update failed; nothing was checked', undefined, SOURCE);
  process.exit(1);
}

// The names on the seats are laid out by widths measured in this font.
const fontAfter = installedVersion(NAME_FONT);
const measured =
  fontAfter === fontBefore ||
  (run('npx', ['playwright', 'install', 'chromium']) &&
    run('npm', ['run', 'generate:glyph-widths']));

const failed = [
  ['typecheck:all', () => run('npm', ['run', 'typecheck:all'])],
  ['lint', () => run('npm', ['run', 'lint'])],
  ['check:licenses', () => run('npm', ['run', 'check:licenses'])],
  ['unit tests', () => run('npx', ['vitest', 'run'])],
]
  .filter(([, check]) => !check())
  .map(([name]) => name);
if (!measured) failed.unshift('generate:glyph-widths');

if (failed.length > 0) {
  logError('Do not commit this update yet', { failed }, SOURCE);
  process.exit(1);
}
logInfo(
  'Packages updated and checked',
  fontAfter === fontBefore ? undefined : { nameFont: fontAfter },
  SOURCE,
);
