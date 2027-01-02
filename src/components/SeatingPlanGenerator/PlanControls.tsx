// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useEffect, useRef, lazy, Suspense } from 'react';
import SectionErrorBoundary from '@/components/errors/SectionErrorBoundary';
import StudentListErrorFallback from '@/components/errors/StudentListErrorFallback';
import SeatingPlanErrorFallback from '@/components/errors/SeatingPlanErrorFallback';
import StudentListSkeleton from '@/components/ui/feedback/StudentListSkeleton';
import CanvasSkeleton from '@/components/ui/feedback/CanvasSkeleton';
import ClassLoadErrorStage from '@/components/errors/ClassLoadErrorStage';
import { useClassLoadFailed } from '@/hooks/persistence/classLoadStatus';
import {
  useSeatingPlanState,
  useSeatingPlanActions,
} from '@/contexts/SeatingPlanContext';
import { prefetchGeneratorSteps } from '@/utils/performance/generatorPrefetch';
import { isFormElementFocused, isSilencedCharacterKey } from '@/utils';
import { isAnyDialogOpen } from '@/hooks/ui/useDialogLayer';
import { useLayerFade } from '@/hooks/ui/useLayerFade';

// Lazy load large components for better initial bundle size
const StudentInput = lazy(() => import('@/components/StudentInput'));
const EnhancedSeatingPlanView = lazy(
  () => import('@/components/SeatingPlanGenerator/EnhancedSeatingPlanView'),
);

export default function PlanControls() {
  const {
    step,
    activeClass,
    activeRoomId,
    students,
    classroomScene,
    currentSeating,
    mixSettings,
    planName,
    autoMixing,
    autoMixError,
    seatingHistory,
    planUsage,
    planUsageSince,
    planUsageManual,
    lastStatistics,
    showStatisticsBadge,
    seatingMode,
    hasPendingStudentUpdates,
    statisticsHighlight,
    reloadGeneration,
  } = useSeatingPlanState();

  const {
    handleStepChange,
    addStudent,
    addBulkPlaceholderStudents,
    removeStudents,
    updateStudent,
    updateStudents,
    importCsv,
    downloadStudentsCsv,
    updateClassroomScene,
    generateSeatingPlan,
    setMixSettings,
    moveStudent,
    removeTables,
    handleSaveSeatingPlan: saveSeatingPlan,
    isSeatLocked,
    toggleLock,
    saveTemplate,
    updateTemplate,
    loadTemplate,
    deleteTemplate,
    renameTemplate,
    onMix,
    setShowStatisticsBadge,
    setSeatingMode,
    acknowledgeStudentUpdates,
    setStatisticsHighlight,
    setStatisticsHighlightMode,
    clearStatisticsHighlight,
  } = useSeatingPlanActions();
  useEffect(() => {
    prefetchGeneratorSteps(step);
  }, [step]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (isFormElementFocused()) return;
      // A dialog owns the keyboard while it is up; switching the layer
      // underneath it would leave the dialog explaining the wrong view.
      if (isAnyDialogOpen()) return;

      // Alt + arrows step through the layers in order …
      if (event.altKey) {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          const nextStep = Math.min(step + 1, 3);
          if (nextStep !== step) {
            void handleStepChange(nextStep);
          }
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          const previousStep = Math.max(step - 1, 1);
          if (previousStep !== step) {
            void handleStepChange(previousStep);
          }
        }
        return;
      }

      // … and 1/2/3 jump straight to one. Bare digits only: Ctrl/Cmd+1 belongs
      // to the browser's tab switching. Character keys can be switched off
      // (WCAG 2.1.4).
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isSilencedCharacterKey(event)) return;
      const target = Number(event.key);
      if (Number.isInteger(target) && target >= 1 && target <= 3) {
        event.preventDefault();
        if (target !== step) {
          void handleStepChange(target);
        }
      }
    };

    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  }, [handleStepChange, step]);
  const seatingViewProps = {
    currentSeating,
    generateSeatingPlan,
    settings: mixSettings,
    setMixSettings,
    classroomScene,
    students,
    studentsCount: students.length,
    moveStudent,
    removeTables,
    planName,
    saveSeatingPlan,
    autoMixing,
    autoMixError,
    isSeatLocked,
    toggleLock,
    onMix,
    saveTemplate,
    updateTemplate,
    loadTemplate,
    deleteTemplate,
    renameTemplate,
    updateClassroomScene,
    lastStatistics,
    onCloseStatistics: () => setShowStatisticsBadge(false),
    onOpenStatistics: () => setShowStatisticsBadge(true),
    showStatisticsBadge,
    seatingMode,
    onModeChange: setSeatingMode,
    hasPendingStudentUpdates,
    onAcknowledgeStudentUpdates: acknowledgeStudentUpdates,
    statisticsHighlight,
    setStatisticsHighlight,
    setStatisticsHighlightMode,
    clearStatisticsHighlight,
    seatingHistory,
    planUsage,
    planUsageSince,
    planUsageManual,
  };
  // The room and plan views start afresh when another class or another room
  // opens, or the open class was replaced from outside (a backup, another
  // window): their undo history, selection and canvas belong to what they
  // were made for, and an undo must never bring another room or plan back.
  // Another layer fades in rather than standing there at once.
  const layerRef = useRef<HTMLDivElement | null>(null);
  useLayerFade(layerRef, step);
  const classViewKey = `${activeClass.id ?? 'no-class'}:${activeRoomId ?? 'no-room'}:${reloadGeneration}`;
  const studentBoundaryResetKeys: ReadonlyArray<number> = [students.length];
  const layoutBoundaryResetKeys: ReadonlyArray<number> = [
    classroomScene.tables.length,
    students.length,
    step,
  ];
  const planBoundaryResetKeys: ReadonlyArray<number> = [
    currentSeating.length,
    students.length,
    step,
  ];

  const classLoadFailed = useClassLoadFailed();
  if (classLoadFailed) return <ClassLoadErrorStage />;

  return (
    <div ref={layerRef} className="flex flex-1 flex-col lg:min-h-0">
      {step === 1 && (
        <Suspense fallback={<StudentListSkeleton />}>
          <SectionErrorBoundary
            name="StudentInputBoundary"
            resetKeys={studentBoundaryResetKeys}
            fallback={({ error, reset }) => (
              <StudentListErrorFallback error={error} onRetry={reset} />
            )}
          >
            <StudentInput
              students={students}
              addStudent={addStudent}
              addBulkPlaceholderStudents={addBulkPlaceholderStudents}
              removeStudents={removeStudents}
              updateStudent={updateStudent}
              updateStudents={updateStudents}
              importCsv={importCsv}
              downloadStudentsCsv={downloadStudentsCsv}
              mixSettings={mixSettings}
            />
          </SectionErrorBoundary>
        </Suspense>
      )}
      {step === 2 && (
        <Suspense fallback={<CanvasSkeleton />}>
          <SectionErrorBoundary
            name="LayoutEditorBoundary"
            resetKeys={layoutBoundaryResetKeys}
            fallback={({ error, reset }) => (
              <SeatingPlanErrorFallback
                error={error}
                onRetry={reset}
                variant="layout"
              />
            )}
          >
            <EnhancedSeatingPlanView
              key={classViewKey}
              {...seatingViewProps}
              step={2}
            />
          </SectionErrorBoundary>
        </Suspense>
      )}
      {step === 3 && (
        <Suspense fallback={<CanvasSkeleton />}>
          <SectionErrorBoundary
            name="SeatingPlanViewBoundary"
            resetKeys={planBoundaryResetKeys}
            fallback={({ error, reset }) => (
              <SeatingPlanErrorFallback
                error={error}
                onRetry={reset}
                variant="plan"
              />
            )}
          >
            <EnhancedSeatingPlanView
              key={classViewKey}
              {...seatingViewProps}
              step={3}
            />
          </SectionErrorBoundary>
        </Suspense>
      )}
    </div>
  );
}
