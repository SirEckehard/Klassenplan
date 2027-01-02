// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { errorHandlers } from '@/utils';
import { showToast } from '@/utils/ui/toast';
import type { FeatureVisibilityFlags } from '@/utils/ui';
import type { NoteListInput } from '@/components/scene/NoteListSheet';
import type { ExportView } from '@/components/SeatingPlanGenerator/ExportToolPanel';
import { usePlanUsagePrompt } from '@/hooks/plan/usePlanUsagePrompt';
import type { ClassroomScene, SeatingArrangement, Student } from '@/types';
import type { CircleLayout } from '@/types/Circle';
import type { SheetContent } from './useSheetPreview';
import type { TableCardSheet } from './useTableCardSheet';

type PageOrientation = 'landscape' | 'portrait';

export interface SheetOutputsInput {
  activeClassId: string | null;
  seating: SeatingArrangement;
  classroomScene: ClassroomScene;
  students: Student[];
  previewMode: ExportView;
  /** The arrangement on the sheet: the substitute's sheet shows either. */
  sheetArrangement: Exclude<ExportView, 'substitute'>;
  /** The class's name, trimmed, for the list's and the cards' files. */
  className: string;
  sheetTitle: string;
  sheetContent: SheetContent;
  /** The preview's pages, drawn as the sheet is set now; none on failure. */
  whenDrawn: () => Promise<string[]>;
  activeOrientation: PageOrientation;
  /** The language the printed document declares. */
  lang: string;
  cardSheet: Pick<TableCardSheet, 'embeddedFontCss' | 'orientation'>;
  noteListInput: NoteListInput;
  effectiveVisibility: FeatureVisibilityFlags;
  tableOrientation: PageOrientation;
  circleOrientation: PageOrientation;
  flipView: boolean;
  frameOnTables: boolean;
  /** The circle on screen, made first where there is none yet. */
  ensureCircleLayout: () => Promise<CircleLayout | null>;
}

/**
 * What leaves the export page: print, the PDF of the arrangement on the
 * sheet, PNG and SVG. Print, the cards and the images take the pages the
 * preview draws, and wait for them;
 * a plan that leaves this way is noted as in use, a circle or a list is not.
 */
export function useSheetOutputs({
  activeClassId,
  seating,
  classroomScene,
  students,
  previewMode,
  sheetArrangement,
  className,
  sheetTitle,
  sheetContent,
  whenDrawn,
  activeOrientation,
  lang,
  cardSheet,
  noteListInput,
  effectiveVisibility,
  tableOrientation,
  circleOrientation,
  flipView,
  frameOnTables,
  ensureCircleLayout,
}: SheetOutputsInput) {
  const { t } = useTranslation('generator');
  const { exportError } = errorHandlers;

  const recordUsage = usePlanUsagePrompt(activeClassId);

  // A plan that gets printed or exported leaves the app for real classroom use,
  // which is the strongest signal that it is not just another experiment.
  const recordTablePlanExport = useCallback(() => {
    recordUsage(seating, classroomScene, 'exported');
  }, [recordUsage, seating, classroomScene]);

  // Circle exports are deliberately not recorded: the usage record tracks who
  // sat next to whom at the tables, which a circle says nothing about. Nor is
  // the note list: it is a list of names, not the plan. The substitute's
  // sheet of the table plan is the plan in use.
  const recordPreviewExport = useCallback(() => {
    if (sheetArrangement !== 'table') return;
    recordTablePlanExport();
  }, [sheetArrangement, recordTablePlanExport]);

  // "Notizliste_7b": the list's file names the class, whatever its title.
  const noteListFilename = [t('export.noteList.defaultTitle'), className]
    .filter(Boolean)
    .join('_');

  // "Tischkarten_7b", as the list's.
  const cardsFilename = [t('export.cards.view'), className]
    .filter(Boolean)
    .join('_');

  const printFilename =
    previewMode === 'list'
      ? noteListFilename
      : previewMode === 'cards'
        ? cardsFilename
        : sheetTitle ||
          (sheetArrangement === 'circle'
            ? t('export.circleDefaultFilename')
            : t('export.tableDefaultFilename'));

  const embedCardFont = cardSheet.embeddedFontCss;

  // Printing opens the browser's dialog on the preview's own sheets, one per
  // page. Where a browser cannot print from a frame (iOS) the PDF opens in a
  // tab of its own, and where that tab is blocked it is downloaded.
  const handlePrint = useCallback(async () => {
    const pages = await whenDrawn();
    if (pages.length === 0) {
      exportError(
        new Error('print-preview-unavailable'),
        t('export.errors.printPreviewUnavailable'),
      );
      return;
    }

    try {
      const { printSheets, isAppleMobile } =
        await import('@/services/export/printSheets');
      // The cards' font, its files inlined, once for every page.
      const extraFontCss =
        previewMode === 'cards' ? await embedCardFont() : undefined;
      const printed = await printSheets(pages, activeOrientation, {
        lang,
        title: printFilename,
        extraFontCss,
      });
      if (printed) {
        recordPreviewExport();
        return;
      }

      const { generatePdfBlob, openPdfForPrinting, downloadPdfBlob } =
        await import('@/services/export/pdfExportFunctions');

      const pdfBlob = await generatePdfBlob(
        pages.length > 1 ? pages : pages[0]!,
        activeOrientation,
        extraFontCss,
      );

      // iOS opens the download in its viewer, which prints; a tab would be
      // blocked this long after the tap, and the message said so needlessly.
      if (isAppleMobile()) {
        downloadPdfBlob(pdfBlob, printFilename);
        recordPreviewExport();
        return;
      }

      // Try to open in new tab - if blocked, download as fallback
      const opened = openPdfForPrinting(pdfBlob);
      recordPreviewExport();
      if (!opened) {
        downloadPdfBlob(pdfBlob, printFilename);
        showToast('info', t('export.printDownloadedInfo'));
      }
    } catch (error) {
      exportError(
        error instanceof Error ? error : new Error('print-pdf-failed'),
        t('export.errors.printPreparationFailed'),
      );
    }
  }, [
    recordPreviewExport,
    whenDrawn,
    previewMode,
    embedCardFont,
    activeOrientation,
    lang,
    printFilename,
    exportError,
    t,
  ]);

  // New PDF export handlers using the specialized functions
  const handleTablePdf = useCallback(async () => {
    try {
      const { exportTableLayoutToPdf } =
        await import('@/services/export/pdfExportFunctions');
      await exportTableLayoutToPdf(classroomScene, seating, sheetTitle, {
        ...sheetContent,
        allStudents: students,
        featureVisibility: effectiveVisibility,
        orientation: tableOrientation,
        flipped: flipView,
        frameOnTables,
      });
      recordTablePlanExport();
    } catch (error) {
      exportError(error as Error, t('export.errors.tablePdfFailed'));
    }
  }, [
    classroomScene,
    seating,
    sheetTitle,
    sheetContent,
    students,
    effectiveVisibility,
    tableOrientation,
    flipView,
    frameOnTables,
    recordTablePlanExport,
    exportError,
    t,
  ]);

  const handleCirclePdf = useCallback(async () => {
    const layout = await ensureCircleLayout();
    if (!layout) return;
    try {
      const { exportCircleLayoutToPdf } =
        await import('@/services/export/pdfExportFunctions');
      await exportCircleLayoutToPdf(layout, sheetTitle, {
        ...sheetContent,
        orientation: circleOrientation,
      });
    } catch (error) {
      exportError(error as Error, t('export.errors.circlePdfFailed'));
    }
  }, [
    ensureCircleLayout,
    sheetTitle,
    sheetContent,
    circleOrientation,
    exportError,
    t,
  ]);

  const handleNoteListPdf = useCallback(async () => {
    try {
      const { exportNoteListToPdf } =
        await import('@/services/export/pdfExportFunctions');
      await exportNoteListToPdf(noteListInput, noteListFilename);
    } catch (error) {
      exportError(error as Error, t('export.noteList.errors.pdfFailed'));
    }
  }, [noteListInput, noteListFilename, exportError, t]);

  // The cards as the preview drew them, page for page.
  const handleCardsPdf = useCallback(async () => {
    const pages = await whenDrawn();
    if (pages.length === 0) {
      exportError(
        new Error('cards-preview-unavailable'),
        t('export.errors.printPreviewUnavailable'),
      );
      return;
    }
    try {
      const { exportTableCardsToPdf } =
        await import('@/services/export/pdfExportFunctions');
      await exportTableCardsToPdf(
        pages,
        cardsFilename,
        cardSheet.orientation,
        await embedCardFont(),
      );
    } catch (error) {
      exportError(error as Error, t('export.cards.errors.pdfFailed'));
    }
  }, [
    whenDrawn,
    cardsFilename,
    cardSheet.orientation,
    embedCardFont,
    exportError,
    t,
  ]);

  // Image exports reuse the rendered preview markup (WYSIWYG) instead of
  // re-rendering, so they always match what the user is looking at.
  const imageExportBaseName =
    sheetTitle.trim() ||
    (sheetArrangement === 'circle' ? t('mode.circle') : t('mode.table'));
  const imageOrientation =
    sheetArrangement === 'circle' ? circleOrientation : tableOrientation;

  const requirePreviewSvg = useCallback(async (): Promise<string | null> => {
    const [svg] = await whenDrawn();
    if (svg) {
      return svg;
    }
    exportError(
      new Error('image-preview-unavailable'),
      t('export.errors.imagePreviewUnavailable'),
    );
    return null;
  }, [whenDrawn, exportError, t]);

  const handlePngExport = useCallback(async () => {
    const svg = await requirePreviewSvg();
    if (!svg) return;
    try {
      const { exportSvgAsPng } =
        await import('@/utils/export/imageExportFunctions');
      await exportSvgAsPng(svg, imageExportBaseName, imageOrientation);
      recordPreviewExport();
    } catch (error) {
      exportError(error as Error, t('export.errors.pngFailed'));
    }
  }, [
    requirePreviewSvg,
    imageExportBaseName,
    imageOrientation,
    recordPreviewExport,
    exportError,
    t,
  ]);

  const handleSvgExport = useCallback(async () => {
    const svg = await requirePreviewSvg();
    if (!svg) return;
    try {
      const { exportSvgAsFile } =
        await import('@/utils/export/imageExportFunctions');
      await exportSvgAsFile(svg, imageExportBaseName);
      recordPreviewExport();
    } catch (error) {
      exportError(error as Error, t('export.errors.svgFailed'));
    }
  }, [
    requirePreviewSvg,
    imageExportBaseName,
    recordPreviewExport,
    exportError,
    t,
  ]);

  // The toolbar has one PDF entry: the file of the arrangement on the sheet.
  const handlePdf = useCallback(() => {
    if (previewMode === 'list') {
      void handleNoteListPdf();
      return;
    }
    if (previewMode === 'cards') {
      void handleCardsPdf();
      return;
    }
    if (sheetArrangement === 'circle') {
      void handleCirclePdf();
      return;
    }
    void handleTablePdf();
  }, [
    previewMode,
    sheetArrangement,
    handleNoteListPdf,
    handleCardsPdf,
    handleCirclePdf,
    handleTablePdf,
  ]);

  return { handlePrint, handlePdf, handlePngExport, handleSvgExport };
}
