// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The open class between storage and the live state, as properties: a
 * snapshot read off a class changes nothing when it is written back, and a
 * snapshot that names only some fields changes those and no other.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applySnapshot, snapshotOf } from '../classSnapshot';
import type { ActiveClassSnapshot } from '../ISeatingPlanRepository';
import { classRecordArb } from '@/__tests__/utils/arbitraries';
import { deepClone } from '@/utils';

const RUNS = { numRuns: 200 };

const SNAPSHOT_KEYS = [
  'students',
  'seatingHistory',
  'mixHistory',
  'currentSeating',
  'lockedPositions',
  'mixSettings',
  'classroomScene',
  'circleLayout',
  'activePlanId',
  'rooms',
  'activeRoomId',
] as const satisfies readonly (keyof ActiveClassSnapshot)[];

describe('classSnapshot', () => {
  it('writes back a snapshot it read without changing the class', async () => {
    await fc.assert(
      fc.property(classRecordArb(), (record) => {
        const snapshot = snapshotOf(record);
        const written = deepClone(record);

        applySnapshot(written, snapshot);

        expect(snapshotOf(written)).toEqual(snapshot);
      }),
      RUNS,
    );
  });

  it('changes the fields a snapshot names, and no other', async () => {
    await fc.assert(
      fc.property(
        classRecordArb(),
        classRecordArb(),
        fc.subarray([...SNAPSHOT_KEYS], { minLength: 1 }),
        (record, other, keys) => {
          const full = snapshotOf(other);
          const partial: ActiveClassSnapshot = Object.fromEntries(
            keys.map((key) => [key, full[key]]),
          );
          const before = deepClone(record);

          applySnapshot(record, partial);

          for (const key of SNAPSHOT_KEYS) {
            if (keys.includes(key)) {
              expect(record[key]).toEqual(full[key]);
            } else {
              expect(record[key]).toEqual(before[key]);
            }
          }
        },
      ),
      RUNS,
    );
  });

  it('keeps copies, so a later change to the snapshot does not reach the class', async () => {
    await fc.assert(
      fc.property(classRecordArb(), classRecordArb(), (record, other) => {
        const snapshot = deepClone(snapshotOf(other));

        applySnapshot(record, snapshot);
        const written = deepClone(record);
        snapshot.students?.push(...(snapshot.students ?? []));
        snapshot.rooms?.splice(0);

        expect(record).toEqual(written);
      }),
      RUNS,
    );
  });
});
