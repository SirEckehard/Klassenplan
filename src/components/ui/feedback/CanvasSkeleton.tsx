// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { useTranslation } from 'react-i18next';
import { SkeletonLine, SkeletonCircle } from './SkeletonLoader';
import { LAYER_LOADING_ATTRIBUTE } from '@/components/onboarding/tours';
import { useLayerArrivalNote } from './useLayerArrivalNote';

/**
 * Skeleton placeholder for the canvas/layout editor (Step 2/3).
 * Mimics the classroom canvas layout during loading.
 */
export default function CanvasSkeleton() {
  useLayerArrivalNote();
  const { t } = useTranslation('common');

  return (
    <div
      className="flex flex-col gap-6 lg:flex-row"
      // A named placeholder needs a role to carry the name; an indeterminate
      // progress bar is what it is, and its boxes are decoration (axe:
      // aria-prohibited-attr, review of 2026-11-28).
      role="progressbar"
      aria-label={t('loading.canvas')}
      aria-busy="true"
      {...{ [LAYER_LOADING_ATTRIBUTE]: '' }}
    >
      {/* Sidebar skeleton */}
      <div className="card-surface w-full p-4 lg:w-72">
        <SkeletonLine width="60%" className="mb-4" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3">
              <SkeletonCircle size="2rem" />
              <SkeletonLine width="70%" />
            </div>
          ))}
        </div>
      </div>

      {/* Canvas area skeleton */}
      <div className="flex-1">
        <div className="card-surface aspect-3/2 w-full p-6">
          {/* Canvas grid simulation */}
          <div className="grid h-full grid-cols-4 grid-rows-3 gap-4">
            {Array.from({ length: 12 }).map((_, index) => (
              <div
                key={index}
                className="skeleton-base skeleton-shimmer rounded-lg"
                style={{ opacity: index % 4 === 3 ? 0 : 1 }}
              />
            ))}
          </div>
        </div>

        {/* Toolbar skeleton */}
        <div className="mt-4 flex justify-center gap-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <SkeletonCircle key={index} size="2.5rem" />
          ))}
        </div>
      </div>
    </div>
  );
}
