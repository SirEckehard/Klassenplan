// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClassroomScene, SeatingArrangement } from '@/types';
import { useSetPlanFeedback } from '../useSetPlanFeedback';

const mocks = vi.hoisted(() => ({
  setPlanFeedback: vi.fn(async () => true),
  showToast: vi.fn(),
}));

vi.mock('@/repositories/planUsageStore', () => ({
  setPlanFeedback: mocks.setPlanFeedback,
}));
vi.mock('@/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils')>()),
  showToast: mocks.showToast,
}));

const seating = [] as unknown as SeatingArrangement;
const scene = { tables: [], features: [] } as unknown as ClassroomScene;

/**
 * How a plan went is an answer the teacher gave, not a signal the app
 * noticed: one that could not be kept says so (review of 2026-11-28, N47).
 */
describe('useSetPlanFeedback', () => {
  afterEach(() => {
    vi.clearAllMocks();
    mocks.setPlanFeedback.mockImplementation(async () => true);
  });

  it('resolves that it was kept, quietly', async () => {
    const { result } = renderHook(() => useSetPlanFeedback('c1'));

    await expect(result.current(seating, scene, null, 'now')).resolves.toBe(
      true,
    );
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('says so when it could not be kept', async () => {
    mocks.setPlanFeedback.mockImplementation(async () => false);
    const { result } = renderHook(() => useSetPlanFeedback('c1'));

    await expect(result.current(seating, scene, null, 'now')).resolves.toBe(
      false,
    );
    expect(mocks.showToast).toHaveBeenCalledWith(
      'error',
      'toast:errors.storage',
    );
  });

  it('says so when the store threw, and never rejects', async () => {
    mocks.setPlanFeedback.mockImplementation(async () => {
      throw new Error('broken');
    });
    const { result } = renderHook(() => useSetPlanFeedback('c1'));

    await expect(result.current(seating, scene, null, 'now')).resolves.toBe(
      false,
    );
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
  });
});
