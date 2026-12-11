// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import source from '@/data/nameGlyphWidthsSource.json';

/**
 * The names on the seats are laid out from widths measured once in the
 * installed font (`nameGlyphWidths.json`). An update of the font package that
 * changes the font itself would leave them wrong without anyone seeing it, so
 * the files measured are compared with the installed ones (review of
 * 2026-12-11, A17). Failing here: `npm run generate:glyph-widths`, then a look
 * at how names wrap on a plan.
 */
describe('the font the name widths were measured in', () => {
  const fontDir = path.resolve(process.cwd(), 'node_modules', source.package);

  it.each(Object.entries(source.files))(
    'is still installed unchanged: %s',
    (file, checksum) => {
      const data = readFileSync(path.join(fontDir, file));
      expect(createHash('sha256').update(data).digest('hex')).toBe(checksum);
    },
  );
});
