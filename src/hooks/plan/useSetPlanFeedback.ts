// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * Says how a plan in use went, or takes it back (decision 0054), for one
 * class. The store tells every holder of the class's records, so the plan
 * layer, "Bibliothek" and the mixing read the change alike.
 *
 * Unlike a usage signal, which is logged and let go when it is lost, this is
 * an answer the teacher gave: one that could not be kept says so (review of
 * 2026-11-28, N47).
 */
import { useCallback } from 'react';
import type { ClassroomScene, PlanFeedback, SeatingArrangement } from '@/types';
import { logError, showToast } from '@/utils';
import { setPlanFeedback } from '@/repositories/planUsageStore';

const LOG_SOURCE = 'useSetPlanFeedback';

/**
 * @param classId The class the plans belong to
 * @returns Keeps feedback on a plan's arrangement in its room, or takes it
 *   back with `null`; `at` dates a record it creates (ISO 8601). Resolves
 *   whether it was kept, never rejects.
 */
export function useSetPlanFeedback(
  classId: string | null,
): (
  seating: SeatingArrangement,
  scene: ClassroomScene,
  feedback: PlanFeedback | null,
  at: string,
) => Promise<boolean> {
  return useCallback(
    (seating, scene, feedback, at) =>
      setPlanFeedback(classId, seating, scene, feedback, at)
        .catch((error: unknown) => {
          logError(
            'Failed to keep how a plan went',
            { error, rating: feedback?.rating ?? null },
            LOG_SOURCE,
          );
          return false;
        })
        .then((kept) => {
          if (!kept) showToast('error', 'toast:errors.storage');
          return kept;
        }),
    [classId],
  );
}
