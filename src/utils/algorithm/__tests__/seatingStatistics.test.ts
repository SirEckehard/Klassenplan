// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The fulfilment the teacher reads (decision 0031): every criterion counted
 * by the same relations the mixing weighs — the seat partner, the same table,
 * and at another table only the seat directly beside, in front or behind — and
 * against what the room and the class allow, so a plan the mixing could not
 * improve on reads as 100 %.
 */
import { describe, it, expect } from 'vitest';
import type {
  ClassroomFeature,
  ClassroomScene,
  ClassroomTable,
  MixSettings,
  PlanUsage,
  SavedPlan,
  SeatingArrangement,
  Student,
} from '@/types';
import { neutralSettings } from '../../mixSettings';
import {
  collectSeatingPairKeys,
  computePlanFingerprint,
} from '../../data/planUsage';
import {
  calculateSeatingStatistics,
  getTopFulfilledCriteria,
} from '../seatingStatistics';

const boardRight: ClassroomFeature = {
  id: 'board',
  type: 'board',
  x: 880,
  y: 200,
  width: 20,
  height: 200,
  anchor: 'right',
  movable: false,
};
const windowLeft: ClassroomFeature = {
  id: 'window',
  type: 'window',
  x: 0,
  y: 100,
  width: 20,
  height: 160,
  anchor: 'left',
  movable: false,
};

const table = (
  x: number,
  y: number,
  templateType: ClassroomTable['templateType'] = 'double',
): ClassroomTable => {
  const size = {
    single: { width: 55, height: 65, seatCount: 1 },
    double: { width: 55, height: 130, seatCount: 2 },
    group4: { width: 110, height: 130, seatCount: 4 },
    group6: { width: 165, height: 130, seatCount: 6 },
  }[templateType];
  return { x, y, rotation: 0, locked: false, zIndex: 0, templateType, ...size };
};

const room = (tables: ClassroomTable[]): ClassroomScene => ({
  totalStudents: 0,
  tables,
  features: [boardRight, windowLeft],
});

/** Three double desks along the board's wall, with aisles between them. */
const DESKS_IN_A_ROW = room([table(600, 60), table(600, 250), table(600, 440)]);
/** A desk and the desk directly behind it, one row further from the board. */
const DESK_BEHIND_DESK = room([table(600, 100), table(485, 100)]);
/** Three single desks along the wall, directly beside each other. */
const SINGLES_SIDE_BY_SIDE = room([
  table(600, 100, 'single'),
  table(600, 195, 'single'),
  table(600, 290, 'single'),
]);
/** Three single desks along the wall, pushed together into a row. */
const SINGLES_PUSHED_TOGETHER = room([
  table(600, 100, 'single'),
  table(600, 165, 'single'),
  table(600, 230, 'single'),
]);
/** Two double desks along the wall, pushed together end to end. */
const DESKS_PUSHED_TOGETHER = room([table(600, 100), table(600, 230)]);

/** Three desks, one behind the other, ever farther from the window. */
const DESKS_FROM_THE_WINDOW = room([
  table(100, 100),
  table(300, 100),
  table(500, 100),
]);

const student = (id: string, extra: Partial<Student> = {}): Student =>
  ({
    id,
    name: id,
    restless: false,
    shy: false,
    concentrationIssues: false,
    needsFrontSeat: false,
    ...extra,
  }) as Student;

const studentsOf = (arrangement: SeatingArrangement): Student[] =>
  arrangement.flat().filter((seat): seat is Student => Boolean(seat));

const fulfilment = (
  scene: ClassroomScene,
  arrangement: SeatingArrangement,
  weights: Partial<MixSettings>,
  extras: {
    students?: Student[];
    seatingHistory?: SavedPlan[];
    planUsage?: PlanUsage[];
  } = {},
) => {
  const settings = { ...neutralSettings, ...weights };
  const stats = calculateSeatingStatistics(
    arrangement,
    extras.students ?? studentsOf(arrangement),
    settings,
    extras.seatingHistory ?? [],
    scene,
    { planUsage: extras.planUsage },
  );
  const criteria = getTopFulfilledCriteria(stats, settings);
  return {
    stats,
    criteria,
    percentage: (key: keyof MixSettings) =>
      criteria.find((criterion) => criterion.key === key)?.percentage,
  };
};

describe('seatingStatistics', () => {
  describe('wish partners', () => {
    it('counts a wish fully at the seat partner', () => {
      const ada = student('ada', { wishPartnerIds: ['grace'] });
      const grace = student('grace');
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[ada, grace], [student('x'), null], []],
        { considerWishPartners: 8 },
      );
      expect(percentage('considerWishPartners')).toBe(100);
    });

    it('counts across a group table less, diagonal less still, the desk behind least', () => {
      const ada = student('ada', { wishPartnerIds: ['grace'] });
      const grace = student('grace');
      const group = room([table(600, 100, 'group4')]);
      expect(
        fulfilment(group, [[ada, student('x'), grace, null]], {
          considerWishPartners: 8,
        }).percentage('considerWishPartners'),
      ).toBeCloseTo(80, 5);
      expect(
        fulfilment(group, [[ada, student('x'), null, grace]], {
          considerWishPartners: 8,
        }).percentage('considerWishPartners'),
      ).toBeCloseTo(40, 5);
      expect(
        fulfilment(
          DESK_BEHIND_DESK,
          [
            [grace, null],
            [ada, null],
          ],
          {
            considerWishPartners: 8,
          },
        ).percentage('considerWishPartners'),
      ).toBeCloseTo(30, 5);
    });

    it('counts the wish met best: one seat partner cannot meet two wishes', () => {
      const ada = student('ada', { wishPartnerIds: ['grace', 'alan'] });
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[ada, student('alan')], [student('grace'), null], []],
        { considerWishPartners: 8 },
      );
      expect(percentage('considerWishPartners')).toBe(100);
    });

    it('counts a neighbour at single desks as all the room can give', () => {
      const ada = student('ada', { wishPartnerIds: ['grace'] });
      const { percentage } = fulfilment(
        SINGLES_SIDE_BY_SIDE,
        [[ada], [student('grace')], [student('x')]],
        { considerWishPartners: 8 },
      );
      expect(percentage('considerWishPartners')).toBe(100);
    });

    it('leaves out a wish answered with a distance wish while those count', () => {
      const ada = student('ada', { wishPartnerIds: ['grace'] });
      const grace = student('grace', { avoidPartnerIds: ['ada'] });
      const { percentage, criteria } = fulfilment(
        DESKS_IN_A_ROW,
        [[ada, null], [grace, null], []],
        { considerWishPartners: 8, avoidConflictPartners: 7 },
      );
      expect(
        criteria.some((criterion) => criterion.key === 'considerWishPartners'),
      ).toBe(false);
      expect(percentage('avoidConflictPartners')).toBe(100);
    });

    it('leaves out a wish for a student no longer in the class', () => {
      const ada = student('ada', { wishPartnerIds: ['gone'] });
      const { criteria } = fulfilment(DESKS_IN_A_ROW, [[ada, null], [], []], {
        considerWishPartners: 8,
      });
      expect(criteria).toEqual([]);
    });
  });

  describe('distance wishes', () => {
    it('counts the seat partner as unmet and a desk across the aisle as met', () => {
      const ada = student('ada', { avoidPartnerIds: ['alan'] });
      const alan = student('alan');
      expect(
        fulfilment(DESKS_IN_A_ROW, [[ada, alan], [], []], {
          avoidConflictPartners: 7,
        }).percentage('avoidConflictPartners'),
      ).toBe(0);
      expect(
        fulfilment(DESKS_IN_A_ROW, [[ada, null], [alan, null], []], {
          avoidConflictPartners: 7,
        }).percentage('avoidConflictPartners'),
      ).toBe(100);
    });

    it('does not count single desks directly beside each other as apart', () => {
      const ada = student('ada', { avoidPartnerIds: ['alan'] });
      const { percentage } = fulfilment(
        SINGLES_SIDE_BY_SIDE,
        [[ada], [student('alan')], [student('x')]],
        { avoidConflictPartners: 7 },
      );
      expect(percentage('avoidConflictPartners')).toBe(50);
    });
  });

  describe('restless and distractible students', () => {
    it('counts restless seat partners as unmet for both', () => {
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [
          [
            student('r1', { restless: true }),
            student('r2', { restless: true }),
          ],
          [student('x'), student('y')],
          [],
        ],
        { avoidRestlessTogether: 5 },
      );
      expect(percentage('avoidRestlessTogether')).toBe(0);
    });

    it('counts a restless classmate directly behind as partly unmet', () => {
      const { percentage } = fulfilment(
        DESK_BEHIND_DESK,
        [
          [student('r1', { restless: true }), student('x')],
          [student('r2', { restless: true }), student('y')],
        ],
        { avoidRestlessTogether: 5 },
      );
      expect(percentage('avoidRestlessTogether')).toBeCloseTo(70, 5);
    });

    it('counts restless students across an aisle as apart', () => {
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [
          [student('r1', { restless: true }), student('x')],
          [student('r2', { restless: true }), student('y')],
          [],
        ],
        { avoidRestlessTogether: 5 },
      );
      expect(percentage('avoidRestlessTogether')).toBe(100);
    });

    it('reads both distractibility weights as one criterion', () => {
      const distractible = student('c', { concentrationIssues: true });
      const restless = student('r', { restless: true });
      const { criteria } = fulfilment(
        DESKS_IN_A_ROW,
        [
          [distractible, restless],
          [student('c2', { concentrationIssues: true }), null],
          [],
        ],
        { avoidConcentrationTogether: 5, avoidConcentrationNearRestless: 5 },
      );
      const concentration = criteria.find(
        (criterion) => criterion.key === 'avoidConcentrationTogether',
      );
      // Apart from each other: 100 %; beside a restless one: 50 % of the two.
      expect(concentration?.percentage).toBeCloseTo(75, 5);
      expect(
        criteria.some(
          (criterion) => criterion.key === 'avoidConcentrationNearRestless',
        ),
      ).toBe(false);
    });
  });

  describe('shy students', () => {
    it('counts a shy student without anybody close as alone', () => {
      const shy = student('s', { shy: true });
      expect(
        fulfilment(DESKS_IN_A_ROW, [[shy, null], [student('x'), null], []], {
          avoidShyAlone: 2,
        }).percentage('avoidShyAlone'),
      ).toBe(0);
    });

    it('does not count a shy student at a group table as alone', () => {
      const shy = student('s', { shy: true });
      expect(
        fulfilment(
          room([table(600, 100, 'group4')]),
          [[shy, null, student('x'), null]],
          { avoidShyAlone: 2 },
        ).percentage('avoidShyAlone'),
      ).toBe(100);
    });
  });

  describe('repetition', () => {
    const ada = student('ada');
    const alan = student('alan');
    const grace = student('grace');
    const hedy = student('hedy');
    const used = (seating: SeatingArrangement, day: number): PlanUsage => {
      const pairs = collectSeatingPairKeys(seating, null);
      return {
        id: `u${day}`,
        fingerprint: computePlanFingerprint(pairs),
        pairs,
        firstSeenAt: `2026-10-0${day}T08:00:00.000Z`,
        lastSeenAt: `2026-10-0${day}T08:00:00.000Z`,
        sources: ['presented'],
        confidence: 1,
      };
    };

    it('does not count a plan in use as its own repetition', () => {
      const plan: SeatingArrangement = [[ada, alan], [], []];
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        plan,
        { avoidPreviousPairs: 6 },
        { planUsage: [used(plan, 1)] },
      );
      expect(percentage('avoidPreviousPairs')).toBe(100);
    });

    it('counts a pair of a plan in use', () => {
      // Another pair in it: a plan with exactly the same pairs is this plan.
      const before: SeatingArrangement = [[ada, alan], [grace, hedy], []];
      const plan: SeatingArrangement = [
        [alan, ada],
        [grace, null],
        [hedy, null],
      ];
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        plan,
        { avoidPreviousPairs: 6 },
        { planUsage: [used(before, 1), used(plan, 2)] },
      );
      expect(percentage('avoidPreviousPairs')).toBe(0);
    });

    it('counts a one-sided wish pair as any pair', () => {
      const wisher = student('ada', { wishPartnerIds: ['alan'] });
      const before: SeatingArrangement = [[wisher, alan], [grace, hedy], []];
      const plan: SeatingArrangement = [[alan, wisher], [], []];
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        plan,
        { avoidPreviousPairs: 6, considerWishPartners: 8 },
        { planUsage: [used(before, 1)] },
      );
      expect(percentage('avoidPreviousPairs')).toBe(0);
    });

    it('leaves out two students who wish each other while wishes count', () => {
      const wisher = student('ada', { wishPartnerIds: ['alan'] });
      const wished = student('alan', { wishPartnerIds: ['ada'] });
      const before: SeatingArrangement = [[wisher, wished], [grace, hedy], []];
      const plan: SeatingArrangement = [[wished, wisher], [], []];
      const read = (weights: Partial<MixSettings>) =>
        fulfilment(DESKS_IN_A_ROW, plan, weights, {
          planUsage: [used(before, 1)],
        }).percentage('avoidPreviousPairs');
      expect(
        read({ avoidPreviousPairs: 6, considerWishPartners: 8 }),
      ).toBeUndefined();
      expect(read({ avoidPreviousPairs: 6 })).toBe(0);
    });
  });

  // How a plan in use went (decision 0054).
  describe('experience', () => {
    const ada = student('ada');
    const alan = student('alan');
    const grace = student('grace');
    const hedy = student('hedy');
    const rated = (
      seating: SeatingArrangement,
      feedback: PlanUsage['feedback'],
    ): PlanUsage => {
      const pairs = collectSeatingPairKeys(seating, null);
      return {
        id: 'u1',
        fingerprint: computePlanFingerprint(pairs),
        pairs,
        firstSeenAt: '2026-10-01T08:00:00.000Z',
        lastSeenAt: '2026-10-01T08:00:00.000Z',
        sources: ['presented'],
        confidence: 1,
        confirmed: true,
        feedback,
      };
    };
    const poorAt = (seating: SeatingArrangement, table: string[]) =>
      rated(seating, { rating: 'poor', poorTables: [table], at: '2026-10-02' });

    it('reads a table that did not work and is parted as met, kept together as not', () => {
      const before = poorAt([[ada, alan], [grace, hedy], []], ['ada', 'alan']);
      const read = (plan: SeatingArrangement) =>
        fulfilment(
          DESKS_IN_A_ROW,
          plan,
          { considerPlanFeedback: 6 },
          { planUsage: [before] },
        ).percentage('considerPlanFeedback');

      expect(read([[ada, grace], [alan, hedy], []])).toBe(100);
      expect(
        read([
          [alan, ada],
          [grace, null],
          [hedy, null],
        ]),
      ).toBe(0);
    });

    it('leaves out the pairs the room forces together', () => {
      // Three students of one table over two desks: one pair stays.
      const before = poorAt(
        [[ada, alan, grace], [hedy]],
        ['ada', 'alan', 'grace'],
      );
      const { percentage, stats } = fulfilment(
        DESK_BEHIND_DESK,
        [
          [ada, alan],
          [grace, hedy],
        ],
        { considerPlanFeedback: 6 },
        { planUsage: [before] },
      );

      expect(percentage('considerPlanFeedback')).toBe(100);
      expect(stats.criteria.considerPlanFeedback?.total).toBe(2);
    });

    it('leaves a pair from a plan that went well out of the repetition while it counts', () => {
      const before = rated([[ada, alan], [grace, hedy], []], {
        rating: 'good',
        at: '2026-10-02',
      });
      const plan: SeatingArrangement = [
        [alan, ada],
        [grace, null],
        [hedy, null],
      ];
      const read = (weights: Partial<MixSettings>) =>
        fulfilment(DESKS_IN_A_ROW, plan, weights, {
          planUsage: [before],
        }).percentage('avoidPreviousPairs');

      expect(
        read({ avoidPreviousPairs: 6, considerPlanFeedback: 6 }),
      ).toBeUndefined();
      expect(read({ avoidPreviousPairs: 6 })).toBe(0);
    });

    it('says nothing while no plan in use has feedback', () => {
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[ada, alan], [grace, hedy], []],
        { considerPlanFeedback: 6 },
      );

      expect(percentage('considerPlanFeedback')).toBeUndefined();
    });
  });

  describe('gender', () => {
    const boy = (id: string) => student(id, { gender: 'boy' });
    const girl = (id: string) => student(id, { gender: 'girl' });
    const diverse = (id: string) => student(id, { gender: 'diverse' });

    it('reads a plan as balanced as the class allows as 100 %', () => {
      // Three boys and one girl: one desk can be mixed, the other cannot.
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[boy('b1'), girl('g1')], [boy('b2'), boy('b3')], []],
        { preferGenderMix: 2 },
      );
      expect(percentage('preferGenderMix')).toBe(100);
    });

    it('counts two diverse students at a desk like two boys', () => {
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[diverse('d1'), diverse('d2')], [boy('b1'), girl('g1')], []],
        { preferGenderMix: 2 },
      );
      expect(percentage('preferGenderMix')).toBe(50);
    });

    it('lets one diverse student leave a group table balanced', () => {
      const { percentage } = fulfilment(
        room([table(600, 100, 'group6')]),
        [
          [
            boy('b1'),
            boy('b2'),
            boy('b3'),
            girl('g1'),
            girl('g2'),
            diverse('d'),
          ],
        ],
        { preferGenderMix: 2 },
      );
      expect(percentage('preferGenderMix')).toBe(100);
    });

    it('counts single desks pushed together in a row as double desks', () => {
      const weights = { preferGenderMix: 2 };
      // Two girls and a boy: the boy between them balances both joins.
      const between = fulfilment(
        SINGLES_PUSHED_TOGETHER,
        [[girl('g1')], [boy('b')], [girl('g2')]],
        weights,
      );
      const atTheEnd = fulfilment(
        SINGLES_PUSHED_TOGETHER,
        [[girl('g1')], [girl('g2')], [boy('b')]],
        weights,
      );

      expect(between.percentage('preferGenderMix')).toBe(100);
      expect(atTheEnd.percentage('preferGenderMix')).toBe(50);
      expect(atTheEnd.stats.criteria.preferGenderMix?.seats.get(0)).toBe(0);
    });

    it('counts the join of double desks pushed together end to end', () => {
      const weights = { preferGenderMix: 2 };
      const alternating = fulfilment(
        DESKS_PUSHED_TOGETHER,
        [
          [boy('b1'), girl('g1')],
          [boy('b2'), girl('g2')],
        ],
        weights,
      );
      const mirrored = fulfilment(
        DESKS_PUSHED_TOGETHER,
        [
          [boy('b1'), girl('g1')],
          [girl('g2'), boy('b2')],
        ],
        weights,
      );

      expect(alternating.percentage('preferGenderMix')).toBe(100);
      // Both desks mixed, the join two girls: two of three.
      expect(mirrored.percentage('preferGenderMix')).toBeCloseTo(66.67, 1);
    });
  });

  describe('performance', () => {
    const strong = (id: string) => student(id, { performanceStrong: true });
    const weak = (id: string) => student(id, { performanceWeak: true });

    it('counts tutoring pairs against the pairs the class has in it', () => {
      // One strong, two weak: one tutoring pair is all there can be.
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [[strong('s'), weak('w1')], [weak('w2'), student('n')], []],
        { peerTutoring: 3 },
      );
      expect(percentage('peerTutoring')).toBe(100);
    });

    it('has no case at single desks, where no pair can sit', () => {
      const { criteria } = fulfilment(
        SINGLES_SIDE_BY_SIDE,
        [[strong('s')], [weak('w')], [student('n')]],
        { peerTutoring: 3 },
      );
      expect(criteria).toEqual([]);
    });

    it('counts single desks pushed together in a row as pairs', () => {
      const tutoring = (arrangement: SeatingArrangement) =>
        fulfilment(SINGLES_PUSHED_TOGETHER, arrangement, {
          peerTutoring: 3,
        }).percentage('peerTutoring');

      expect(tutoring([[strong('s')], [weak('w')], [student('n')]])).toBe(100);
      expect(tutoring([[strong('s')], [student('n')], [weak('w')]])).toBe(0);
    });

    it('counts two of one level at a join as a pair of their own', () => {
      const homogeneous = (arrangement: SeatingArrangement) =>
        fulfilment(SINGLES_PUSHED_TOGETHER, arrangement, {
          homogeneousPerformanceGroups: 3,
        }).percentage('homogeneousPerformanceGroups');

      expect(homogeneous([[weak('w1')], [weak('w2')], [student('n')]])).toBe(
        100,
      );
      expect(homogeneous([[weak('w1')], [student('n')], [weak('w2')]])).toBe(0);
    });

    it('lets a desk seat a pair at each of its joins', () => {
      // Single, desk, single in a row: the desk's two students each pair
      // with the single beside them, which beats pairing the desk itself.
      const scene = room([
        table(600, 100, 'single'),
        table(600, 165),
        table(600, 295, 'single'),
      ]);
      const { percentage } = fulfilment(
        scene,
        [[strong('s1')], [weak('w1'), weak('w2')], [strong('s2')]],
        { peerTutoring: 3 },
      );

      expect(percentage('peerTutoring')).toBe(100);
    });
  });

  describe('language support', () => {
    it('reads every student needing support beside a strong speaker as 100 %', () => {
      const daz = (id: string) => student(id, { languageSkill: 'daz' });
      const native = (id: string) => student(id, { languageSkill: 'native' });
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [
          [daz('d1'), native('n1')],
          [native('n2'), native('n3')],
          [native('n4'), native('n5')],
        ],
        { preferLanguageMixing: 4 },
      );
      expect(percentage('preferLanguageMixing')).toBe(100);
    });
  });

  describe('front seats', () => {
    it('counts the front rows that hold every student needing one', () => {
      const front = (id: string) => student(id, { needsFrontSeat: true });
      // The front row has two seats for three students: the row behind it
      // is as far forward as the third can sit.
      const { percentage } = fulfilment(
        DESK_BEHIND_DESK,
        [
          [front('f1'), front('f2')],
          [front('f3'), student('x')],
        ],
        { preferFrontForNeedsFrontSeat: 8 },
      );
      expect(percentage('preferFrontForNeedsFrontSeat')).toBe(100);
    });

    it('counts a student needing a front seat at the back as unmet', () => {
      const { percentage } = fulfilment(
        DESK_BEHIND_DESK,
        [
          [student('x'), student('y')],
          [student('f', { needsFrontSeat: true }), null],
        ],
        { preferFrontForNeedsFrontSeat: 8 },
      );
      expect(percentage('preferFrontForNeedsFrontSeat')).toBe(0);
    });
  });

  describe('tables pushed together', () => {
    /**
     * A desk and a desk turned against its side: one group of four, and a
     * desk apart, so two students could sit apart.
     */
    const L_ISLAND = room([
      table(300, 100),
      { ...table(392.5, 62.5), rotation: 90 },
      table(300, 400),
    ]);
    const DESKS_APART = room([table(300, 100), table(300, 400)]);
    const leader = (id: string) => student(id, { socialRole: 'leader' });

    it('spreads the roles over the group, not over each desk', () => {
      const settings = { distributeSocialRoles: 5 };
      const together = fulfilment(
        L_ISLAND,
        [[leader('a'), student('x')], [leader('b'), student('y')], []],
        settings,
      ).percentage('distributeSocialRoles');
      const apart = fulfilment(
        DESKS_APART,
        [
          [leader('a'), student('x')],
          [leader('b'), student('y')],
        ],
        settings,
      ).percentage('distributeSocialRoles');

      // Two leaders and two tables, but the role sits at one of them.
      expect(together).toBe(50);
      expect(apart).toBe(100);
    });

    it('counts restless students round the corner of the join as close', () => {
      const { percentage } = fulfilment(
        L_ISLAND,
        [
          [student('a', { restless: true }), null],
          [null, student('b', { restless: true })],
          [],
        ],
        { avoidRestlessTogether: 5 },
      );
      // Round a corner: 1 − 0.8 for each of the two.
      expect(percentage('avoidRestlessTogether')).toBeCloseTo(20);
    });
  });

  describe('window and door seats', () => {
    const settings = { preferWindowSeats: 5 };
    const wantsWindow = (id: string) => student(id, { prefersWindow: true });

    it('counts the nearest seat the room has in full', () => {
      const { percentage } = fulfilment(
        DESKS_FROM_THE_WINDOW,
        [[wantsWindow('w'), null], [], []],
        settings,
      );
      expect(percentage('preferWindowSeats')).toBe(100);
    });

    it('counts as many nearest seats in full as students want one', () => {
      const { percentage } = fulfilment(
        DESKS_FROM_THE_WINDOW,
        [[wantsWindow('a'), wantsWindow('b')], [wantsWindow('c'), null], []],
        settings,
      );
      expect(percentage('preferWindowSeats')).toBe(100);
    });

    it('counts a seat farther than the room allows in part, the farthest not', () => {
      const middle = fulfilment(
        DESKS_FROM_THE_WINDOW,
        [[], [wantsWindow('w'), null], []],
        settings,
      ).percentage('preferWindowSeats');
      expect(middle).toBeGreaterThan(0);
      expect(middle).toBeLessThan(100);
      const farthest = fulfilment(
        DESKS_FROM_THE_WINDOW,
        [[], [], [wantsWindow('w'), null]],
        settings,
      ).percentage('preferWindowSeats');
      expect(farthest).toBe(0);
    });
  });

  describe('what the class allows', () => {
    const daz = (id: string) => student(id, { languageSkill: 'daz' });
    const native = (id: string) => student(id, { languageSkill: 'native' });
    const restless = (id: string) => student(id, { restless: true });
    const small = (id: string) => student(id, { height: 'small' });
    const leader = (id: string) => student(id, { socialRole: 'leader' });

    it('leaves strong speakers without a student needing support out', () => {
      const { percentage } = fulfilment(
        DESKS_IN_A_ROW,
        [
          [daz('d'), native('n1')],
          [native('n2'), student('x')],
          [native('n3'), student('y')],
        ],
        { preferLanguageMixing: 4 },
      );
      expect(percentage('preferLanguageMixing')).toBe(100);
    });

    it('counts language support against the seats one strong speaker reaches', () => {
      const settings = { preferLanguageMixing: 4 };
      const best = fulfilment(
        DESKS_IN_A_ROW,
        [
          [daz('d1'), native('n')],
          [daz('d2'), student('x')],
          [daz('d3'), student('y')],
        ],
        settings,
      ).percentage('preferLanguageMixing');
      const apart = fulfilment(
        DESKS_IN_A_ROW,
        [
          [native('n'), student('x')],
          [daz('d1'), student('y')],
          [daz('d2'), daz('d3')],
        ],
        settings,
      ).percentage('preferLanguageMixing');
      expect(best).toBe(100);
      expect(apart).toBe(0);
    });

    it('counts restless students against the best spread over the desks', () => {
      const settings = { avoidRestlessTogether: 5 };
      const spread = fulfilment(
        DESKS_IN_A_ROW,
        [
          [restless('r1'), restless('r2')],
          [restless('r3'), student('x')],
          [restless('r4'), student('y')],
        ],
        settings,
      ).percentage('avoidRestlessTogether');
      const paired = fulfilment(
        DESKS_IN_A_ROW,
        [
          [restless('r1'), restless('r2')],
          [restless('r3'), restless('r4')],
          [student('x'), student('y')],
        ],
        settings,
      ).percentage('avoidRestlessTogether');
      expect(spread).toBe(100);
      expect(paired).toBe(0);
    });

    it('counts small students against the seats at the front', () => {
      const { percentage } = fulfilment(
        DESK_BEHIND_DESK,
        [
          [small('s1'), small('s2')],
          [small('s3'), student('x')],
        ],
        { preferFrontForSmallerStudents: 5 },
      );
      expect(percentage('preferFrontForSmallerStudents')).toBe(100);
    });

    it('counts wishes against the seats round one wished classmate', () => {
      const star = student('star');
      const fan = (id: string) => student(id, { wishPartnerIds: ['star'] });
      const settings = { considerWishPartners: 8 };
      // Desks with aisles between: one seat partner is all star can have.
      const best = fulfilment(
        DESKS_IN_A_ROW,
        [
          [fan('f1'), star],
          [fan('f2'), student('x')],
          [fan('f3'), student('y')],
        ],
        settings,
      ).percentage('considerWishPartners');
      const apart = fulfilment(
        DESKS_IN_A_ROW,
        [
          [fan('f1'), fan('f2')],
          [star, student('x')],
          [fan('f3'), student('y')],
        ],
        settings,
      ).percentage('considerWishPartners');
      expect(best).toBe(100);
      expect(apart).toBe(0);
    });

    it('counts a chain of one-sided wishes against the seat partners there are', () => {
      // a → b → c → d → e: at desks apart, one of two can sit beside the one
      // wished for.
      const [a, b, c, d, e] = ['b', 'c', 'd', 'e', 'f'].map((next, index) =>
        student(['a', 'b', 'c', 'd', 'e'][index]!, { wishPartnerIds: [next] }),
      );
      const f = student('f');
      const settings = { considerWishPartners: 8 };
      const read = (plan: SeatingArrangement) =>
        fulfilment(DESKS_IN_A_ROW, plan, settings).percentage(
          'considerWishPartners',
        );
      expect(
        read([
          [a!, b!],
          [c!, d!],
          [e!, f],
        ]),
      ).toBe(100);
      expect(
        read([
          [a!, c!],
          [b!, d!],
          [e!, f],
        ]),
      ).toBeCloseTo(33.33, 1);
    });

    it('forgives the repetition no plan can avoid', () => {
      const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => student(id));
      const used = (seating: SeatingArrangement, day: number): PlanUsage => {
        const pairs = collectSeatingPairKeys(seating, null);
        return {
          id: `u${day}`,
          fingerprint: computePlanFingerprint(pairs),
          pairs,
          firstSeenAt: `2026-10-0${day}T08:00:00.000Z`,
          lastSeenAt: `2026-10-0${day}T08:00:00.000Z`,
          sources: ['presented'],
          confidence: 1,
        };
      };
      // Everybody sat with everybody; a and b longest ago, then c and d.
      const planUsage = [
        used(
          [
            [a!, b!],
            [c!, null],
          ],
          1,
        ),
        used(
          [
            [c!, d!],
            [a!, null],
          ],
          2,
        ),
        used(
          [
            [a!, c!],
            [b!, d!],
          ],
          3,
        ),
        // Apart, so the plan read below is none of these.
        used(
          [
            [a!, d!],
            [b!, null],
          ],
          4,
        ),
        used(
          [
            [b!, c!],
            [d!, null],
          ],
          5,
        ),
      ];
      const read = (plan: SeatingArrangement) =>
        fulfilment(
          DESK_BEHIND_DESK,
          plan,
          { avoidPreviousPairs: 6 },
          { planUsage },
        ).percentage('avoidPreviousPairs');
      expect(
        read([
          [a!, b!],
          [c!, d!],
        ]),
      ).toBe(100);
      const newest = read([
        [a!, d!],
        [b!, c!],
      ]);
      expect(newest).toBeGreaterThan(0);
      expect(newest).toBeLessThan(100);
    });

    it('counts a role against the tables there are, not its clusters', () => {
      const settings = { distributeSocialRoles: 5 };
      const spread = fulfilment(
        DESKS_IN_A_ROW,
        [
          [leader('l1'), leader('l2')],
          [leader('l3'), student('x')],
          [leader('l4'), student('y')],
        ],
        settings,
      ).percentage('distributeSocialRoles');
      const twoTables = fulfilment(
        DESKS_IN_A_ROW,
        [
          [leader('l1'), leader('l2')],
          [leader('l3'), leader('l4')],
          [student('x'), student('y')],
        ],
        settings,
      ).percentage('distributeSocialRoles');
      expect(spread).toBe(100);
      expect(twoTables).toBeCloseTo(66.67, 1);
    });
  });

  describe('getTopFulfilledCriteria', () => {
    it('lists a criterion only while it carries weight and has a case', () => {
      const { criteria } = fulfilment(
        DESKS_IN_A_ROW,
        [[student('x'), student('y')], [], []],
        { avoidRestlessTogether: 5, considerWishPartners: 8 },
      );
      expect(criteria).toEqual([]);
    });

    it('measures window seats without a count', () => {
      const { criteria } = fulfilment(
        DESKS_IN_A_ROW,
        [[student('w', { prefersWindow: true }), null], [], []],
        { preferWindowSeats: 3 },
      );
      const windows = criteria.find(
        (criterion) => criterion.key === 'preferWindowSeats',
      );
      expect(windows?.percentage).toBeGreaterThan(0);
      expect(windows?.count).toBeUndefined();
    });

    it('keeps the inspector order and honours a limit', () => {
      const ada = student('ada', {
        wishPartnerIds: ['alan'],
        restless: true,
        gender: 'girl',
      });
      const alan = student('alan', { restless: true, gender: 'boy' });
      const settings = {
        considerWishPartners: 8,
        avoidRestlessTogether: 5,
        preferGenderMix: 2,
      };
      const { criteria } = fulfilment(
        DESKS_IN_A_ROW,
        [[ada, alan], [], []],
        settings,
      );
      expect(criteria.map((criterion) => criterion.key)).toEqual([
        'preferGenderMix',
        'avoidRestlessTogether',
        'considerWishPartners',
      ]);
      const stats = calculateSeatingStatistics(
        [[ada, alan], [], []],
        [ada, alan],
        { ...neutralSettings, ...settings },
        [],
        DESKS_IN_A_ROW,
      );
      expect(
        getTopFulfilledCriteria(stats, { ...neutralSettings, ...settings }, 1),
      ).toHaveLength(1);
    });
  });
});
