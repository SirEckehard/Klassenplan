// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { describe, expect, it } from 'vitest';
import { buildPreviewDocument } from '../previewDocument';

const SHEET = '<svg id="sheet-1"></svg>';

const build = (
  overrides: Partial<Parameters<typeof buildPreviewDocument>[0]> = {},
) =>
  buildPreviewDocument({
    orientation: 'portrait',
    pages: [SHEET],
    lang: 'de',
    title: 'Klassenplan',
    extraFontCss: '',
    ...overrides,
  });

describe('buildPreviewDocument', () => {
  it('sizes the page upright or across', () => {
    expect(build()).toContain('size: 210mm 297mm;');
    expect(build({ orientation: 'landscape' })).toContain('size: 297mm 210mm;');
  });

  it('shows one page as it is, filling the frame', () => {
    const html = build();

    expect(html).toContain(`<body><div id="print-root">${SHEET}</div>`);
    expect(html).not.toContain('class="sheet"');
  });

  it('stands several pages one under the other', () => {
    const html = build({ pages: [SHEET, '<svg id="sheet-2"></svg>'] });

    expect(html).toContain(
      `<body class="pages"><div id="print-root"><div class="sheet">${SHEET}</div><div class="sheet"><svg id="sheet-2"></svg></div></div>`,
    );
    expect(html).toContain('aspect-ratio: 210 / 297;');
  });

  it('names its language and title for a screen reader', () => {
    const html = build({ lang: 'en', title: 'Seating plan' });

    expect(html).toMatch(/^<!DOCTYPE html><html lang="en">/);
    expect(html).toContain('<title>Seating plan</title>');
  });

  it('adds the faces of the sheet after the app’s own', () => {
    const html = build({ extraFontCss: '@font-face{font-family:"Cards"}' });

    const own = html.indexOf('@font-face');
    const cards = html.indexOf('@font-face{font-family:"Cards"}');
    expect(own).toBeGreaterThan(-1);
    expect(cards).toBeGreaterThan(own);
  });
});
