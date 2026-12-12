// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { FONT_SUBSETS, fontFaceRule } from '@/utils/export/fontSubsets';

type Orientation = 'landscape' | 'portrait';

export interface PreviewDocumentInput {
  orientation: Orientation;
  /** One SVG document per page. */
  pages: readonly string[];
  /** The language a screen reader announces the frame in. */
  lang: string;
  title: string;
  /** Faces of the sheet's own besides the app's: the table cards' font. */
  extraFontCss: string;
}

/**
 * The document of the export page's preview frame: the sheet's pages, the
 * fonts and the styles for the screen and for print.
 *
 * Preview-only document (the print button prints from a frame of its own,
 * `printSheets`), but it is still a real document with its own root element:
 * `lang` is what a screen reader announces the iframe content in, so it has
 * to follow the active language rather than sitting on a hardcoded "de".
 */
export function buildPreviewDocument({
  orientation,
  pages,
  lang,
  title,
  extraFontCss,
}: PreviewDocumentInput): string {
  const isPortrait = orientation === 'portrait';
  const pageWidthMm = isPortrait ? 210 : 297;
  const pageHeightMm = isPortrait ? 297 : 210;

  // Inline stylesheet - Safari print fix v4
  // Screen preview uses original working CSS
  // Print mode has aggressive Safari-specific overrides
  // Both subsets, as the files carry them: a name such as Łukasz looks in
  // the preview as it will on paper.
  const fontFaces =
    FONT_SUBSETS.map(({ url, unicodeRange }) =>
      fontFaceRule(new URL(url, window.location.href).href, unicodeRange),
    ).join('') + extraFontCss;
  const styles = `${fontFaces}

      :root { color-scheme: light; }
      @page {
        size: ${pageWidthMm}mm ${pageHeightMm}mm;
        margin: 0;
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
        width: 100%;
        min-height: 100%;
      }
      body {
        display: grid;
        place-items: center;
        overflow: hidden;
      }
      /* On screen the sheet fills the frame the page gives it; print sets
         the page's own size below. A cap at the paper size shrank a
         landscape sheet into the middle of a large screen. */
      #print-root {
        width: 100%;
        height: 100%;
        display: grid;
        place-items: center;
      }
      #print-root > * {
        width: 100%;
        height: 100%;
        max-height: 100%;
      }
      @media screen {
        html, body {
          height: 100%;
        }
      }
      svg {
        width: 100%;
        height: 100%;
        display: block;
      }
      /* Several pages stand one under the other on grey, the first filling
         the frame, the rest a scroll away. Printing has its own document. */
      body.pages {
        display: block;
        overflow-y: auto;
        background: #e8e5de;
      }
      body.pages #print-root {
        height: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      body.pages #print-root > .sheet {
        height: auto;
        max-height: none;
        aspect-ratio: ${pageWidthMm} / ${pageHeightMm};
        flex: none;
        background: #fff;
      }
      @media print {
        * {
          margin: 0 !important;
          padding: 0 !important;
        }
        html {
          width: ${pageWidthMm}mm !important;
          height: ${pageHeightMm}mm !important;
          overflow: hidden !important;
        }
        body {
          width: ${pageWidthMm}mm !important;
          height: ${pageHeightMm}mm !important;
          max-height: ${pageHeightMm}mm !important;
          overflow: hidden !important;
          display: block !important;
          position: static !important;
        }
        #print-root {
          width: ${pageWidthMm}mm !important;
          height: ${pageHeightMm}mm !important;
          max-height: ${pageHeightMm}mm !important;
          display: block !important;
          position: static !important;
          overflow: hidden !important;
        }
        svg {
          width: auto !important;
          height: auto !important;
          max-width: ${pageWidthMm}mm !important;
          max-height: ${pageHeightMm}mm !important;
          display: block !important;
        }
      }
  `.trim();

  const multiPage = pages.length > 1;
  const content = multiPage
    ? pages.map((page) => `<div class="sheet">${page}</div>`).join('')
    : (pages[0] ?? '');

  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8" /><title>${title}</title><style>${styles}</style></head><body${multiPage ? ' class="pages"' : ''}><div id="print-root">${content}</div></body></html>`;
}
