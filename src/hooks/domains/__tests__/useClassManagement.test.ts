// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { ClassRecord } from '@/types';
import type { ISeatingPlanRepository } from '@/repositories';
import { ResultHelpers } from '@/repositories/types';
import { useClassManagement } from '../useClassManagement';
import { showToast, TOAST_MESSAGES } from '@/utils/ui/toast';

vi.mock('@/utils/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/ui/toast')>()),
  showToast: vi.fn(),
}));

const record = (id: string, name: string): ClassRecord => ({
  id,
  name,
  createdAt: '2026-09-01T08:00:00.000Z',
  updatedAt: '2026-09-01T08:00:00.000Z',
  students: [],
  seatingHistory: [],
  mixHistory: [],
  currentSeating: [],
  lockedPositions: {},
  mixSettings: null,
  classroomScene: null,
  circleLayout: null,
});

/**
 * Records the order of repository calls and reloads. The class id must never
 * change ahead of the class data: the only way to another class is persisting
 * the choice and reloading, which sets both together.
 */
const setup = ({ reloadFails = false } = {}) => {
  const calls: string[] = [];
  const repository = {
    setActiveClass: vi.fn(async (classId: string) => {
      calls.push(`setActiveClass:${classId}`);
      return ResultHelpers.success(record(classId, 'Klasse B'));
    }),
    createClass: vi.fn(async () => {
      calls.push('createClass');
      return ResultHelpers.success(record('class-new', 'Neue Klasse'));
    }),
    updateClassMetadata: vi.fn(async (classId: string) => {
      calls.push(`updateClassMetadata:${classId}`);
      return ResultHelpers.success({
        ...record(classId, 'Klasse A'),
        label: '2026/27',
      });
    }),
  } as unknown as ISeatingPlanRepository;
  const applyClassMetadata = vi.fn((entry: ClassRecord) => {
    calls.push(`apply:${entry.id}`);
  });
  const applyClassReload = vi.fn(async () => {
    calls.push('reload');
    if (reloadFails) throw new Error('load failed');
  });

  const { result } = renderHook(() =>
    useClassManagement({
      repository,
      classSummaries: [],
      activeClass: { id: 'class-a', name: 'Klasse A' },
      hasPendingStudentUpdates: false,
      hasUnsavedSeatingChanges: false,
      applyClassReload,
      applyClassMetadata,
    }),
  );

  return { result, repository, calls, applyClassMetadata };
};

describe('useClassManagement', () => {
  it('switches classes by persisting the choice, then reloading', async () => {
    const { result, calls } = setup();

    await act(async () => {
      await result.current.selectClass('class-b');
    });

    expect(calls).toEqual(['setActiveClass:class-b', 'reload']);
  });

  it('says so when the class cannot be loaded after switching', async () => {
    const { result, calls } = setup({ reloadFails: true });
    let switched: boolean | undefined;

    await act(async () => {
      switched = await result.current.selectClass('class-b');
    });

    expect(switched).toBe(false);
    // The class on screen stays open, so the repository goes back to it.
    expect(calls).toEqual([
      'setActiveClass:class-b',
      'reload',
      'setActiveClass:class-a',
    ]);
    expect(showToast).toHaveBeenLastCalledWith(
      'error',
      TOAST_MESSAGES.CLASS_SWITCH_ERROR,
    );
  });

  it('does nothing when the class is already open', async () => {
    const { result, calls } = setup();

    await act(async () => {
      await result.current.selectClass('class-a');
    });

    expect(calls).toEqual([]);
  });

  it('lets the reload open a class that was created as active', async () => {
    const { result, repository, calls } = setup();

    await act(async () => {
      await result.current.createClass({ name: 'Neue Klasse' });
    });

    expect(repository.createClass).toHaveBeenCalledWith(
      { name: 'Neue Klasse' },
      { activate: true },
    );
    expect(calls).toEqual(['createClass', 'reload']);
  });

  // Name, school year and notes change nothing else about a class: no reload,
  // which would also drop the undo history, and no message — the field shows
  // the change.
  it('applies a changed school year without reloading the class', async () => {
    const { result, calls, applyClassMetadata } = setup();
    let kept = false;

    await act(async () => {
      kept = await result.current.updateClassMetadata('class-a', {
        label: '2026/27',
      });
    });

    expect(kept).toBe(true);
    expect(calls).toEqual(['updateClassMetadata:class-a', 'apply:class-a']);
    expect(applyClassMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'class-a', label: '2026/27' }),
    );
  });
});
