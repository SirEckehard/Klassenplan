// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// In-memory stand-in for idb-keyval (default store only).
const memory = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  set: vi.fn(async (key: string, value: unknown) => {
    memory.set(key, value);
  }),
  get: vi.fn(async (key: string) => memory.get(key)),
  del: vi.fn(async (key: string) => {
    memory.delete(key);
  }),
}));

import {
  backfillPlanUsage,
  setPlanUsageConfirmed,
  subscribeToPlanUsage,
  getPlanUsageForBackup,
  loadPlanUsage,
  loadPlanUsageManual,
  loadPlanUsageResetAt,
  markPlanUsed,
  recordPlanUsage,
  resetPlanUsage,
  restorePlanUsage,
  setPlanFeedback,
  setPlanUsageManual,
  sweepOrphanPlanUsage,
  undoPlanUsageReset,
} from '../planUsageStore';
import type { SavedPlan, SeatingArrangement, Student } from '@/types';
import { get, set } from 'idb-keyval';
import { DB_KEYS } from '@/utils/data/storageKeys';

const student = (id: string): Student => ({ id, name: id }) as Student;

const seatingOf = (tables: string[][]): SeatingArrangement =>
  tables.map((table) => table.map(student)) as SeatingArrangement;

const planOf = (
  id: string,
  date: string,
  tables: string[][],
  autoSaved?: boolean,
): SavedPlan =>
  ({
    id,
    name: id,
    date,
    seating: seatingOf(tables),
    scene: { tables: [] },
    ...(autoSaved ? { autoSaved: true } : {}),
  }) as unknown as SavedPlan;

beforeEach(() => {
  memory.clear();
  // hasIndexedDB() must return true for the store to perform operations.
  vi.stubGlobal('indexedDB', {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const getAllPlanUsage = async () => (await getPlanUsageForBackup())?.planUsage;
const getAllPlanUsageResets = async () =>
  (await getPlanUsageForBackup())?.planUsageResetAt;
const getAllPlanUsageManualClassIds = async () =>
  (await getPlanUsageForBackup())?.planUsageManualClassIds;

describe('recordPlanUsage', () => {
  it('stores a record for the arrangement that was used', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      pairs: ['a::b'],
      sources: ['presented'],
      confidence: 1,
    });
  });

  it('extends the record instead of adding one when the plan repeats', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'saved');
    await recordPlanUsage('c1', seatingOf([['b', 'a']]), null, 'presented');

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0].sources).toEqual(['saved', 'presented']);
  });

  it('keeps classes apart', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'exported');
    await recordPlanUsage('c2', seatingOf([['c', 'd']]), null, 'exported');

    expect(await loadPlanUsage('c1')).toHaveLength(1);
    expect((await loadPlanUsage('c2'))[0].pairs).toEqual(['c::d']);
  });

  it('does nothing without an active class or without neighbours', async () => {
    await recordPlanUsage(null, seatingOf([['a', 'b']]), null, 'presented');
    await recordPlanUsage('c1', seatingOf([['a'], ['b']]), null, 'presented');
    await recordPlanUsage('c1', [], null, 'presented');

    expect(await getAllPlanUsage()).toBeUndefined();
  });

  it('survives concurrent signals instead of losing one', async () => {
    await Promise.all([
      recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented'),
      recordPlanUsage('c1', seatingOf([['c', 'd']]), null, 'exported'),
    ]);

    expect(await loadPlanUsage('c1')).toHaveLength(2);
  });
});

describe('backfillPlanUsage', () => {
  it('seeds a class from the plans it saved earlier', async () => {
    await backfillPlanUsage('c1', [
      planOf('p1', '2026-08-01', [['a', 'b']]),
      planOf('p2', '2026-09-01', [['a', 'c']], true),
    ]);

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0].pairs).toEqual(['a::b']);
  });

  it('runs only once per class', async () => {
    await backfillPlanUsage('c1', [planOf('p1', '2026-08-01', [['a', 'b']])]);
    await backfillPlanUsage('c1', [
      planOf('p1', '2026-08-01', [['a', 'b']]),
      planOf('p2', '2026-09-01', [['c', 'd']]),
    ]);

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('does not overwrite a record a live signal already wrote', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    await backfillPlanUsage('c1', [planOf('p1', '2026-08-01', [['a', 'b']])]);

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0].sources).toEqual(['presented']);
  });
});

/** Class roster in the shape the sweep expects. */
const rosters = (entries: Record<string, string[]>): Map<string, Set<string>> =>
  new Map(
    Object.entries(entries).map(([classId, ids]) => [classId, new Set(ids)]),
  );

describe('sweepOrphanPlanUsage', () => {
  it('drops records of classes that no longer exist', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    await recordPlanUsage('c2', seatingOf([['c', 'd']]), null, 'presented');

    await sweepOrphanPlanUsage(rosters({ c1: ['a', 'b'] }));

    expect(await loadPlanUsage('c1')).toHaveLength(1);
    expect(await loadPlanUsage('c2')).toEqual([]);
  });

  it('drops records that name nobody from the class they sit under', async () => {
    // The shape cross-class contamination takes: another class's pairs filed
    // under this class, which showed up as pairs of unknown students.
    await recordPlanUsage('c1', seatingOf([['x', 'y']]), null, 'presented');
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    await sweepOrphanPlanUsage(rosters({ c1: ['a', 'b'] }));

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0].pairs).toEqual(['a::b']);
  });

  it('keeps a record when only some of its students left the class', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    await sweepOrphanPlanUsage(rosters({ c1: ['a'] }));

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('matches pair keys that were written with names', async () => {
    await recordPlanUsage(
      'c1',
      seatingOf([['Anna', 'Ben']]),
      null,
      'presented',
    );

    await sweepOrphanPlanUsage(rosters({ c1: ['s1', 'Anna'] }));

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('leaves an untouched record alone', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    const before = await loadPlanUsage('c1');

    await sweepOrphanPlanUsage(rosters({ c1: ['a', 'b'] }));

    expect(await loadPlanUsage('c1')).toEqual(before);
  });

  it('lets a swept class be seeded again', async () => {
    await backfillPlanUsage('c1', [planOf('p1', '2026-08-01', [['a', 'b']])]);
    await sweepOrphanPlanUsage(rosters({}));
    await backfillPlanUsage('c1', [planOf('p1', '2026-08-01', [['a', 'b']])]);

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });
});

describe('restorePlanUsage', () => {
  it('replaces everything on a full import', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    await restorePlanUsage({ c9: [] });

    expect(await loadPlanUsage('c1')).toEqual([]);
    expect(await getAllPlanUsage()).toEqual({ c9: [] });
  });

  it('clears the store when the backup carried no records', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    await restorePlanUsage(undefined);

    expect(await getAllPlanUsage()).toBeUndefined();
  });

  it('keeps existing classes on a merge and only adds unknown ones', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    const kept = await loadPlanUsage('c1');

    await restorePlanUsage({ c1: [], c2: [] }, { merge: true });

    expect(await loadPlanUsage('c1')).toEqual(kept);
    expect(await loadPlanUsage('c2')).toEqual([]);
  });
});

describe('getPlanUsageForBackup', () => {
  it('reports nothing while the record is empty', async () => {
    expect(await getAllPlanUsage()).toBeUndefined();
  });

  it('returns every class once records exist', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    expect(Object.keys((await getAllPlanUsage()) ?? {})).toEqual(['c1']);
  });
});

describe('recordPlanUsage outcome', () => {
  it('reports the first signal for an arrangement as a new record', async () => {
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'presented',
    );

    expect(outcome).toMatchObject({ created: true, firstStrongSignal: true });
  });

  it('reports a repeat as neither new nor a first strong signal', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'exported',
    );

    expect(outcome).toMatchObject({ created: false, firstStrongSignal: false });
  });

  it('still reports a first strong signal after a hand edit', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'edited');
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'exported',
    );

    expect(outcome).toMatchObject({ created: false, firstStrongSignal: true });
  });

  it('never reports a hand edit as a strong signal', async () => {
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'edited',
    );

    expect(outcome).toMatchObject({ created: true, firstStrongSignal: false });
  });

  it('reports nothing when there was nothing to record', async () => {
    expect(
      await recordPlanUsage(null, seatingOf([['a', 'b']]), null, 'saved'),
    ).toBe(null);
  });
});

describe('setPlanUsageConfirmed', () => {
  it('takes a plan out of the count without deleting it', async () => {
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'presented',
    );

    await setPlanUsageConfirmed('c1', outcome!.id, false);

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0].confirmed).toBe(false);
  });

  it('is carried into the outcome of a later signal', async () => {
    const first = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'presented',
    );
    await setPlanUsageConfirmed('c1', first!.id, false);

    const second = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'exported',
    );
    expect(second?.confirmed).toBe(false);
  });

  it('ignores an id that does not exist', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    await setPlanUsageConfirmed('c1', 'nope', false);

    expect((await loadPlanUsage('c1'))[0].confirmed).toBeUndefined();
  });
});

describe('subscribeToPlanUsage', () => {
  it('notifies watchers after a write', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToPlanUsage(listener);

    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    expect(listener).toHaveBeenCalledOnce();

    unsubscribe();
    await recordPlanUsage('c1', seatingOf([['c', 'd']]), null, 'presented');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('stays quiet when a call changed nothing', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToPlanUsage(listener);

    await setPlanUsageConfirmed('c1', 'nope', false);
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
  });
});

describe('resetPlanUsage', () => {
  const at = new Date('2026-10-03T08:00:00.000Z');

  it('empties the class and notes when, leaving other classes alone', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    await recordPlanUsage('c2', seatingOf([['x', 'y']]), null, 'presented');

    const snapshot = await resetPlanUsage('c1', at);

    expect(snapshot?.records).toHaveLength(1);
    expect(snapshot?.resetAt).toBeNull();
    expect(await loadPlanUsage('c1')).toEqual([]);
    expect(await loadPlanUsageResetAt('c1')).toBe(at.toISOString());
    expect(await loadPlanUsage('c2')).toHaveLength(1);
    expect(await loadPlanUsageResetAt('c2')).toBeNull();
  });

  // Seeding from the saved plans again would undo the reset on the next load.
  it('keeps the class from being seeded from its saved plans again', async () => {
    await resetPlanUsage('c1', at);
    await backfillPlanUsage('c1', [planOf('p1', '2026-09-01', [['a', 'b']])]);

    expect(await loadPlanUsage('c1')).toEqual([]);
  });

  it('counts what comes after it', async () => {
    await resetPlanUsage('c1', at);
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('is taken back with what came after it kept', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    const snapshot = await resetPlanUsage('c1', at);
    await recordPlanUsage('c1', seatingOf([['c', 'd']]), null, 'exported');

    await undoPlanUsageReset('c1', snapshot!);

    const pairs = (await loadPlanUsage('c1')).map((entry) => entry.pairs);
    expect(pairs).toEqual([['a::b'], ['c::d']]);
    expect(await loadPlanUsageResetAt('c1')).toBeNull();
  });

  it('leaves the reset of a class that no longer exists behind', async () => {
    await resetPlanUsage('gone', at);
    await sweepOrphanPlanUsage(new Map([['c1', new Set(['a'])]]));

    expect(await getAllPlanUsageResets()).toBeUndefined();
  });

  it('travels with a full import and keeps the class unseeded', async () => {
    await restorePlanUsage({}, { resetAtByClass: { c1: at.toISOString() } });
    await backfillPlanUsage('c1', [planOf('p1', '2026-09-01', [['a', 'b']])]);

    expect(await loadPlanUsageResetAt('c1')).toBe(at.toISOString());
    expect(await loadPlanUsage('c1')).toEqual([]);
  });
});

describe('setPlanUsageManual', () => {
  it('switches the detection of one class off and back on', async () => {
    await setPlanUsageManual('c1', true);

    expect(await loadPlanUsageManual('c1')).toBe(true);
    expect(await loadPlanUsageManual('c2')).toBe(false);

    await setPlanUsageManual('c1', false);
    expect(await loadPlanUsageManual('c1')).toBe(false);
  });

  it('records no signal while the class marks its plans by hand', async () => {
    await setPlanUsageManual('c1', true);
    const outcome = await recordPlanUsage(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      'presented',
    );

    expect(outcome).toBeNull();
    expect(await loadPlanUsage('c1')).toEqual([]);
  });

  it('keeps what was detected before', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    await setPlanUsageManual('c1', true);

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('seeds the class only once the detection is back on', async () => {
    const plans = [planOf('p1', '2026-09-01', [['a', 'b']])];
    await setPlanUsageManual('c1', true);
    await backfillPlanUsage('c1', plans);
    expect(await loadPlanUsage('c1')).toEqual([]);

    await setPlanUsageManual('c1', false);
    await backfillPlanUsage('c1', plans);
    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });

  it('leaves a class that no longer exists behind', async () => {
    await setPlanUsageManual('gone', true);
    await setPlanUsageManual('c1', true);
    await sweepOrphanPlanUsage(new Map([['c1', new Set(['a'])]]));

    expect(await getAllPlanUsageManualClassIds()).toEqual(['c1']);
  });

  it('travels with a full import and with a merge for a new class', async () => {
    await restorePlanUsage({}, { manualClassIds: ['c1'] });
    expect(await loadPlanUsageManual('c1')).toBe(true);

    await restorePlanUsage({}, { merge: true, manualClassIds: ['c2'] });
    expect(await getAllPlanUsageManualClassIds()).toEqual(['c1', 'c2']);
  });
});

describe('markPlanUsed', () => {
  it('marks a plan without a record as used, dated by the plan', async () => {
    await markPlanUsed(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      true,
      '2026-07-01T00:00:00.000Z',
    );

    const [entry] = await loadPlanUsage('c1');
    expect(entry).toMatchObject({
      pairs: ['a::b'],
      sources: ['marked'],
      confirmed: true,
      lastSeenAt: '2026-07-01T00:00:00.000Z',
    });
  });

  it('answers the record a detected plan already has', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'exported');
    await markPlanUsed(
      'c1',
      seatingOf([['b', 'a']]),
      null,
      false,
      '2026-10-03T08:00:00.000Z',
    );

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      sources: ['exported'],
      confirmed: false,
    });
  });

  it('works while the class marks its plans by hand', async () => {
    await setPlanUsageManual('c1', true);
    await markPlanUsed(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      true,
      '2026-10-03T08:00:00.000Z',
    );

    expect(await loadPlanUsage('c1')).toHaveLength(1);
  });
});

describe('setPlanFeedback', () => {
  const poor = {
    rating: 'poor' as const,
    poorTables: [['c', 'd']],
    at: '2026-10-20T09:00:00.000Z',
  };

  it('keeps how a detected plan went on its record and confirms it', async () => {
    await recordPlanUsage(
      'c1',
      seatingOf([
        ['a', 'b'],
        ['c', 'd'],
      ]),
      null,
      'presented',
    );
    await setPlanFeedback(
      'c1',
      seatingOf([
        ['d', 'c'],
        ['b', 'a'],
      ]),
      null,
      poor,
      '2026-09-01T00:00:00.000Z',
    );

    const entries = await loadPlanUsage('c1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      sources: ['presented'],
      confirmed: true,
      feedback: poor,
    });
  });

  it('marks a plan without a record as used, while the class marks by hand', async () => {
    await setPlanUsageManual('c1', true);
    await setPlanFeedback(
      'c1',
      seatingOf([['a', 'b']]),
      null,
      { rating: 'good', at: poor.at },
      '2026-09-01T00:00:00.000Z',
    );

    const [entry] = await loadPlanUsage('c1');
    expect(entry).toMatchObject({
      sources: ['marked'],
      confirmed: true,
      lastSeenAt: '2026-09-01T00:00:00.000Z',
      feedback: { rating: 'good', at: poor.at },
    });
  });

  it('goes with a reset and comes back with its undo', async () => {
    const seating = seatingOf([['c', 'd']]);
    await setPlanFeedback(
      'c1',
      seating,
      null,
      poor,
      '2026-09-01T00:00:00.000Z',
    );

    const snapshot = await resetPlanUsage(
      'c1',
      new Date('2026-10-21T08:00:00.000Z'),
    );
    expect(await loadPlanUsage('c1')).toEqual([]);

    await undoPlanUsageReset('c1', snapshot!);
    expect((await loadPlanUsage('c1'))[0]?.feedback).toEqual(poor);
  });

  it('says whether it was kept', async () => {
    const seating = seatingOf([['c', 'd']]);
    expect(await setPlanFeedback('c1', seating, null, poor, poor.at)).toBe(
      true,
    );

    vi.mocked(set).mockRejectedValueOnce(new Error('disk full'));
    expect(await setPlanFeedback('c1', seating, null, null, poor.at)).toBe(
      false,
    );
    // What was kept before stays.
    expect((await loadPlanUsage('c1'))[0]?.feedback).toEqual(poor);

    expect(await setPlanFeedback(null, seating, null, poor, poor.at)).toBe(
      false,
    );
  });

  it('travels with a backup', async () => {
    await setPlanFeedback(
      'c1',
      seatingOf([['c', 'd']]),
      null,
      poor,
      '2026-09-01T00:00:00.000Z',
    );
    const backup = await getAllPlanUsage();
    memory.clear();

    await restorePlanUsage(backup);

    expect((await loadPlanUsage('c1'))[0]?.feedback).toEqual(poor);
  });
});

describe('a record that cannot be read', () => {
  it('is left as it is instead of being replaced by the next signal', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    vi.mocked(get).mockRejectedValueOnce(new Error('read failed'));

    await recordPlanUsage('c2', seatingOf([['c', 'd']]), null, 'presented');

    expect(await loadPlanUsage('c1')).toHaveLength(1);
    expect(await loadPlanUsage('c2')).toEqual([]);
  });

  it('is left as it is when a newer version wrote it', async () => {
    const newer = { version: 2, byClass: { c1: [] } };
    memory.set(DB_KEYS.planUsage, newer);

    await recordPlanUsage('c2', seatingOf([['c', 'd']]), null, 'presented');

    expect(memory.get(DB_KEYS.planUsage)).toEqual(newer);
  });

  it('does not keep a full restore from replacing it', async () => {
    await recordPlanUsage('c1', seatingOf([['a', 'b']]), null, 'presented');
    vi.mocked(get).mockClear();

    await restorePlanUsage({ c9: [] });

    expect(get).not.toHaveBeenCalled();
    expect(await getAllPlanUsage()).toEqual({ c9: [] });
  });
});
