// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import type { ClassRecord, SavedPlan } from '@/types';
import { deepClone } from '@/utils';
import { ensureClassRooms } from '@/utils/data/classRooms';
import { normalizeSeatingHistory } from '@/utils/data/planNormalization';
import { dropMissingPartners } from '@/utils/student/partnerUtils';
import type { ActiveClassSnapshot } from './ISeatingPlanRepository';

/*
 * The open class between storage and the live state: the parts of a class
 * record a snapshot carries, read off a stored record (`snapshotOf`) and
 * written onto one (`applySnapshot`). `IndexedDBRepository` reads and writes
 * the open class through these two.
 */

// The repository reads and writes through here; its name stays on the logs.
const REPOSITORY_LOG_SOURCE = 'IndexedDBRepository';

const hasOwn = Object.prototype.hasOwnProperty;

function normalizeRepositorySeatingHistory(plans: SavedPlan[]): SavedPlan[] {
  return normalizeSeatingHistory(plans, { logSource: REPOSITORY_LOG_SOURCE });
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  return deepClone(value);
}

/**
 * The snapshot of a stored class. Repaired on the way out as well, not
 * written: whatever the record holds, the live state starts consistent —
 * links to students removed before removals took them along included.
 */
export function snapshotOf(stored: ClassRecord): ActiveClassSnapshot {
  const record = ensureClassRooms(stored);
  return {
    students: dropMissingPartners(record.students ?? []),
    seatingHistory: normalizeRepositorySeatingHistory(
      record.seatingHistory ?? [],
    ),
    mixHistory: record.mixHistory ?? [],
    currentSeating: record.currentSeating ?? [],
    lockedPositions: record.lockedPositions ?? {},
    mixSettings: record.mixSettings ?? null,
    classroomScene: record.classroomScene ?? null,
    circleLayout: record.circleLayout ?? null,
    activePlanId: record.activePlanId ?? null,
    rooms: record.rooms ?? [],
    activeRoomId: record.activeRoomId ?? null,
  };
}

/**
 * Apply snapshot fields to a class record: the fields the snapshot names,
 * each as a copy, and no other.
 * Shared logic used by both saveActiveClassSnapshot and saveClassSnapshot.
 */
export function applySnapshot(
  record: ClassRecord,
  snapshot: ActiveClassSnapshot,
): void {
  if (hasOwn.call(snapshot, 'students')) {
    record.students = cloneValue(snapshot.students ?? []);
  }
  if (hasOwn.call(snapshot, 'seatingHistory')) {
    const normalizedHistory = normalizeRepositorySeatingHistory(
      snapshot.seatingHistory ?? [],
    );
    record.seatingHistory = cloneValue(normalizedHistory);
  }
  if (hasOwn.call(snapshot, 'mixHistory')) {
    record.mixHistory = cloneValue(snapshot.mixHistory ?? []);
  }
  if (hasOwn.call(snapshot, 'currentSeating')) {
    record.currentSeating = cloneValue(snapshot.currentSeating ?? []);
  }
  if (hasOwn.call(snapshot, 'lockedPositions')) {
    record.lockedPositions = cloneValue(snapshot.lockedPositions ?? {});
  }
  if (hasOwn.call(snapshot, 'mixSettings')) {
    record.mixSettings = cloneValue(snapshot.mixSettings ?? null);
  }
  if (hasOwn.call(snapshot, 'classroomScene')) {
    record.classroomScene = cloneValue(snapshot.classroomScene ?? null);
  }
  if (hasOwn.call(snapshot, 'circleLayout')) {
    record.circleLayout = cloneValue(snapshot.circleLayout ?? null);
  }
  if (hasOwn.call(snapshot, 'activePlanId')) {
    record.activePlanId = cloneValue(snapshot.activePlanId ?? null);
  }
  // Written as the live state has them, never repaired here: the live state
  // is kept consistent by its own actions, and a repair on a partial write
  // would work against it.
  if (hasOwn.call(snapshot, 'rooms')) {
    record.rooms = cloneValue(snapshot.rooms ?? []);
  }
  if (hasOwn.call(snapshot, 'activeRoomId')) {
    record.activeRoomId = cloneValue(snapshot.activeRoomId ?? null);
  }
}
