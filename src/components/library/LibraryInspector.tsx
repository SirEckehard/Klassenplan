// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useTranslation } from 'react-i18next';
import {
  ClockCounterClockwiseIcon,
  FolderOpenIcon,
  UserIcon,
} from '@phosphor-icons/react';
import { ENTITY_ICONS } from '@/components/shell/entityIcons';
import ClassPanel from '@/components/library/inspectors/ClassPanel';
import FolderPanel from '@/components/library/inspectors/FolderPanel';
import MixPanel from '@/components/library/inspectors/MixPanel';
import NeighbourPairPanel from '@/components/library/inspectors/NeighbourPairPanel';
import NeighboursPanel from '@/components/library/inspectors/NeighboursPanel';
import PlanPanel, {
  type PlanMove,
} from '@/components/library/inspectors/PlanPanel';
import RoomPanel from '@/components/library/inspectors/RoomPanel';
import PresetPanel from '@/components/library/inspectors/PresetPanel';
import TemplatePanel from '@/components/library/inspectors/TemplatePanel';
import StudentAvatar from '@/components/students/StudentAvatar';
import type {
  LibraryEdit,
  useClassLibrary,
} from '@/hooks/library/useClassLibrary';
import type { PlanUsageRecordsReturn } from '@/hooks/plan/usePlanUsageRecords';
import type {
  ClassroomScene,
  ClassroomTemplate,
  ClassSummary,
  MixPresetWeights,
  UpdateClassMetadataPayload,
} from '@/types';
import { fullRecipeWeights, type MixRecipe, type NameProblem } from '@/utils';
import type { UsageOrigin } from '@/utils/data/planUsage';
import { presetLabel, type LibraryNode } from './libraryColumns';

type RoomNode = Extract<LibraryNode, { kind: 'room' }>;
type PlanNode = Extract<LibraryNode, { kind: 'plan' }>;

/** What the panels change, through the page: each change a step of its undo. */
export interface LibraryInspectorActions {
  commitClassMetadata: (
    classId: string,
    patch: UpdateClassMetadataPayload,
  ) => Promise<boolean>;
  requestDelete: (classId: string) => void;
  renameRoom: (node: RoomNode, name: string) => Promise<NameProblem | null>;
  saveRoomAsTemplate: (
    scene: ClassroomScene,
    name: string,
    overwriteId?: number,
  ) => Promise<boolean>;
  requestRemoval: (node: LibraryNode) => Promise<void>;
  removeEntry: (node: LibraryNode) => Promise<void>;
  roomRemovalHint: (node: RoomNode) => string | null;
  renamePlan: (node: PlanNode, name: string) => Promise<NameProblem | null>;
  movePlan: (node: PlanNode, move: PlanMove) => Promise<NameProblem | null>;
  edit: (classId: string, change: LibraryEdit) => Promise<unknown>;
  mixFits: (node: Extract<LibraryNode, { kind: 'mix' }>) => boolean;
  renamePreset: (
    preset: MixRecipe,
    name: string,
  ) => Promise<NameProblem | null>;
  savePresetFile: (preset: {
    name: string;
    weights: MixPresetWeights;
  }) => Promise<unknown>;
  changePresetWeights: (preset: MixRecipe, weights: MixPresetWeights) => void;
  restorePreset: (preset: MixRecipe) => Promise<void>;
  renameTemplate: (
    template: ClassroomTemplate,
    name: string,
  ) => Promise<NameProblem | null>;
  saveTemplateFile: (template: ClassroomTemplate) => Promise<unknown>;
}

interface LibraryInspectorProps {
  /** The chosen entry; with nothing chosen, the library as a whole. */
  current: LibraryNode | undefined;
  classes: ClassSummary[];
  /** The class the path leads through, read in full. */
  classLibrary: ReturnType<typeof useClassLibrary>['selected'];
  templates: ClassroomTemplate[];
  presets: MixRecipe[];
  usageRecords: PlanUsageRecordsReturn;
  usageOrigins: ReadonlyMap<string, UsageOrigin> | undefined;
  /** Grows when the chosen entry's name is asked for (F2, just added). */
  renameRequest: number;
  /** Grows when the chosen room is to be kept as a template (its menu). */
  templateRequest: number;
  actions: LibraryInspectorActions;
}

/**
 * The inspector of "Bibliothek": the chosen entry read and changed in its
 * panel, a folder told in a few words, the library as a whole when nothing is
 * chosen.
 */
export default function LibraryInspector({
  current,
  classes,
  classLibrary,
  templates,
  presets,
  usageRecords,
  usageOrigins,
  renameRequest: renameRequestCount,
  templateRequest,
  actions,
}: LibraryInspectorProps) {
  const { t } = useTranslation('generator');
  const presetOf = (presetId: string) =>
    presets.find((recipe) => recipe.id === presetId);
  const studentOf = (studentId: string) =>
    classLibrary?.students.find((student) => student.id === studentId);
  const studentName = (studentId: string) =>
    studentOf(studentId)?.name || t('storage.neighbors.unknownStudent');
  // Faces where the class has them; the icon tile otherwise.
  const photoMedia = (studentIds: string[]) => {
    const withPhoto = studentIds.flatMap((id) => {
      const student = studentOf(id);
      return student?.hasPhoto ? [student] : [];
    });
    if (withPhoto.length === 0) return undefined;
    return (
      <span className="flex shrink-0 -space-x-3">
        {withPhoto.map((student) => (
          <StudentAvatar key={student.id} student={student} size={40} />
        ))}
      </span>
    );
  };

  if (!current) {
    return (
      <FolderPanel
        icon={FolderOpenIcon}
        title={t('storage.historyTitle')}
        meta={[
          {
            icon: ENTITY_ICONS.class,
            label: t('library.classesCount', {
              count: classes.length,
            }),
          },
        ]}
        hint={t('library.nothingSelected')}
      />
    );
  }
  switch (current.kind) {
    case 'class':
      return classLibrary ? (
        <ClassPanel
          name={classLibrary.name}
          label={classLibrary.label}
          notes={classLibrary.notes}
          studentCount={classLibrary.students.length}
          roomCount={classLibrary.rooms.length}
          planCount={classLibrary.plans.length}
          lastUsedAt={classLibrary.lastUsedAt}
          otherNames={classes
            .filter((entry) => entry.id !== classLibrary.id)
            .map((entry) => entry.name)}
          onCommit={(patch) =>
            actions.commitClassMetadata(classLibrary.id, patch)
          }
          onDelete={() => actions.requestDelete(current.classId)}
          renameRequest={renameRequestCount}
        />
      ) : null;
    case 'room': {
      const room = classLibrary?.rooms.find(
        (entry) => entry.id === current.roomId,
      );
      if (!room || !classLibrary) return null;
      return (
        <RoomPanel
          key={room.id}
          room={room}
          otherRoomNames={classLibrary.rooms
            .filter((entry) => entry.id !== room.id)
            .map((entry) => entry.name)}
          planCount={
            classLibrary.plans.filter((plan) => plan.roomId === room.id).length
          }
          onRename={(name) => actions.renameRoom(current, name)}
          templates={templates}
          onSaveAsTemplate={(name, overwriteId) =>
            actions.saveRoomAsTemplate(room.scene, name, overwriteId)
          }
          onDelete={() =>
            void (classLibrary.plans.some((plan) => plan.roomId === room.id)
              ? actions.requestRemoval(current)
              : actions.removeEntry(current))
          }
          deleteBlockedHint={actions.roomRemovalHint(current)}
          renameRequest={renameRequestCount}
          templateRequest={templateRequest}
        />
      );
    }
    case 'plan': {
      const plan = classLibrary?.plans.find(
        (entry) => entry.id === current.planId,
      );
      if (!plan || !classLibrary) return null;
      return (
        <PlanPanel
          key={plan.id}
          plan={plan}
          records={usageRecords}
          rooms={classLibrary.rooms}
          plans={classLibrary.plans}
          students={classLibrary.students}
          experienceCounts={classLibrary.experienceCounts}
          onRename={(name) => actions.renamePlan(current, name)}
          onMove={(move: PlanMove) => actions.movePlan(current, move)}
          onDuplicate={() => {
            void actions.edit(current.classId, {
              kind: 'duplicatePlan',
              planId: plan.id,
            });
          }}
          onDelete={() => void actions.removeEntry(current)}
          renameRequest={renameRequestCount}
        />
      );
    }
    case 'mix': {
      const mix = classLibrary?.mixes.find(
        (entry) => entry.id === current.mixId,
      );
      if (!mix || !classLibrary) return null;
      return (
        <MixPanel
          key={mix.id}
          mix={mix}
          roomName={
            classLibrary.rooms.find((room) => room.id === mix.roomId)?.name
          }
          fits={actions.mixFits(current)}
          onDelete={() => void actions.removeEntry(current)}
        />
      );
    }
    case 'mixes':
      return (
        <FolderPanel
          icon={ClockCounterClockwiseIcon}
          title={t('storage.mixHistory')}
          meta={[
            {
              icon: ENTITY_ICONS.class,
              label: classLibrary?.name,
              srLabel: `${t('shell.layers.class')}:`,
            },
          ]}
          hint={t('library.mixesHint')}
        />
      );
    case 'neighbours':
      return classLibrary ? (
        <NeighboursPanel
          className={classLibrary.name}
          records={usageRecords}
          origins={usageOrigins}
        />
      ) : null;
    case 'neighbourStudent':
      return (
        <FolderPanel
          icon={UserIcon}
          title={studentName(current.studentId)}
          meta={[
            {
              icon: ENTITY_ICONS.students,
              label: t('storage.neighbors.tab'),
            },
          ]}
          media={photoMedia([current.studentId])}
          hint={t('library.neighbourStudentHint', {
            name: studentName(current.studentId),
          })}
        />
      );
    case 'neighbourPair':
      return (
        <NeighbourPairPanel
          studentId={current.studentId}
          neighbourId={current.neighbourId}
          studentName={studentName(current.studentId)}
          neighbourName={studentName(current.neighbourId)}
          planUsage={usageRecords.planUsage}
          origins={usageOrigins}
          onSetConfirmed={usageRecords.setUsageConfirmed}
          media={photoMedia([current.studentId, current.neighbourId])}
        />
      );
    case 'templates':
      return (
        <FolderPanel
          icon={ENTITY_ICONS.template}
          title={t('library.templates')}
          meta={[
            {
              icon: ENTITY_ICONS.template,
              label: t('library.templatesCount', {
                count: templates.length,
              }),
            },
          ]}
          hint={t('library.templatesHint')}
        />
      );
    case 'presets':
      return (
        <FolderPanel
          icon={ENTITY_ICONS.preset}
          title={t('library.presets')}
          meta={[
            {
              icon: ENTITY_ICONS.preset,
              label: t('library.presetsCount', {
                count: presets.length,
              }),
            },
          ]}
          hint={t('library.presetsHint')}
        />
      );
    case 'preset': {
      const preset = presetOf(current.presetId);
      if (!preset) return null;
      const name = presetLabel(preset, t);
      return (
        <PresetPanel
          key={preset.id}
          preset={preset}
          takenNames={presets
            .map((recipe) => presetLabel(recipe, t))
            .filter((other) => other !== name)}
          onRename={(next) => actions.renamePreset(preset, next)}
          onSaveFile={() =>
            void actions.savePresetFile({
              name,
              weights: fullRecipeWeights(preset.weights),
            })
          }
          onChangeWeights={(weights) =>
            actions.changePresetWeights(preset, weights)
          }
          onDelete={() => void actions.removeEntry(current)}
          onRestore={() => void actions.restorePreset(preset)}
          renameRequest={renameRequestCount}
        />
      );
    }
    case 'template': {
      const template = templates.find(
        (entry) => entry.id === current.templateId,
      );
      if (!template) return null;
      return (
        <TemplatePanel
          key={template.id}
          template={template}
          templates={templates}
          onRename={(name) => actions.renameTemplate(template, name)}
          onSaveFile={() => void actions.saveTemplateFile(template)}
          onDelete={() => void actions.removeEntry(current)}
          renameRequest={renameRequestCount}
        />
      );
    }
    default:
      return null;
  }
}
