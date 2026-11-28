// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useTranslation } from 'react-i18next';
import { SkeletonLine, SkeletonCircle } from './SkeletonLoader';
import { LAYER_LOADING_ATTRIBUTE } from '@/components/onboarding/tours';
import { useLayerArrivalNote } from './useLayerArrivalNote';

/**
 * Skeleton placeholder for the student list (Step 1).
 * Mimics the layout of StudentList component during loading.
 */
export default function StudentListSkeleton() {
  useLayerArrivalNote();
  const { t } = useTranslation('common');

  return (
    <div
      className="card-surface p-6"
      // A named placeholder needs a role to carry the name; an indeterminate
      // progress bar is what it is, and its boxes are decoration (axe:
      // aria-prohibited-attr, review of 2026-11-28).
      role="progressbar"
      aria-label={t('loading.studentList')}
      aria-busy="true"
      {...{ [LAYER_LOADING_ATTRIBUTE]: '' }}
    >
      {/* Header skeleton */}
      <div className="mb-6 flex items-center justify-between">
        <SkeletonLine width="10rem" />
        <div className="flex gap-2">
          <SkeletonCircle size="2.5rem" />
          <SkeletonCircle size="2.5rem" />
        </div>
      </div>

      {/* Student row skeletons */}
      <div className="flex flex-col gap-3">
        {Array.from({ length: 8 }).map((_, index) => (
          <div
            key={index}
            className="flex items-center gap-4 rounded-lg bg-(--surface-sunken) p-3"
          >
            <SkeletonCircle size="2rem" />
            <SkeletonLine width="40%" />
            <div className="ml-auto flex gap-2">
              <SkeletonCircle size="1.5rem" />
              <SkeletonCircle size="1.5rem" />
              <SkeletonCircle size="1.5rem" />
            </div>
          </div>
        ))}
      </div>

      {/* Action buttons skeleton */}
      <div className="mt-6 flex justify-end gap-3">
        <SkeletonLine width="8rem" className="h-10 rounded-full" />
        <SkeletonLine width="8rem" className="h-10 rounded-full" />
      </div>
    </div>
  );
}
