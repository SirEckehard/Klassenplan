// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The bounds the fulfilment counts against (decision 0031): what a plan could
 * reach at most. Too low a bound reads a plan the mixing could improve as
 * 100 %, too high a bound keeps the best plan below it — so both are held to
 * a search through every possibility on rooms small enough to search.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  closestHelpCredits,
  fewestPairsTogether,
  maxMatching,
  mostApartCredits,
  mostBalancedUnits,
} from '../bounds';

const RUNS = { numRuns: 200 };

/** The largest matching, by trying every edge in and out. */
const matchingBySearch = (edges: ReadonlyArray<[number, number]>): number => {
  const search = (index: number, used: Set<number>): number => {
    if (index === edges.length) return 0;
    const [a, b] = edges[index]!;
    const without = search(index + 1, used);
    if (a === b || used.has(a) || used.has(b)) return without;
    const next = new Set(used).add(a).add(b);
    return Math.max(without, 1 + search(index + 1, next));
  };
  return search(0, new Set());
};

/** The most balanced units, by trying every choice of seats for `others`. */
const balancedBySearch = (units: number[][], others: number): number => {
  const seats = [...new Set(units.flat())];
  let best = 0;
  for (let mask = 0; mask < 1 << seats.length; mask++) {
    const chosen = new Set(seats.filter((_, index) => mask & (1 << index)));
    if (chosen.size > others) continue;
    const balanced = units.filter(
      (unit) =>
        unit.length >= 2 &&
        unit.filter((seat) => chosen.has(seat)).length >=
          Math.floor(unit.length / 2),
    ).length;
    best = Math.max(best, balanced);
  }
  return best;
};

const edgesArb = fc.array(
  fc.tuple(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 9 })),
  { maxLength: 16 },
);

/** Units over at most ten seats, each a set of distinct seats. */
const unitsArb = fc.array(
  fc.uniqueArray(fc.integer({ min: 0, max: 9 }), {
    minLength: 1,
    maxLength: 6,
  }),
  { maxLength: 8 },
);

describe('maxMatching', () => {
  it('finds as many pairs as a search through every matching', () => {
    fc.assert(
      fc.property(edgesArb, (edges) => {
        expect(maxMatching(10, edges)).toBe(matchingBySearch(edges));
      }),
      RUNS,
    );
  });

  it('pairs a desk with a single on either side as two pairs', () => {
    // Single 0, desk 1–2, single 3, in a row: the desk's seats go to the
    // joins, which a matching that pairs the desk first would miss.
    expect(
      maxMatching(4, [
        [0, 1],
        [1, 2],
        [2, 3],
      ]),
    ).toBe(2);
  });
});

describe('mostBalancedUnits', () => {
  it('balances as many units as a search through every placement', () => {
    fc.assert(
      fc.property(unitsArb, fc.integer({ min: 0, max: 6 }), (units, others) => {
        expect(mostBalancedUnits(units, others)).toBe(
          balancedBySearch(units, others),
        );
      }),
      RUNS,
    );
  });

  it('lets one student in the middle of a row balance both joins', () => {
    expect(
      mostBalancedUnits(
        [
          [0, 1],
          [1, 2],
        ],
        1,
      ),
    ).toBe(2);
  });
});

/** The fewest pairs at one table, by trying every spread of the group. */
const fewestPairsBySearch = (members: number, capacity: number[]): number => {
  const search = (table: number, left: number): number => {
    if (table === capacity.length) return left === 0 ? 0 : Infinity;
    let best = Infinity;
    for (let here = 0; here <= Math.min(left, capacity[table]!); here++) {
      best = Math.min(
        best,
        (here * (here - 1)) / 2 + search(table + 1, left - here),
      );
    }
    return best;
  };
  return search(0, members);
};

describe('fewestPairsTogether', () => {
  it('finds as few pairs as a search through every spread', () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.integer({ min: 1, max: 6 }), { minLength: 1, maxLength: 6 })
          .chain((capacity) =>
            fc.record({
              capacity: fc.constant(capacity),
              members: fc.integer({
                min: 0,
                max: capacity.reduce((sum, seats) => sum + seats, 0),
              }),
            }),
          ),
        ({ capacity, members }) => {
          expect(fewestPairsTogether(members, capacity)).toBe(
            fewestPairsBySearch(members, capacity),
          );
        },
      ),
      RUNS,
    );
  });

  it('leaves two pairs of a table of six spread over four tables', () => {
    expect(fewestPairsTogether(6, [6, 6, 6, 6])).toBe(2);
  });
});

/** The relation weights a pair of seats can have, 0 for none. */
const weightArb = fc.constantFrom(0, 0.3, 0.4, 0.5, 0.8, 1);

/** Units of up to four seats, at most eight in all, with symmetric weights. */
const apartUnitsArb = fc
  .array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 3 })
  .chain((sizes) =>
    fc.tuple(
      ...sizes.map((n) =>
        fc
          .array(weightArb, {
            minLength: (n * (n - 1)) / 2,
            maxLength: (n * (n - 1)) / 2,
          })
          .map((pairs) => {
            const weights = Array.from({ length: n }, () =>
              new Array<number>(n).fill(0),
            );
            let next = 0;
            for (let a = 0; a < n; a++) {
              for (let b = a + 1; b < n; b++) {
                weights[a]![b] = weights[b]![a] = pairs[next++]!;
              }
            }
            return weights;
          }),
      ),
    ),
  );

/** The best total of `count` students apart, by trying every choice of seats. */
const apartBySearch = (units: number[][][], count: number): number => {
  const seats = units.flatMap((weights, unit) =>
    weights.map((_, seat) => ({ unit, seat })),
  );
  let best = -Infinity;
  for (let mask = 0; mask < 1 << seats.length; mask++) {
    const chosen = seats.filter((_, index) => mask & (1 << index));
    if (chosen.length !== count) continue;
    const total = chosen.reduce(
      (sum, a) =>
        sum +
        1 -
        Math.max(
          0,
          ...chosen.map((b) =>
            a === b || a.unit !== b.unit ? 0 : units[a.unit]![a.seat]![b.seat]!,
          ),
        ),
      0,
    );
    best = Math.max(best, total);
  }
  return best;
};

describe('mostApartCredits', () => {
  it('spreads the students as well as a search through every choice', () => {
    fc.assert(
      fc.property(
        apartUnitsArb.chain((units) =>
          fc.record({
            units: fc.constant(units),
            count: fc.integer({
              min: 0,
              max: units.reduce((sum, weights) => sum + weights.length, 0),
            }),
          }),
        ),
        ({ units, count }) => {
          const credits = mostApartCredits(units, count);
          expect(credits).toHaveLength(count);
          const total = credits.reduce((sum, credit) => sum + credit, 0);
          expect(total).toBeCloseTo(apartBySearch(units, count), 9);
        },
      ),
      RUNS,
    );
  });

  it('pairs a third student at two tables of two', () => {
    const desk = [
      [0, 1],
      [1, 0],
    ];
    expect(mostApartCredits([desk, desk], 3)).toEqual([1, 0, 0]);
  });
});

/**
 * Every seating of helpers and students needing one on a small room's seats,
 * each giving the closeness of every student to the nearest helper, highest
 * first.
 */
const helpBySearch = (
  weights: number[][],
  helpers: number,
  needing: number,
): number[][] => {
  const n = weights.length;
  const results: number[][] = [];
  const place = (seat: number, roles: number[], h: number, w: number) => {
    if (h === helpers && w === needing) {
      results.push(
        roles
          .flatMap((role, at) =>
            role === 2
              ? [
                  Math.max(
                    0,
                    ...roles.map((other, by) =>
                      other === 1 ? weights[at]![by]! : 0,
                    ),
                  ),
                ]
              : [],
          )
          .sort((a, b) => b - a),
      );
      return;
    }
    if (seat === n) return;
    place(seat + 1, [...roles, 0], h, w);
    if (h < helpers) place(seat + 1, [...roles, 1], h + 1, w);
    if (w < needing) place(seat + 1, [...roles, 2], h, w + 1);
  };
  place(0, [], 0, 0);
  return results;
};

describe('closestHelpCredits', () => {
  it('never falls below what any seating reaches, rank by rank', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 6 }).chain((n) =>
          fc.record({
            weights: fc
              .array(weightArb, {
                minLength: (n * (n - 1)) / 2,
                maxLength: (n * (n - 1)) / 2,
              })
              .map((pairs) => {
                const weights = Array.from({ length: n }, () =>
                  new Array<number>(n).fill(0),
                );
                let next = 0;
                for (let a = 0; a < n; a++) {
                  for (let b = a + 1; b < n; b++) {
                    weights[a]![b] = weights[b]![a] = pairs[next++]!;
                  }
                }
                return weights;
              }),
            helpers: fc.integer({ min: 0, max: 2 }),
            needing: fc.integer({ min: 1, max: 3 }),
          }),
        ),
        ({ weights, helpers, needing }) => {
          fc.pre(helpers + needing <= weights.length);
          const offers = weights.map((row, seat) =>
            row.filter((weight, other) => other !== seat && weight > 0),
          );
          const bounds = closestHelpCredits(offers, helpers, needing);
          expect(bounds).toHaveLength(needing);
          for (const reached of helpBySearch(weights, helpers, needing)) {
            reached.forEach((credit, rank) => {
              expect(credit).toBeLessThanOrEqual(bounds[rank]! + 1e-12);
            });
          }
        },
      ),
      RUNS,
    );
  });

  it('gives one strong speaker at a double desk one partner to reach', () => {
    const desk = [[1], [1]];
    expect(closestHelpCredits([...desk, ...desk], 1, 3)).toEqual([1, 0, 0]);
  });
});
