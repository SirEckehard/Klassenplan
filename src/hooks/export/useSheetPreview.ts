// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataFamily, NameDisplayMode } from '@/utils';
import { logError } from '@/utils';
import {
  isChunkLoadError,
  reportChunkLoadFailure,
} from '@/utils/performance/chunkLoad';
import type { FeatureVisibilityFlags } from '@/utils/ui';
import type { NoteListSettings } from '@/utils/ui/noteList';
import type { SheetNotes } from '@/utils/ui/substituteSheet';
import {
  renderCircleSvg,
  renderNoteListSvgPages,
  renderSceneSvg,
  renderTableCardSvgPages,
  type ExportClassMetadata,
} from '@/services/export/sceneRenderer';
import { buildPhotoDataUrlMap } from '@/services/export/pdfExportFunctions';
import {
  buildPreviewDocument,
  type PreviewDocumentInput,
} from '@/services/export/previewDocument';
import type { NoteListInput } from '@/components/scene/NoteListSheet';
import type { ExportView } from '@/components/SeatingPlanGenerator/ExportToolPanel';
import type { ClassroomScene, SeatingArrangement, Student } from '@/types';
import type { CircleLayout } from '@/types/Circle';
import type { TableCardSheet } from './useTableCardSheet';

type PageOrientation = 'landscape' | 'portrait';

/** How long the print and the files wait for a drawing, its fonts included. */
const DRAW_TIMEOUT_MS = 15_000;

/**
 * What the plan's or the circle's sheet carries besides the arrangement — the
 * ordinary sheet's switches, or the substitute's sheet's fixed set (decision
 * 0034). The preview, the PDF and the images read this one object.
 */
export type SheetContent = {
  showSpecialNeeds: boolean;
  showGenderColors: boolean;
  showLegend: boolean;
  showConnections: boolean;
  nameDisplay: NameDisplayMode;
  showPhotos: boolean;
  classMetadata?: ExportClassMetadata;
  hiddenBadgeFamilies?: readonly DataFamily[];
  metadataLines?: readonly string[];
  dateLabel?: string;
  notes?: SheetNotes;
};

export interface SheetPreviewInput {
  previewMode: ExportView;
  /** The arrangement on the sheet: the substitute's sheet shows either. */
  sheetArrangement: Exclude<ExportView, 'substitute'>;
  circleLayout: CircleLayout | null;
  seating: SeatingArrangement;
  classroomScene: ClassroomScene;
  sheetTitle: string;
  sheetContent: SheetContent;
  students: Student[];
  /** The room elements the sheet shows, of those the room has. */
  effectiveVisibility: FeatureVisibilityFlags;
  circleOrientation: PageOrientation;
  tableOrientation: PageOrientation;
  flipView: boolean;
  frameOnTables: boolean;
  noteListInput: NoteListInput;
  noteListSettings: NoteListSettings;
  cardInput: TableCardSheet['input'];
  cardsShowPhoto: boolean;
  /** What the preview's document carries besides the pages. */
  document: Omit<PreviewDocumentInput, 'pages'>;
}

/**
 * The export page's preview: the sheet drawn as SVG pages, a moment after
 * what it shows last changed, and put into the frame as one document.
 * `isGenerating` holds while a drawing is under way; the print and the files
 * take the pages from `whenDrawn`, which waits for the sheet as it is set now.
 */
export function useSheetPreview({
  previewMode,
  sheetArrangement,
  circleLayout,
  seating,
  classroomScene,
  sheetTitle,
  sheetContent,
  students,
  effectiveVisibility,
  circleOrientation,
  tableOrientation,
  flipView,
  frameOnTables,
  noteListInput,
  noteListSettings,
  cardInput,
  cardsShowPhoto,
  document,
}: SheetPreviewInput) {
  // One SVG document per page: the plan and the circle are one page, the
  // note list may run to several.
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { orientation, lang, title, extraFontCss } = document;
  const previewDocument = useMemo(
    () =>
      buildPreviewDocument({
        orientation,
        pages: previewPages,
        lang,
        title,
        extraFontCss,
      }),
    [orientation, previewPages, lang, title, extraFontCss],
  );

  const [isGenerating, setIsGenerating] = useState(true);

  // The pages of the sheet as it is set now, null while they are being drawn.
  // What is on screen until then is the sheet before: a click right after
  // switching to the substitute's sheet printed the plan with its attributes.
  const drawnRef = useRef<string[] | null>(null);
  const waitersRef = useRef(new Set<(pages: string[]) => void>());
  const whenDrawn = useCallback((): Promise<string[]> => {
    if (drawnRef.current) return Promise.resolve(drawnRef.current);
    return new Promise((resolve) => {
      const waiters = waitersRef.current;
      const done = (pages: string[]) => {
        window.clearTimeout(timeoutId);
        waiters.delete(done);
        resolve(pages);
      };
      const timeoutId = window.setTimeout(() => done([]), DRAW_TIMEOUT_MS);
      waiters.add(done);
    });
  }, []);

  useEffect(() => {
    let isCancelled = false;
    drawnRef.current = null;

    const finish = (pages: string[]) => {
      drawnRef.current = pages;
      for (const done of [...waitersRef.current]) done(pages);
      setIsGenerating(false);
    };

    const updatePreview = async () => {
      setIsGenerating(true);
      // Yield to main thread to allow UI updates (loading state) to render
      await new Promise((resolve) => setTimeout(resolve, 0));

      if (isCancelled) return;

      try {
        if (previewMode === 'cards') {
          // Drawn once the font is measured; until then the sheet waits.
          if (!cardInput) return;
          const pages = await renderTableCardSvgPages({
            ...cardInput,
            photoDataUrls: cardsShowPhoto
              ? await buildPhotoDataUrlMap(students)
              : undefined,
          });
          if (!isCancelled) {
            setPreviewPages(pages);
            finish(pages);
          }
          return;
        }

        if (previewMode === 'list') {
          const pages = await renderNoteListSvgPages({
            ...noteListInput,
            photoDataUrls: noteListSettings.showPhotos
              ? await buildPhotoDataUrlMap(students)
              : undefined,
          });
          if (!isCancelled) {
            setPreviewPages(pages);
            finish(pages);
          }
          return;
        }

        if (sheetArrangement === 'circle' && circleLayout) {
          const circlePhotoUrls = await buildPhotoDataUrlMap(
            circleLayout.students
              .map((entry) => entry.student)
              .filter((student): student is Student => Boolean(student)),
          );
          const svg = await renderCircleSvg(circleLayout, sheetTitle, {
            showSpecialNeeds: sheetContent.showSpecialNeeds,
            showConnections: sheetContent.showConnections,
            orientation: circleOrientation,
            nameDisplay: sheetContent.nameDisplay,
            classMetadata: sheetContent.classMetadata,
            photoDataUrls: circlePhotoUrls,
            photoDisplayMode: sheetContent.showPhotos ? 'all' : 'off',
            showLegend: sheetContent.showLegend,
            showGenderColors: sheetContent.showGenderColors,
            hiddenBadgeFamilies: sheetContent.hiddenBadgeFamilies,
            metadataLines: sheetContent.metadataLines,
            dateLabel: sheetContent.dateLabel,
            notes: sheetContent.notes,
          });
          if (!isCancelled) {
            setPreviewPages([svg]);
            finish([svg]);
          }
          return;
        }

        const photoDataUrls = await buildPhotoDataUrlMap(students);
        const svg = await renderSceneSvg(classroomScene, seating, sheetTitle, {
          allStudents: students,
          photoDataUrls,
          showSpecialNeeds: sheetContent.showSpecialNeeds,
          featureVisibility: effectiveVisibility,
          lockSeatLabelOrientation: true,
          orientation: tableOrientation,
          flipped: flipView,
          frameOnTables,
          nameDisplay: sheetContent.nameDisplay,
          photoDisplayMode: sheetContent.showPhotos ? 'all' : 'off',
          showLegend: sheetContent.showLegend,
          showGenderColors: sheetContent.showGenderColors,
          classMetadata: sheetContent.classMetadata,
          hiddenBadgeFamilies: sheetContent.hiddenBadgeFamilies,
          metadataLines: sheetContent.metadataLines,
          dateLabel: sheetContent.dateLabel,
          notes: sheetContent.notes,
        });
        if (!isCancelled) {
          setPreviewPages([svg]);
          finish([svg]);
        }
      } catch (error) {
        if (!isCancelled) {
          logError(
            'Export preview rendering failed',
            { error, previewMode },
            'ExportPage',
          );
          // The renderer is fetched on demand; offline, without a service
          // worker, the sheet would stay blank without a word.
          if (isChunkLoadError(error)) {
            reportChunkLoadFailure(error, 'ExportPage');
          }
          finish([]);
        }
      }
    };

    // Debounce the update to avoid blocking on rapid changes
    const timeoutId = window.setTimeout(updatePreview, 100);

    return () => {
      isCancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [
    previewMode,
    sheetArrangement,
    circleLayout,
    seating,
    classroomScene,
    sheetTitle,
    sheetContent,
    students,
    effectiveVisibility,
    circleOrientation,
    tableOrientation,
    flipView,
    frameOnTables,
    noteListInput,
    noteListSettings.showPhotos,
    cardInput,
    cardsShowPhoto,
  ]);

  useEffect(() => {
    if (iframeRef.current) {
      iframeRef.current.srcdoc = previewDocument;
    }
  }, [previewDocument]);

  return { previewPages, whenDrawn, isGenerating, iframeRef };
}
