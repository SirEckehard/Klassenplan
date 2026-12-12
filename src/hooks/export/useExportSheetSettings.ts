// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useCallback, useEffect, useMemo } from 'react';
import { LEGACY_EXPORT_KEYS, LOCAL_STORAGE_KEYS } from '@/utils';
import type { DataFamily, NameDisplayMode } from '@/utils';
import { BADGE_FAMILY_ORDER } from '@/utils/ui/seatBadges';
import {
  DEFAULT_FEATURE_VISIBILITY,
  type FeatureVisibilityFlags,
} from '@/utils/ui';
import { NAME_DISPLAY_MODES } from '@/components/SeatingPlanGenerator/canvas/nameDisplayGroup';
import {
  DEFAULT_NOTE_LIST_SETTINGS,
  normalizeNoteListSettings,
  type NoteListSettings,
} from '@/utils/ui/noteList';
import {
  DEFAULT_SUBSTITUTE_SETTINGS,
  normalizeSubstituteSettings,
  type SubstituteSheetSettings,
} from '@/utils/ui/substituteSheet';
import type { ClassroomFeatureType, PhotoDisplayMode } from '@/types';
import usePersistentState from '@/hooks/usePersistentState';

type PageOrientation = 'landscape' | 'portrait';

/**
 * Read a value persisted by the editor (via {@link usePersistentState}) so the
 * export page can seed its own defaults from the live editor settings (WYSIWYG).
 * One-way seed: once the user changes an export control its own `export.*` key
 * takes over.
 */
function readPersisted<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Read the pre-split page orientation, if one is still stored.
 *
 * `export.pageOrientation` held a single value for both seating modes before it
 * became one key per mode. It is read as a *default* for the new keys rather
 * than copied over in an effect: `usePersistentState` writes its own default to
 * localStorage on mount, so by the time any effect runs the new keys always
 * exist and a migration could no longer tell a stored preference from a
 * default.
 */
function readLegacyOrientation(): PageOrientation | null {
  const stored = readPersisted<PageOrientation | null>(
    LEGACY_EXPORT_KEYS.pageOrientation,
    null,
  );
  return stored === 'portrait' || stored === 'landscape' ? stored : null;
}

/**
 * What the export page's sheets carry, stored across visits: the switches of
 * the teacher's own sheet, seeded once from the editor's, the page
 * orientations, the note list's and the substitute's sheet's settings, and
 * the badge families the printout leaves out. What belongs to one sheet only
 * — its title, the substitute's day and note — stays with the page.
 */
export function useExportSheetSettings() {
  // Persisted like every other display option on this page: a teacher who
  // never wants needs or connection lines on the printout should not have to
  // switch them off again on each visit.
  const [showNeeds, setShowNeeds] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowNeeds,
    true,
  );
  const [showConnections, setShowConnections] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowConnections,
    true,
  );
  // The sheet's own room elements, seeded once from the editor's like the
  // names and photos below; a switch here never reaches the editor's plan.
  const [featureVisibility, setFeatureVisibility] =
    usePersistentState<FeatureVisibilityFlags>(
      LOCAL_STORAGE_KEYS.exportFeatureVisibility,
      readPersisted<FeatureVisibilityFlags>(
        LOCAL_STORAGE_KEYS.featureVisibility,
        DEFAULT_FEATURE_VISIBILITY,
      ),
    );
  const setFeatureVisible = useCallback(
    (type: ClassroomFeatureType, visible: boolean) =>
      setFeatureVisibility((current) => ({ ...current, [type]: visible })),
    [setFeatureVisibility],
  );
  const [tableOrientation, setTableOrientation] =
    usePersistentState<PageOrientation>(
      LOCAL_STORAGE_KEYS.exportTableOrientation,
      readLegacyOrientation() ?? 'portrait',
    );
  const [circleOrientation, setCircleOrientation] =
    usePersistentState<PageOrientation>(
      LOCAL_STORAGE_KEYS.exportCircleOrientation,
      readLegacyOrientation() ?? 'landscape',
    );
  // Uniform name rule for the whole sheet. Replaces the former on/off "full
  // names" switch: the default truncation shortens only the names that do not
  // fit, so one plan mixed full names and abbreviations. Seeded from the old
  // boolean key so an existing preference is not silently dropped.
  const [nameDisplay, setNameDisplay] = usePersistentState<NameDisplayMode>(
    LOCAL_STORAGE_KEYS.exportNameDisplay,
    readPersisted<boolean>(LEGACY_EXPORT_KEYS.showFullNames, false)
      ? 'full'
      : readPersisted<NameDisplayMode>(
          LOCAL_STORAGE_KEYS.nameDisplay,
          'firstNameInitial',
        ),
  );
  const effectiveNameDisplay: NameDisplayMode = NAME_DISPLAY_MODES.includes(
    nameDisplay,
  )
    ? nameDisplay
    : 'firstNameInitial';
  // WYSIWYG: seed photo visibility/density defaults from the live editor state.
  const [showPhotos, setShowPhotos] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowPhotos,
    readPersisted<PhotoDisplayMode>(
      LOCAL_STORAGE_KEYS.photoDisplayMode,
      'hover',
    ) !== 'off',
  );
  const [showClassInfo, setShowClassInfo] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowClassInfo,
    true,
  );
  const [showLegend, setShowLegend] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowLegend,
    false,
  );
  // The gender tint on the seats (decision 0020). A plan that hangs on the
  // classroom wall need not be a map of who is a boy and who a girl.
  const [showGenderColors, setShowGenderColors] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportShowGenderColors,
    true,
  );
  // Table export only: rotates the classroom 180° with upright names, for a
  // sheet that is read from the opposite side of the room (e.g. a teacher's
  // desk at the back) without turning the page and its header upside down.
  const [flipView, setFlipView] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportFlipView,
    false,
  );

  // Table export only: frame the sheet on the tables, as the projection does,
  // or show the whole room with its outline.
  const [frameOnTables, setFrameOnTables] = usePersistentState<boolean>(
    LOCAL_STORAGE_KEYS.exportFrameOnTables,
    true,
  );

  // The note list keeps its settings in one object; a stored value is read
  // field by field, so a setting added later starts at its default.
  const [storedNoteList, setStoredNoteList] = usePersistentState<
    Partial<NoteListSettings>
  >(LOCAL_STORAGE_KEYS.exportNoteList, DEFAULT_NOTE_LIST_SETTINGS);
  const noteListSettings = useMemo(
    () => normalizeNoteListSettings(storedNoteList),
    [storedNoteList],
  );
  const updateNoteList = useCallback(
    (patch: Partial<NoteListSettings>) =>
      setStoredNoteList((current) => ({
        ...normalizeNoteListSettings(current),
        ...patch,
      })),
    [setStoredNoteList],
  );

  // The substitute's sheet (decision 0034) keeps its own settings in one
  // object, apart from the teacher's own sheet. What belongs to this one
  // sheet — the arrangement, the day, the note, the title — lasts as long as
  // the page and is never stored.
  const [storedSubstitute, setStoredSubstitute] = usePersistentState<
    Partial<SubstituteSheetSettings>
  >(LOCAL_STORAGE_KEYS.exportSubstitute, DEFAULT_SUBSTITUTE_SETTINGS);
  const substituteSettings = useMemo(
    () => normalizeSubstituteSettings(storedSubstitute),
    [storedSubstitute],
  );
  const updateSubstitute = useCallback(
    (patch: Partial<SubstituteSheetSettings>) =>
      setStoredSubstitute((current) => ({
        ...normalizeSubstituteSettings(current),
        ...patch,
      })),
    [setStoredSubstitute],
  );
  // Badge families the printout leaves out. A plan that hangs on the wall
  // may show who wants to sit where, but not who is restless.
  const [storedHiddenFamilies, setHiddenFamilies] = usePersistentState<
    DataFamily[]
  >(LOCAL_STORAGE_KEYS.exportHiddenBadgeFamilies, []);
  const hiddenBadgeFamilies = useMemo(
    () =>
      BADGE_FAMILY_ORDER.filter(
        (family) =>
          Array.isArray(storedHiddenFamilies) &&
          storedHiddenFamilies.includes(family),
      ),
    [storedHiddenFamilies],
  );
  const handleToggleBadgeFamily = useCallback(
    (family: DataFamily, visible: boolean) =>
      setHiddenFamilies((current) => {
        const rest = (Array.isArray(current) ? current : []).filter(
          (entry) => entry !== family,
        );
        return visible ? rest : [...rest, family];
      }),
    [setHiddenFamilies],
  );

  const handleToggleConnections = useCallback(
    (checked: boolean) => setShowConnections(() => checked),
    [setShowConnections],
  );
  const handleToggleNeeds = useCallback(
    (checked: boolean) => setShowNeeds(() => checked),
    [setShowNeeds],
  );
  const handleTogglePhotos = useCallback(
    (checked: boolean) => setShowPhotos(() => checked),
    [setShowPhotos],
  );
  const handleToggleClassInfo = useCallback(
    (checked: boolean) => setShowClassInfo(() => checked),
    [setShowClassInfo],
  );
  const handleToggleLegend = useCallback(
    (checked: boolean) => setShowLegend(() => checked),
    [setShowLegend],
  );
  const handleToggleGenderColors = useCallback(
    (checked: boolean) => setShowGenderColors(() => checked),
    [setShowGenderColors],
  );
  const handleToggleFlipView = useCallback(
    (checked: boolean) => setFlipView(() => checked),
    [setFlipView],
  );
  const handleToggleFrameOnTables = useCallback(
    (checked: boolean) => setFrameOnTables(() => checked),
    [setFrameOnTables],
  );

  // The seeding above has already consumed the value, so the only thing left is
  // to retire the key.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    try {
      window.localStorage.removeItem(LEGACY_EXPORT_KEYS.pageOrientation);
    } catch {
      // A storage that refuses writes is not worth failing the page over.
    }
  }, []);

  return {
    showNeeds,
    showConnections,
    featureVisibility,
    setFeatureVisible,
    tableOrientation,
    setTableOrientation,
    circleOrientation,
    setCircleOrientation,
    effectiveNameDisplay,
    setNameDisplay,
    showPhotos,
    showClassInfo,
    showLegend,
    showGenderColors,
    flipView,
    frameOnTables,
    noteListSettings,
    updateNoteList,
    substituteSettings,
    updateSubstitute,
    hiddenBadgeFamilies,
    handleToggleBadgeFamily,
    handleToggleConnections,
    handleToggleNeeds,
    handleTogglePhotos,
    handleToggleClassInfo,
    handleToggleLegend,
    handleToggleGenderColors,
    handleToggleFlipView,
    handleToggleFrameOnTables,
  };
}
