// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The export page is the last step of every journey through the app, and it was
 * the largest untested file in the tree. These tests cover what a teacher can
 * actually get wrong here: reaching it without a plan, the display options not
 * surviving a visit, and the preview document being built for the wrong
 * language.
 *
 * The heavy pieces (SVG renderer, jsPDF) are mocked — they have their own
 * tests, and their real cost would only make this file slow.
 */
import '@testing-library/jest-dom/vitest';
import type React from 'react';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import i18n from '@/i18n';
import Export from '../Export';
import {
  exportCircleLayoutToPdf,
  exportNoteListToPdf,
  exportTableCardsToPdf,
  exportTableLayoutToPdf,
  downloadPdfBlob,
  generatePdfBlob,
  openPdfForPrinting,
} from '@/services/export/pdfExportFunctions';
import {
  renderNoteListSvgPages,
  renderSceneSvg,
  renderTableCardSvgPages,
} from '@/services/export/sceneRenderer';
import { isAppleMobile, printSheets } from '@/services/export/printSheets';
import {
  exportSvgAsFile,
  exportSvgAsPng,
} from '@/utils/export/imageExportFunctions';
import { createMockClassroomScene, createMockStudent } from '@/__tests__/utils';
import {
  LEGACY_EXPORT_KEYS,
  LOCAL_STORAGE_KEYS,
} from '@/utils/data/storageKeys';

const seatingState = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));
const { generateCircleSeating, recordUsage } = vi.hoisted(() => ({
  generateCircleSeating: vi.fn(),
  recordUsage: vi.fn(),
}));

vi.mock('@/contexts/SeatingPlanContext', () => ({
  useSeatingPlanState: () => seatingState.current,
  useSeatingPlanActions: () => ({
    generateCircleSeating,
    cancelCircleGeneration: vi.fn(),
    setCircleLayoutValue: vi.fn(),
  }),
}));

// What the page notes as a plan in use, on its way to the usage record.
vi.mock('@/hooks/plan/usePlanUsagePrompt', () => ({
  usePlanUsagePrompt: () => recordUsage,
}));

// The header is the workspace's and has its own tests; the class dialogs it
// opens need a class context this page does not care about.
vi.mock('@/components/SeatingPlanGenerator/SeatingPlanHeader', () => ({
  default: () => null,
}));
vi.mock('@/contexts/ClassDialogsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/ClassDialogsContext')>()),
  ClassDialogsProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

vi.mock('@/services/export/sceneRenderer', () => ({
  renderSceneSvg: vi.fn(async () => '<svg data-testid="scene"></svg>'),
  renderCircleSvg: vi.fn(async () => '<svg data-testid="circle"></svg>'),
  renderNoteListSvgPages: vi.fn(async () => [
    '<svg data-testid="list-1"></svg>',
    '<svg data-testid="list-2"></svg>',
  ]),
  renderTableCardSvgPages: vi.fn(async () => [
    '<svg data-testid="cards-1"></svg>',
  ]),
  preloadRenderer: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/services/export/printSheets', () => ({
  printSheets: vi.fn(async () => true),
  isAppleMobile: vi.fn(() => false),
}));

vi.mock('@/utils/export/imageExportFunctions', () => ({
  exportSvgAsPng: vi.fn(),
  exportSvgAsFile: vi.fn(),
}));

vi.mock('@/services/export/pdfExportFunctions', () => ({
  buildPhotoDataUrlMap: vi.fn(async () => new Map()),
  generatePdfBlob: vi.fn(async () => new Blob()),
  openPdfForPrinting: vi.fn(() => true),
  downloadPdfBlob: vi.fn(),
  exportTableLayoutToPdf: vi.fn(),
  exportCircleLayoutToPdf: vi.fn(),
  exportNoteListToPdf: vi.fn(),
  exportTableCardsToPdf: vi.fn(),
}));

// The cards' font files are fetched for print and PDF; here they need none.
vi.mock('@/utils/export/cardFonts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/export/cardFonts')>()),
  cardFontCss: vi.fn(async () => '@font-face{}'),
}));

const students = [
  createMockStudent({ id: 'a', name: 'Ada Lovelace' }),
  createMockStudent({ id: 'b', name: 'Grace Hopper' }),
];

const withPlan = () => ({
  step: 3,
  currentSeating: [[students[0]!, students[1]!]],
  planName: 'Plan A',
  classroomScene: createMockClassroomScene(1),
  students,
  circleLayout: null,
  circleGenerationInProgress: false,
  circleGenerationStatus: null,
  activeClass: { id: 'c1', name: 'Klasse 7b' },
  rooms: [],
  activeRoomId: null,
  seatingHistory: [],
  activePlanId: null,
  lockedPositions: {},
  seatingMode: 'table',
});

const circle = {
  students: [
    { student: students[0]!, angle: 0, x: 0, y: 0 },
    { student: students[1]!, angle: 180, x: 0, y: 0 },
  ],
  neighborhoodPairs: [],
  mode: 'preserve-neighbors',
  timestamp: 1,
};

const withoutPlan = () => ({
  ...withPlan(),
  currentSeating: [],
  classroomScene: createMockClassroomScene(0),
});

const renderExport = () =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/export', state: null }]}>
      <Export />
    </MemoryRouter>,
  );

/** The preview document the page pushes into its iframe. */
const previewSrcdoc = async (): Promise<string> => {
  const iframe = await screen.findByTitle(/Vorschau|Preview/);
  await waitFor(() =>
    expect(iframe.getAttribute('srcdoc') ?? '').not.toHaveLength(0),
  );
  return iframe.getAttribute('srcdoc') ?? '';
};

beforeEach(async () => {
  localStorage.clear();
  seatingState.current = withPlan();
  // Pinned rather than matched bilingually: this file asserts on
  // language-dependent output, so the active language has to be the subject of
  // the test rather than a property of whoever runs it.
  await i18n.changeLanguage('de');
});

afterEach(async () => {
  // Unmounted first: a language switch re-renders every translated part of a
  // page still on screen, outside act.
  cleanup();
  vi.clearAllMocks();
  await i18n.changeLanguage('de');
});

describe('Export page', () => {
  it('takes a seating of empty seats alone for no plan', () => {
    seatingState.current = { ...withPlan(), currentSeating: [[null, null]] };

    renderExport();

    expect(
      screen.getByText('Noch kein Sitzplan zum Exportieren.'),
    ).toBeInTheDocument();
  });

  it('offers a way back instead of a broken preview when no plan exists', () => {
    seatingState.current = withoutPlan();

    renderExport();

    expect(
      screen.getByText('Noch kein Sitzplan zum Exportieren.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Zurück zum Sitzplan' }),
    ).toBeInTheDocument();
  });

  it('renders the plan into the preview document', async () => {
    renderExport();

    const iframe = await screen.findByTitle('Vorschau');
    await waitFor(
      () =>
        expect(iframe.getAttribute('srcdoc') ?? '').toContain(
          'data-testid="scene"',
        ),
      { timeout: 4000 },
    );
  });

  describe('preview document language', () => {
    it('declares German on the default route', async () => {
      renderExport();

      expect(await previewSrcdoc()).toContain('<html lang="de">');
    });

    it('declares English once the UI is in English', async () => {
      await i18n.changeLanguage('en');

      renderExport();

      const srcdoc = await previewSrcdoc();
      expect(srcdoc).toContain('<html lang="en">');
      // The title reaches the browser's print dialog. It resolves through i18n
      // rather than being hardcoded, and both languages settle on the product
      // name so the suggested file name does not carry a translated suffix.
      expect(srcdoc).toContain('<title>Klassenplan</title>');
    });

    it('uses the product name as the document title on the default route', async () => {
      renderExport();

      expect(await previewSrcdoc()).toContain('<title>Klassenplan</title>');
    });
  });

  describe('the sheet in the inspector', () => {
    const sheetPanel = () =>
      screen.findByRole('complementary', { name: 'Blatt' });

    const needsSwitch = async () =>
      within(await sheetPanel()).getByRole('switch', {
        name: /^(Merkmale|Markers)$/,
      });

    // Below `lg` the settings no longer follow the sheet down the page: they
    // open from the status bar's switch as a drawer, as a layer's panel does.
    it('opens the sheet from the status bar below lg', async () => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 820,
      });
      try {
        renderExport();
        const panel = await screen.findByRole('complementary', {
          name: 'Blatt',
          hidden: true,
        });
        expect(panel).toHaveClass('hidden');

        await userEvent.click(
          screen.getByRole('button', { name: /Blatt einblenden/i }),
        );
        expect(panel).toHaveClass('fixed');
        expect(panel).not.toHaveClass('hidden');
      } finally {
        Object.defineProperty(window, 'innerWidth', {
          configurable: true,
          value: 1024,
        });
      }
    });

    it('reads the inspector column as the sheet', async () => {
      renderExport();

      // The sheet goes by its title; the orientation is its first row, and
      // the paper on the stage shows the rest.
      const panel = await sheetPanel();
      expect(within(panel).getByRole('heading', { level: 2 })).toBeVisible();
      expect(within(panel).queryByText(/A4 ·/)).not.toBeInTheDocument();
    });

    it('starts with needs shown', async () => {
      renderExport();

      expect(await needsSwitch()).toHaveAttribute('aria-checked', 'true');
    });

    it('remembers the needs switch across visits', async () => {
      const { unmount } = renderExport();
      await userEvent.click(await needsSwitch());

      await waitFor(() =>
        expect(localStorage.getItem(LOCAL_STORAGE_KEYS.exportShowNeeds)).toBe(
          'false',
        ),
      );

      // Kept across visits: in plain `useState` every visit would switch it
      // back on.
      unmount();
      renderExport();

      expect(await needsSwitch()).toHaveAttribute('aria-checked', 'false');
    });

    it('seeds the needs switch from a stored preference', async () => {
      localStorage.setItem(LOCAL_STORAGE_KEYS.exportShowNeeds, 'false');

      renderExport();

      expect(await needsSwitch()).toHaveAttribute('aria-checked', 'false');
    });

    // A switch on the sheet is made for the sheet: the editor's plan keeps
    // the room elements it showed.
    it('keeps its room elements apart from the editor', async () => {
      localStorage.setItem(
        LOCAL_STORAGE_KEYS.featureVisibility,
        JSON.stringify({ door: true }),
      );
      seatingState.current = {
        ...withPlan(),
        classroomScene: createMockClassroomScene(1, {
          features: [
            {
              id: 'door-1',
              type: 'door',
              x: 0,
              y: 100,
              width: 10,
              height: 80,
              anchor: 'left',
              movable: false,
            },
          ],
        }),
      };
      renderExport();

      const door = within(await sheetPanel()).getByRole('switch', {
        name: /^(Tür|Door)$/,
      });
      expect(door).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(door);

      await waitFor(() =>
        expect(
          JSON.parse(
            localStorage.getItem(LOCAL_STORAGE_KEYS.exportFeatureVisibility) ??
              '{}',
          ),
        ).toMatchObject({ door: false }),
      );
      expect(
        JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEYS.featureVisibility)!),
      ).toEqual({ door: true });
    });

    // The legend explains the gender tint and the badges: with neither on
    // the sheet it would be an empty heading.
    it('greys the legend out while it has nothing to explain', async () => {
      localStorage.setItem(LOCAL_STORAGE_KEYS.exportShowLegend, 'true');
      localStorage.setItem(LOCAL_STORAGE_KEYS.exportShowGenderColors, 'false');
      renderExport();

      const panel = await sheetPanel();
      const legend = within(panel).getByRole('switch', {
        name: /^(Legende|Legend)$/,
      });
      expect(legend).toBeDisabled();
      expect(legend).toHaveAttribute('aria-checked', 'false');
      expect(legend).toHaveAttribute(
        'title',
        expect.stringMatching(/Geschlechterfarben|gender colors/),
      );

      await userEvent.click(
        within(panel).getByRole('switch', {
          name: /^(Geschlechterfarben|Gender colors)$/,
        }),
      );

      // The stored choice comes back with something to explain.
      expect(legend).toBeEnabled();
      expect(legend).toHaveAttribute('aria-checked', 'true');
    });

    it('leaves out the circle connections while the seating plan is shown', async () => {
      renderExport();

      expect(
        within(await sheetPanel()).queryByRole('switch', {
          name: 'Verbindungen',
        }),
      ).not.toBeInTheDocument();
    });
  });

  describe('printing and saving', () => {
    it('prints from the one primary action in the status bar', async () => {
      renderExport();
      // Printing needs the rendered sheet, not just the empty document.
      const iframe = await screen.findByTitle('Vorschau');
      await waitFor(
        () =>
          expect(iframe.getAttribute('srcdoc') ?? '').toContain(
            'data-testid="scene"',
          ),
        { timeout: 4000 },
      );

      // The bar does not repeat what the sheet shows ("A4 · Hochformat ·
      // 24 Schüler"); it holds the ways out.
      expect(
        screen.getByRole('region', { name: /Statusleiste|Status bar/i }),
      ).not.toHaveTextContent(/A4|Hochformat|Schüler/);

      await userEvent.click(screen.getByRole('button', { name: 'Drucken' }));

      await waitFor(() =>
        expect(printSheets).toHaveBeenCalledWith(
          ['<svg data-testid="scene"></svg>'],
          'portrait',
          expect.objectContaining({ lang: 'de', title: 'Plan A' }),
        ),
      );
      expect(generatePdfBlob).not.toHaveBeenCalled();
      expect(openPdfForPrinting).not.toHaveBeenCalled();
    });

    it('opens the PDF in a tab where the browser cannot print the sheet itself', async () => {
      vi.mocked(printSheets).mockResolvedValueOnce(false);
      renderExport();
      const iframe = await screen.findByTitle('Vorschau');
      await waitFor(
        () =>
          expect(iframe.getAttribute('srcdoc') ?? '').toContain(
            'data-testid="scene"',
          ),
        { timeout: 4000 },
      );

      await userEvent.click(screen.getByRole('button', { name: 'Drucken' }));

      await waitFor(() => expect(openPdfForPrinting).toHaveBeenCalled());
      expect(generatePdfBlob).toHaveBeenCalledWith(
        expect.stringContaining('data-testid="scene"'),
        'portrait',
        undefined,
      );
    });

    // On an iPhone or an iPad a tab opened once the PDF is made is blocked:
    // the PDF goes to iOS's viewer as a download, with no word of a pop-up.
    it('hands the PDF to iOS as a download, without a pop-up message', async () => {
      vi.mocked(printSheets).mockResolvedValueOnce(false);
      vi.mocked(isAppleMobile).mockReturnValue(true);
      try {
        renderExport();
        const iframe = await screen.findByTitle('Vorschau');
        await waitFor(
          () =>
            expect(iframe.getAttribute('srcdoc') ?? '').toContain(
              'data-testid="scene"',
            ),
          { timeout: 4000 },
        );

        await userEvent.click(screen.getByRole('button', { name: 'Drucken' }));

        await waitFor(() => expect(downloadPdfBlob).toHaveBeenCalled());
        expect(openPdfForPrinting).not.toHaveBeenCalled();
        expect(screen.queryByText(/Pop-up/)).not.toBeInTheDocument();
      } finally {
        vi.mocked(isAppleMobile).mockReturnValue(false);
      }
    });

    it('saves the PDF of the arrangement on the sheet from the toolbar', async () => {
      renderExport();

      await userEvent.click(
        screen.getByRole('button', { name: 'PDF-Dokument' }),
      );

      await waitFor(() => expect(exportTableLayoutToPdf).toHaveBeenCalled());
    });

    it('saves the sheet as PNG and SVG as the preview shows it, the plan noted as used', async () => {
      renderExport();
      await waitFor(
        async () =>
          expect(await previewSrcdoc()).toContain('data-testid="scene"'),
        { timeout: 4000 },
      );

      await userEvent.click(screen.getByRole('button', { name: 'PNG-Bild' }));
      await waitFor(() =>
        expect(exportSvgAsPng).toHaveBeenCalledWith(
          '<svg data-testid="scene"></svg>',
          'Plan A',
          'portrait',
        ),
      );
      await userEvent.click(screen.getByRole('button', { name: 'SVG-Grafik' }));
      await waitFor(() =>
        expect(exportSvgAsFile).toHaveBeenCalledWith(
          '<svg data-testid="scene"></svg>',
          'Plan A',
        ),
      );

      expect(recordUsage).toHaveBeenCalledTimes(2);
      expect(recordUsage).toHaveBeenCalledWith(
        seatingState.current.currentSeating,
        seatingState.current.classroomScene,
        'exported',
      );
    });

    // Clicked before the next sheet was drawn, the files once held the one
    // before it: the plan with its attributes as the substitute's sheet.
    it('waits for the sheet just chosen', async () => {
      renderExport();
      await waitFor(
        async () =>
          expect(await previewSrcdoc()).toContain('data-testid="scene"'),
        { timeout: 4000 },
      );
      vi.mocked(renderSceneSvg).mockResolvedValue(
        '<svg data-testid="substitute"></svg>',
      );
      try {
        await userEvent.click(
          screen.getByRole('button', { name: 'Vertretung' }),
        );
        await userEvent.click(
          screen.getByRole('button', { name: 'SVG-Grafik' }),
        );
        await waitFor(() => expect(exportSvgAsFile).toHaveBeenCalled());
        expect(vi.mocked(exportSvgAsFile).mock.lastCall?.[0]).toBe(
          '<svg data-testid="substitute"></svg>',
        );
      } finally {
        vi.mocked(renderSceneSvg).mockResolvedValue(
          '<svg data-testid="scene"></svg>',
        );
      }
    });

    // The usage record follows who sat beside whom at the tables, which a
    // circle does not say.
    it('saves the circle as an image and a PDF without noting a plan as used', async () => {
      seatingState.current = { ...withPlan(), circleLayout: circle };
      renderExport();

      await userEvent.click(screen.getByRole('button', { name: 'Sitzkreis' }));
      await waitFor(
        async () =>
          expect(await previewSrcdoc()).toContain('data-testid="circle"'),
        { timeout: 4000 },
      );
      await userEvent.click(screen.getByRole('button', { name: 'PNG-Bild' }));
      await waitFor(() =>
        expect(exportSvgAsPng).toHaveBeenCalledWith(
          '<svg data-testid="circle"></svg>',
          'Plan A',
          'landscape',
        ),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'PDF-Dokument' }),
      );
      await waitFor(() =>
        expect(exportCircleLayoutToPdf).toHaveBeenCalledWith(
          circle,
          'Plan A',
          expect.objectContaining({ orientation: 'landscape' }),
        ),
      );

      expect(recordUsage).not.toHaveBeenCalled();
    });

    it('makes the circle before its PDF where there is none yet', async () => {
      generateCircleSeating.mockResolvedValue(circle);
      try {
        renderExport();

        await userEvent.click(
          screen.getByRole('button', { name: 'Sitzkreis' }),
        );
        await waitFor(() => expect(generateCircleSeating).toHaveBeenCalled());
        await userEvent.click(
          screen.getByRole('button', { name: 'PDF-Dokument' }),
        );

        await waitFor(() =>
          expect(exportCircleLayoutToPdf).toHaveBeenCalledWith(
            circle,
            'Plan A',
            expect.objectContaining({ orientation: 'landscape' }),
          ),
        );
      } finally {
        generateCircleSeating.mockReset();
      }
    });
  });

  describe('note list', () => {
    const openList = async () => {
      renderExport();
      await userEvent.click(screen.getByRole('button', { name: 'Liste' }));
    };

    it('shows every page of the list, one under the other', async () => {
      await openList();

      const iframe = await screen.findByTitle('Vorschau');
      await waitFor(
        () =>
          expect(iframe.getAttribute('srcdoc') ?? '').toContain(
            'data-testid="list-2"',
          ),
        { timeout: 4000 },
      );
      expect(iframe.getAttribute('srcdoc')).toContain('class="pages"');
      expect(renderNoteListSvgPages).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Plan A',
          classMetadata: expect.objectContaining({ name: 'Klasse 7b' }),
        }),
      );
    });

    it('prints all its pages and saves them as one PDF only', async () => {
      await openList();
      const iframe = await screen.findByTitle('Vorschau');
      await waitFor(
        () =>
          expect(iframe.getAttribute('srcdoc') ?? '').toContain(
            'data-testid="list-2"',
          ),
        { timeout: 4000 },
      );

      expect(screen.getByRole('button', { name: 'PNG-Bild' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'SVG-Grafik' })).toBeDisabled();

      await userEvent.click(screen.getByRole('button', { name: 'Drucken' }));
      await waitFor(() =>
        expect(printSheets).toHaveBeenCalledWith(
          [
            '<svg data-testid="list-1"></svg>',
            '<svg data-testid="list-2"></svg>',
          ],
          'portrait',
          expect.objectContaining({ title: 'Notizliste_Klasse 7b' }),
        ),
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'PDF-Dokument' }),
      );
      await waitFor(() =>
        expect(exportNoteListToPdf).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'Plan A' }),
          'Notizliste_Klasse 7b',
        ),
      );
      expect(exportTableLayoutToPdf).not.toHaveBeenCalled();
    });

    it('opens from the class layer without a plan, by name, and leads back there', async () => {
      seatingState.current = withoutPlan();
      const Generator = () => (
        <p>generator step {String(useLocation().state?.step)}</p>
      );
      render(
        <MemoryRouter
          initialEntries={[
            { pathname: '/export', state: { mode: 'list', returnStep: 1 } },
          ]}
        >
          <Routes>
            <Route path="/export" element={<Export />} />
            <Route path="/generator" element={<Generator />} />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() =>
        expect(renderNoteListSvgPages).toHaveBeenCalledWith(
          expect.objectContaining({
            entries: [
              expect.objectContaining({ number: 1, groupStart: false }),
              expect.objectContaining({ number: 2, groupStart: false }),
            ],
          }),
        ),
      );
      expect(
        screen.queryByText('Noch kein Sitzplan zum Exportieren.'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sitzplan' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Sitzkreis' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Drucken' })).toBeEnabled();

      await userEvent.click(
        screen.getByRole('button', { name: 'Zurück zur Klasse' }),
      );
      expect(await screen.findByText('generator step 1')).toBeInTheDocument();
    });

    it('goes back through the history when the class layer opened it', async () => {
      seatingState.current = withoutPlan();
      const Generator = () => (
        <p>
          {(useLocation().state as { opened?: boolean } | null)?.opened
            ? 'the entry it came from'
            : 'a new entry'}
        </p>
      );
      render(
        <MemoryRouter
          initialEntries={[
            { pathname: '/generator', state: { opened: true } },
            {
              pathname: '/export',
              state: { mode: 'list', returnStep: 1, fromWorkspace: true },
            },
          ]}
          initialIndex={1}
        >
          <Routes>
            <Route path="/export" element={<Export />} />
            <Route path="/generator" element={<Generator />} />
          </Routes>
        </MemoryRouter>,
      );

      await userEvent.click(
        await screen.findByRole('button', { name: 'Zurück zur Klasse' }),
      );
      expect(
        await screen.findByText('the entry it came from'),
      ).toBeInTheDocument();
    });

    it('remembers its settings, badges off until asked for', async () => {
      await openList();

      expect(
        await screen.findByRole('switch', { name: /^(Merkmale|Markers)$/ }),
      ).not.toBeChecked();
      await userEvent.click(screen.getByRole('button', { name: 'Raster' }));

      await waitFor(() =>
        expect(
          JSON.parse(
            localStorage.getItem(LOCAL_STORAGE_KEYS.exportNoteList) ?? '{}',
          ),
        ).toMatchObject({ form: 'grid', showBadges: false }),
      );
    });
  });

  // Decision 0047: a card for every child, before the first plan too.
  describe('table cards', () => {
    it('opens from the class layer without a plan, a card for every child by name', async () => {
      seatingState.current = withoutPlan();
      render(
        <MemoryRouter
          initialEntries={[
            { pathname: '/export', state: { mode: 'cards', returnStep: 1 } },
          ]}
        >
          <Export />
        </MemoryRouter>,
      );

      await waitFor(() =>
        expect(renderTableCardSvgPages).toHaveBeenCalledWith(
          expect.objectContaining({
            cards: [
              expect.objectContaining({ firstName: 'Ada' }),
              expect.objectContaining({ firstName: 'Grace' }),
            ],
            classLine: 'Klasse 7b',
            settings: expect.objectContaining({
              format: 'tentSmall',
              font: 'andika',
              order: 'alphabetical',
            }),
          }),
        ),
      );
      expect(
        screen.getByRole('button', { name: 'Namensschilder' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'PNG-Bild' })).toBeDisabled();
      expect(
        screen.getByRole('group', { name: 'Schrift' }),
      ).toBeInTheDocument();
    });

    it('prints and saves its pages with the cards’ font', async () => {
      renderExport();
      await userEvent.click(
        screen.getByRole('button', { name: 'Namensschilder' }),
      );
      const iframe = await screen.findByTitle('Vorschau');
      await waitFor(
        () =>
          expect(iframe.getAttribute('srcdoc') ?? '').toContain(
            'data-testid="cards-1"',
          ),
        { timeout: 4000 },
      );
      // The preview links the font's files.
      expect(iframe.getAttribute('srcdoc')).toContain('KP Card Andika');

      await userEvent.click(screen.getByRole('button', { name: 'Drucken' }));
      await waitFor(() =>
        expect(printSheets).toHaveBeenCalledWith(
          ['<svg data-testid="cards-1"></svg>'],
          'portrait',
          expect.objectContaining({
            title: 'Namensschilder_Klasse 7b',
            extraFontCss: '@font-face{}',
          }),
        ),
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'PDF-Dokument' }),
      );
      await waitFor(() =>
        expect(exportTableCardsToPdf).toHaveBeenCalledWith(
          ['<svg data-testid="cards-1"></svg>'],
          'Namensschilder_Klasse 7b',
          'portrait',
          '@font-face{}',
        ),
      );
    });

    it('keeps its settings, and reads by table once there is a plan', async () => {
      renderExport();
      await userEvent.click(
        screen.getByRole('button', { name: 'Namensschilder' }),
      );
      await userEvent.click(
        await screen.findByRole('button', { name: /acht je Seite/ }),
      );
      await waitFor(() =>
        expect(renderTableCardSvgPages).toHaveBeenLastCalledWith(
          expect.objectContaining({
            settings: expect.objectContaining({
              format: 'badge',
              order: 'tables',
            }),
          }),
        ),
      );
      expect(
        JSON.parse(localStorage.getItem('spg.export.cards') ?? '{}'),
      ).toMatchObject({ format: 'badge' });
    });
  });

  // Decision 0034: names and what the teacher adds for this one cover.
  describe('substitute sheet', () => {
    const sheetPanel = () =>
      screen.findByRole('complementary', { name: 'Blatt' });
    // The toolbar's entry, not the inspector's chip of the same name.
    const toolbarButton = (name: string) =>
      screen
        .getAllByRole('button', { name })
        .find((button) => !button.closest('[aria-label="Blatt"]'))!;
    const openSubstitute = async () => {
      seatingState.current = {
        ...withPlan(),
        rooms: [{ id: 'r1', name: 'Raum 204', createdAt: '2026-09-01' }],
        activeRoomId: 'r1',
      };
      renderExport();
      await userEvent.click(toolbarButton('Vertretung'));
    };
    const lastSceneOptions = () =>
      vi.mocked(renderSceneSvg).mock.calls.at(-1)?.[3];

    it('draws names, the class, the room and the day, and nothing a seat would say', async () => {
      localStorage.setItem(LOCAL_STORAGE_KEYS.exportShowNeeds, 'true');
      localStorage.setItem(LOCAL_STORAGE_KEYS.exportShowLegend, 'true');
      await openSubstitute();

      await waitFor(() =>
        expect(renderSceneSvg).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.anything(),
          'Vertretung',
          expect.objectContaining({
            showSpecialNeeds: false,
            showGenderColors: false,
            showLegend: false,
            nameDisplay: 'full',
            photoDisplayMode: 'off',
            classMetadata: undefined,
            metadataLines: ['Klasse 7b • Raum 204'],
            dateLabel: expect.stringMatching(/^Vertretung am /),
            notes: { text: '', lines: 3 },
          }),
        ),
      );
    });

    it('keeps the note on the sheet and nowhere in storage', async () => {
      await openSubstitute();

      const field = within(await sheetPanel()).getByRole('textbox', {
        name: 'Hinweis für die Vertretung',
      });
      await userEvent.type(field, 'Arbeitsblatt Seite 12');
      await userEvent.tab();

      await waitFor(() =>
        expect(lastSceneOptions()?.notes).toEqual({
          text: 'Arbeitsblatt Seite 12',
          lines: 3,
        }),
      );
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)!;
        expect(localStorage.getItem(key)).not.toContain('Arbeitsblatt');
      }
    });

    it("keeps its own settings and leaves the teacher's sheet as it was", async () => {
      await openSubstitute();
      const panel = await sheetPanel();
      await userEvent.click(
        within(panel).getByRole('switch', { name: 'Fotos' }),
      );

      await waitFor(() =>
        expect(
          JSON.parse(
            localStorage.getItem(LOCAL_STORAGE_KEYS.exportSubstitute) ?? '{}',
          ),
        ).toMatchObject({ showPhotos: true }),
      );
      await waitFor(() =>
        expect(lastSceneOptions()?.photoDisplayMode).toBe('all'),
      );

      await userEvent.click(toolbarButton('Sitzplan'));
      await waitFor(() =>
        expect(renderSceneSvg).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.anything(),
          'Plan A',
          expect.objectContaining({
            showSpecialNeeds: true,
            showGenderColors: true,
            metadataLines: undefined,
            dateLabel: undefined,
          }),
        ),
      );
    });

    it('saves the PDF of the substitute sheet', async () => {
      await openSubstitute();

      await userEvent.click(
        screen.getByRole('button', { name: 'PDF-Dokument' }),
      );

      await waitFor(() =>
        expect(exportTableLayoutToPdf).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'Vertretung',
          expect.objectContaining({
            showSpecialNeeds: false,
            showGenderColors: false,
            showLegend: false,
            metadataLines: ['Klasse 7b • Raum 204'],
            notes: { text: '', lines: 3 },
          }),
        ),
      );
    });

    it('is greyed out without a plan, as the plan and the circle are', async () => {
      seatingState.current = withoutPlan();
      render(
        <MemoryRouter
          initialEntries={[
            { pathname: '/export', state: { mode: 'list', returnStep: 1 } },
          ]}
        >
          <Export />
        </MemoryRouter>,
      );

      expect(
        await screen.findByRole('button', { name: 'Vertretung' }),
      ).toBeDisabled();
    });
  });

  it('lets the sheet fill its frame on screen, whatever the paper size', async () => {
    // A cap at 297 × 210 mm shrank a landscape sheet into the middle of a
    // large screen; only print sets the paper's size.
    localStorage.setItem(
      LOCAL_STORAGE_KEYS.exportTableOrientation,
      '"landscape"',
    );
    renderExport();

    const srcdoc = await previewSrcdoc();
    const screenRoot = /#print-root \{([^}]*)\}/.exec(srcdoc)?.[1] ?? '';
    expect(screenRoot).toContain('width: 100%');
    expect(screenRoot).not.toMatch(/max-(width|height)/);
  });

  describe('framing on the tables', () => {
    it('frames the sheet on the tables by default', async () => {
      renderExport();

      await waitFor(() =>
        expect(renderSceneSvg).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ frameOnTables: true }),
        ),
      );
    });

    it('shows the whole room once switched off, and remembers it', async () => {
      renderExport();

      await userEvent.click(
        await screen.findByRole('switch', {
          name: 'Anzeige vergrößern',
        }),
      );

      await waitFor(() =>
        expect(renderSceneSvg).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ frameOnTables: false }),
        ),
      );
      expect(localStorage.getItem(LOCAL_STORAGE_KEYS.exportFrameOnTables)).toBe(
        'false',
      );
    });
  });

  describe('page orientation', () => {
    it('persists the choice for the table plan', async () => {
      renderExport();

      // The inspector offers the orientation of the arrangement on the sheet,
      // which starts as the seating plan.
      await userEvent.click(
        await screen.findByRole('button', { name: 'Querformat' }),
      );

      await waitFor(() =>
        expect(
          localStorage.getItem(LOCAL_STORAGE_KEYS.exportTableOrientation),
        ).toBe('"landscape"'),
      );
    });

    it('adopts a legacy single-orientation preference', async () => {
      // `export.pageOrientation` predates the split into a table and a circle
      // key; an existing preference must survive the migration.
      localStorage.setItem(LEGACY_EXPORT_KEYS.pageOrientation, '"landscape"');

      renderExport();

      await waitFor(() =>
        expect(
          localStorage.getItem(LOCAL_STORAGE_KEYS.exportTableOrientation),
        ).toBe('"landscape"'),
      );
      expect(
        localStorage.getItem(LEGACY_EXPORT_KEYS.pageOrientation),
      ).toBeNull();
    });

    it('applies the legacy preference to the circle format too', async () => {
      // Portrait is the table default but not the circle default, so this is
      // the direction that proves the circle key was seeded rather than left
      // on its own default.
      localStorage.setItem(LEGACY_EXPORT_KEYS.pageOrientation, '"portrait"');

      renderExport();

      await waitFor(() =>
        expect(
          localStorage.getItem(LOCAL_STORAGE_KEYS.exportCircleOrientation),
        ).toBe('"portrait"'),
      );
    });

    it('ignores a corrupted legacy value', async () => {
      localStorage.setItem(LEGACY_EXPORT_KEYS.pageOrientation, '"sideways"');

      renderExport();

      await waitFor(() =>
        expect(
          localStorage.getItem(LOCAL_STORAGE_KEYS.exportTableOrientation),
        ).toBe('"portrait"'),
      );
      expect(
        localStorage.getItem(LEGACY_EXPORT_KEYS.pageOrientation),
      ).toBeNull();
    });
  });
});
