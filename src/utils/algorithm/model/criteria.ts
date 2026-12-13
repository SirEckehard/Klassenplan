// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * What every criterion costs, in one place (decision 0031).
 *
 * A criterion is written down once here, in up to six shapes: a `pair` term
 * for two students in a given seat relation, a `seat` term for a student on a
 * seat, a `table` term for who shares a table, the `join` term for who sits
 * at a join of desks pushed together in a row, the language term, which asks
 * who sits around a student, and the hand term, which asks who sits to a
 * left-hander's left. The construction, the refinement and the
 * fulfilment the teacher reads (`fulfilment.ts`) all go through these
 * functions — none of them keeps a definition of its own. Lower is better:
 * a penalty is positive, a reward negative.
 */
import type { MixSettings, SocialRole, Student } from '@/types';
import { CRITERION_WEIGHTS, RELATION_WEIGHTS } from '@/utils';
import {
  seatPairKey,
  seatStudentIdentifier,
  type PlanExperience,
  type PreviousPairWeights,
} from '@/utils/pairs';
import {
  getAvoidPartnerIds,
  getWishPartnerIds,
} from '@/utils/student/partnerUtils';
import { resolvePerformanceCriterion } from '../../mixSettings';
import { toleratesRowBehind } from './frontPool';
import { SEAT_RELATION_KINDS, kindIndex } from './seatRelations';

/** The weight every criterion carries in a mix; 0 where it is off. */
export interface CriterionWeights {
  wish: number;
  avoid: number;
  previous: number;
  experience: number;
  restless: number;
  concentration: number;
  concentrationNearRestless: number;
  shy: number;
  gender: number;
  peerTutoring: number;
  homogeneous: number;
  front: number;
  height: number;
  window: number;
  door: number;
  freeNeighbour: number;
  leftHanded: number;
  language: number;
  roles: number;
}

/**
 * The weights of the settings. Only one performance criterion applies — the
 * one `resolvePerformanceCriterion` picks (decision 0013).
 */
export const resolveCriterionWeights = (
  settings: Partial<MixSettings>,
): CriterionWeights => {
  const performance = resolvePerformanceCriterion(settings);
  return {
    wish: settings.considerWishPartners ?? 0,
    avoid: settings.avoidConflictPartners ?? 0,
    previous: settings.avoidPreviousPairs ?? 0,
    experience: settings.considerPlanFeedback ?? 0,
    restless: settings.avoidRestlessTogether ?? 0,
    concentration: settings.avoidConcentrationTogether ?? 0,
    concentrationNearRestless: settings.avoidConcentrationNearRestless ?? 0,
    shy: settings.avoidShyAlone ?? 0,
    gender: settings.preferGenderMix ?? 0,
    peerTutoring:
      performance === 'peerTutoring' ? (settings.peerTutoring ?? 0) : 0,
    homogeneous:
      performance === 'homogeneousPerformanceGroups'
        ? (settings.homogeneousPerformanceGroups ?? 0)
        : 0,
    front: settings.preferFrontForNeedsFrontSeat ?? 0,
    height: settings.preferFrontForSmallerStudents ?? 0,
    window: settings.preferWindowSeats ?? 0,
    door: settings.preferDoorSeats ?? 0,
    freeNeighbour: settings.keepNeighbourSeatFree ?? 0,
    leftHanded: settings.seatLeftHandersLeft ?? 0,
    language: settings.preferLanguageMixing ?? 0,
    roles: settings.distributeSocialRoles ?? 0,
  };
};

/** Gender codes: every gender is one of its own; -1 is "not stated". */
const GENDER_CODES = { boy: 0, girl: 1, diverse: 2 } as const;
export const GENDER_COUNT = 3;

/** What the terms ask of a student, read once per mix. */
export interface StudentFacts {
  /** The identifier history pair keys are built from */
  key: string;
  id: string;
  /** Index into the genders, -1 when none is stated */
  gender: number;
  restless: boolean;
  shy: boolean;
  concentration: boolean;
  needsFront: boolean;
  strong: boolean;
  weak: boolean;
  height: 'small' | 'tall' | null;
  prefersWindow: boolean;
  prefersDoor: boolean;
  /** Needs the seats beside them free */
  freeNeighbour: boolean;
  leftHanded: boolean;
  languageStrong: boolean;
  languageNeedsSupport: boolean;
  role: SocialRole | null;
  /** 1 plus a half for every special need: weighs a clash at this student */
  special: number;
  /** Place in the wish list, by the other student's id */
  wishRank: Map<string, number>;
  /** Place in the distance list, by the other student's id */
  avoidRank: Map<string, number>;
}

const rankMap = (ids: string[], self: string): Map<string, number> => {
  const ranks = new Map<string, number>();
  ids.forEach((id, index) => {
    if (id !== self && !ranks.has(id)) ranks.set(id, index);
  });
  return ranks;
};

export const studentFacts = (student: Student): StudentFacts => {
  let special = 1;
  if (student.restless) special += 0.5;
  if (student.shy) special += 0.5;
  if (student.concentrationIssues) special += 0.5;
  if (student.needsFrontSeat) special += 0.5;
  const level = student.languageSkill;
  return {
    key: seatStudentIdentifier(student),
    id: student.id,
    gender: student.gender ? GENDER_CODES[student.gender] : -1,
    restless: Boolean(student.restless),
    shy: Boolean(student.shy),
    concentration: Boolean(student.concentrationIssues),
    needsFront: Boolean(student.needsFrontSeat),
    strong: Boolean(student.performanceStrong),
    weak: Boolean(student.performanceWeak) && !student.performanceStrong,
    height:
      student.height === 'small' || student.height === 'tall'
        ? student.height
        : null,
    prefersWindow: Boolean(student.prefersWindow),
    prefersDoor: Boolean(student.prefersDoor),
    freeNeighbour: Boolean(student.needsFreeNeighbourSeat),
    leftHanded: Boolean(student.leftHanded),
    languageStrong: level === 'native' || level === 'fluent',
    languageNeedsSupport: level === 'beginner' || level === 'daz',
    role: student.socialRole ?? null,
    special,
    wishRank: rankMap(getWishPartnerIds(student), student.id),
    avoidRank: rankMap(getAvoidPartnerIds(student), student.id),
  };
};

const RELATION_WEIGHT_BY_KIND = SEAT_RELATION_KINDS.map(
  (kind) => RELATION_WEIGHTS[kind],
);

/** How closely a relation kind ties two seats; see `RELATION_WEIGHTS`. */
export const relationWeight = (kind: number): number =>
  RELATION_WEIGHT_BY_KIND[kind] ?? 0;

const PARTNER = kindIndex('partner');
const CORNER = kindIndex('corner');
const OPPOSITE = kindIndex('opposite');
const TABLE = kindIndex('table');
const BESIDE = kindIndex('beside');

/** The kinds that make two students table mates: a pair the history keeps. */
export const isTableKind = (kind: number): boolean =>
  kind === PARTNER || kind === CORNER || kind === OPPOSITE || kind === TABLE;

/** The kinds within which somebody does not sit alone or gets support. */
export const isCloseKind = (kind: number): boolean =>
  isTableKind(kind) || kind === BESIDE;

/**
 * The kinds that sit directly beside a student, at the same edge of a table
 * or at the next table with no aisle between: the seats a student needing
 * them free wants empty (decision 0043).
 */
export const isNeighbourKind = (kind: number): boolean =>
  kind === PARTNER || kind === BESIDE;

const rankFactor = (factors: readonly number[], rank: number): number =>
  factors[rank] ?? factors[factors.length - 1] ?? 1;

/** Whether each of the two wishes the other while wishes count. */
export const wishEachOther = (
  weights: CriterionWeights,
  a: StudentFacts,
  b: StudentFacts,
): boolean => weights.wish > 0 && a.wishRank.has(b.id) && b.wishRank.has(a.id);

/**
 * The reward one directed wish earns: none while the wished classmate keeps a
 * distance from the wisher and distance wishes count — then avoiding wins.
 */
const directedWish = (
  weights: CriterionWeights,
  from: StudentFacts,
  to: StudentFacts,
): number => {
  const rank = from.wishRank.get(to.id);
  if (rank === undefined) return 0;
  if (weights.avoid > 0 && to.avoidRank.has(from.id)) return 0;
  return rankFactor(CRITERION_WEIGHTS.wishRank, rank);
};

const directedAvoid = (from: StudentFacts, to: StudentFacts): number => {
  const rank = from.avoidRank.get(to.id);
  return rank === undefined ? 0 : rankFactor(CRITERION_WEIGHTS.avoidRank, rank);
};

/**
 * Whether two students sat together in a plan that went well while
 * "Erfahrung" counts (decision 0054).
 */
export const wentWellTogether = (
  weights: CriterionWeights,
  experience: PlanExperience,
  a: StudentFacts,
  b: StudentFacts,
): boolean =>
  weights.experience > 0 && experience.good.has(seatPairKey(a.key, b.key));

/**
 * How much the history counts a pair (decision 0033): fully, and while wishes
 * count `mutualWishRepetition` for two students who wish each other — a
 * friendship the class asked for holds longer. A one-sided wish counts in
 * full, so the wished classmate is not tied to the one who wished, and a
 * student with several wishes takes them in turn. Two who sat together in a
 * plan that went well count `goodPlanRepetition` while "Erfahrung" counts
 * (decision 0054).
 */
const historyFactor = (
  weights: CriterionWeights,
  experience: PlanExperience,
  a: StudentFacts,
  b: StudentFacts,
): number => {
  if (wishEachOther(weights, a, b)) {
    return CRITERION_WEIGHTS.mutualWishRepetition;
  }
  return wentWellTogether(weights, experience, a, b)
    ? CRITERION_WEIGHTS.goodPlanRepetition
    : 1;
};

/** How much a pair did not work at a table, see `buildPlanExperience`. */
export const experienceWeight = (
  experience: PlanExperience,
  a: StudentFacts,
  b: StudentFacts,
): number => experience.poor.get(seatPairKey(a.key, b.key)) ?? 0;

/** No feedback: what a model without the plans in use reads. */
const NO_EXPERIENCE: PlanExperience = {
  poor: new Map(),
  groups: [],
  good: new Set(),
};

/** The history weight of a pair, see `buildPreviousPairs`. */
export const historyWeight = (
  previousPairs: PreviousPairWeights,
  a: StudentFacts,
  b: StudentFacts,
): number => previousPairs.get(seatPairKey(a.key, b.key)) ?? 0;

/**
 * The pair term: what it costs that `a` and `b` sit in relation `kind`.
 * Symmetric in `a` and `b`, which is what lets the refinement count every
 * relation once and still compute a swap exactly.
 */
export const pairTerm = (
  weights: CriterionWeights,
  previousPairs: PreviousPairWeights,
  a: StudentFacts,
  b: StudentFacts,
  kind: number,
  experience: PlanExperience = NO_EXPERIENCE,
): number => {
  const closeness = relationWeight(kind);
  if (closeness === 0) return 0;
  let score = 0;

  if (weights.wish > 0) {
    score -=
      weights.wish *
      closeness *
      (directedWish(weights, a, b) + directedWish(weights, b, a));
  }
  if (weights.avoid > 0) {
    score +=
      weights.avoid *
      CRITERION_WEIGHTS.avoid *
      closeness *
      (directedAvoid(a, b) + directedAvoid(b, a));
  }

  const special = Math.max(a.special, b.special);
  if (weights.restless > 0 && a.restless && b.restless) {
    score += weights.restless * closeness * special;
  }
  if (weights.concentration > 0 && a.concentration && b.concentration) {
    score += weights.concentration * closeness * special;
  }
  if (
    weights.concentrationNearRestless > 0 &&
    ((a.concentration && b.restless) || (b.concentration && a.restless))
  ) {
    score += weights.concentrationNearRestless * closeness * special;
  }

  // Every classmate directly beside a student needing that seat free, in
  // full whatever the relation's closeness: the seat is taken or it is not.
  if (weights.freeNeighbour > 0 && isNeighbourKind(kind)) {
    const needing = (a.freeNeighbour ? 1 : 0) + (b.freeNeighbour ? 1 : 0);
    if (needing > 0) {
      score +=
        weights.freeNeighbour * CRITERION_WEIGHTS.freeNeighbour * needing;
    }
  }

  if (
    weights.gender > 0 &&
    (kind === PARTNER || kind === CORNER || kind === BESIDE) &&
    a.gender >= 0 &&
    a.gender === b.gender
  ) {
    score += weights.gender * CRITERION_WEIGHTS.gender.samePair * closeness;
  }

  if (isTableKind(kind)) {
    if (weights.previous > 0) {
      score +=
        weights.previous *
        historyWeight(previousPairs, a, b) *
        historyFactor(weights, experience, a, b) *
        closeness;
    }
    if (weights.experience > 0) {
      score +=
        weights.experience *
        CRITERION_WEIGHTS.experience *
        experienceWeight(experience, a, b) *
        closeness;
    }
    const mixed = (a.strong && b.weak) || (a.weak && b.strong);
    const sameLevel = (a.strong && b.strong) || (a.weak && b.weak);
    if (weights.peerTutoring > 0) {
      if (mixed) score -= weights.peerTutoring * closeness;
      else if (sameLevel) score += weights.peerTutoring * closeness;
    }
    if (weights.homogeneous > 0) {
      if (sameLevel) score -= weights.homogeneous * closeness;
      else if (mixed) score += weights.homogeneous * closeness;
    }
  }

  return score;
};

/** Where a seat is, for the terms that ask where a student sits. */
export interface SeatPlace {
  /** 0 at the back to 1 at the front; see `SeatLayout.depth` */
  depth: number;
  /** Rows behind the front rows, 0 within them; see `frontRowsOf` */
  frontRows: number;
  /** How many of those rows still count as front seats */
  frontTolerance: number;
  /** Distance to the nearest window and door, scaled to 0..1, or null */
  window: number | null;
  door: number | null;
  /** Whether a seat of the same table or directly beside counts as taken */
  hasCloseNeighbour: boolean;
}

/**
 * What a seat costs a student needing a front seat below "Sehr wichtig", by
 * the rows it lies behind the front rows: nothing within them, a little in
 * the row that still counts as a front seat, then steeply more.
 */
export const frontSeatCost = ({
  frontRows,
  frontTolerance,
}: Pick<SeatPlace, 'frontRows' | 'frontTolerance'>): number => {
  if (frontRows <= 0) return 0;
  if (frontRows <= frontTolerance) return CRITERION_WEIGHTS.front.toleratedRow;
  return (
    1 + CRITERION_WEIGHTS.front.furtherRow * (frontRows - frontTolerance - 1)
  );
};

/**
 * The seat term: what it costs that a student sits on this seat — the front
 * seats a student needs, body height, window and door, and sitting alone.
 */
export const seatTerm = (
  weights: CriterionWeights,
  student: StudentFacts,
  place: SeatPlace,
): number => {
  let score = 0;
  if (weights.front > 0 && student.needsFront) {
    // "Sehr wichtig" holds the student to the front rows (`frontPool.ts`) and
    // draws them to the board within them; below it the rows decide.
    if (toleratesRowBehind(weights.front)) {
      score += weights.front * frontSeatCost(place) * student.special;
    } else {
      score -= weights.front * place.depth * student.special;
    }
  }
  if (weights.height > 0 && student.height) {
    const towardsTheirEnd =
      student.height === 'small' ? place.depth : 1 - place.depth;
    score -= weights.height * CRITERION_WEIGHTS.height * towardsTheirEnd;
  }
  if (weights.window > 0 && student.prefersWindow && place.window !== null) {
    score += weights.window * place.window;
  }
  if (weights.door > 0 && student.prefersDoor && place.door !== null) {
    score += weights.door * place.door;
  }
  if (weights.shy > 0 && student.shy && !place.hasCloseNeighbour) {
    score += weights.shy * student.special;
  }
  return score;
};

/**
 * The hand term: what it costs that `left` sits directly to the left of a
 * left-hander (`SeatLayout.leftOf`). A right-hander there writes with the
 * elbow the left-hander needs; another left-hander keeps it away, and an
 * empty seat or the table's edge costs nothing.
 */
export const handTerm = (
  weights: CriterionWeights,
  student: StudentFacts,
  left: StudentFacts | null,
): number =>
  weights.leftHanded > 0 && student.leftHanded && left && !left.leftHanded
    ? weights.leftHanded * CRITERION_WEIGHTS.leftHanded
    : 0;

/** Students with a stated gender, by gender, and how far the largest leads. */
export const genderExcess = (counts: readonly number[]): number => {
  let known = 0;
  let largest = 0;
  for (const count of counts) {
    known += count;
    if (count > largest) largest = count;
  }
  if (known < 2) return 0;
  return Math.max(0, largest - Math.ceil(known / 2));
};

/**
 * What an excess costs a table, in students: the first in full, every one
 * after it `furtherExcess`. Linear, the tables' excesses of a class add up to
 * the same however the smaller gender is spread, and the mixing could not
 * tell one girl at each of four tables from two at each of two.
 */
const genderExcessCost = (excess: number): number =>
  excess > 0 ? 1 + CRITERION_WEIGHTS.gender.furtherExcess * (excess - 1) : 0;

/** Role counts at a table, in the order the role terms read them. */
export interface RoleCounts {
  mediator: number;
  leader: number;
  loner: number;
  socialHub: number;
}

const roleTerm = (weights: CriterionWeights, roles: RoleCounts): number => {
  const w = weights.roles;
  const factors = CRITERION_WEIGHTS.socialRole;
  let score = 0;
  if (roles.leader > 1) score += w * factors.leaderCluster * (roles.leader - 1);
  if (roles.socialHub > 1) {
    score += w * factors.socialHubCluster * (roles.socialHub - 1);
  }
  if (roles.loner > 1) score += w * factors.lonerCluster * (roles.loner - 1);
  if (roles.mediator > 1) {
    score += w * factors.mediatorSpread * (roles.mediator - 1);
  }
  if (roles.loner > 0 && (roles.mediator > 0 || roles.socialHub > 0)) {
    score -= w * factors.lonerSupport;
  }
  if (roles.leader > 0 && roles.mediator > 0) {
    score -= w * factors.leaderWithMediator;
  }
  return score;
};

/** What it costs that one gender holds more than half of the students. */
const genderMixTerm = (
  weights: CriterionWeights,
  members: readonly StudentFacts[],
): number => {
  if (weights.gender <= 0) return 0;
  const counts = [0, 0, 0];
  for (const member of members) {
    if (member.gender >= 0) counts[member.gender]!++;
  }
  return (
    weights.gender *
    CRITERION_WEIGHTS.gender.tableExcess *
    genderExcessCost(genderExcess(counts))
  );
};

/**
 * The table term: what the composition of one table group costs — a table, or
 * tables pushed together round a corner or face to face — no gender holds
 * more than half of it, and the social roles spread out.
 */
export const tableTerm = (
  weights: CriterionWeights,
  members: readonly StudentFacts[],
): number => {
  if (members.length < 2) return 0;
  let score = genderMixTerm(weights, members);
  if (weights.roles > 0) {
    const roles: RoleCounts = {
      mediator: 0,
      leader: 0,
      loner: 0,
      socialHub: 0,
    };
    for (const member of members) {
      if (member.role) roles[member.role]++;
    }
    score += roleTerm(weights, roles);
  }
  return score;
};

/**
 * The join term: what the make-up of the two seats at a join of tables pushed
 * together in a row costs (`SeatLayout.joins`) — as much as at a double desk,
 * where the two would be seat partners too. Gender alone: tutoring is a pair
 * term already, and the roles spread over groups, which a row is not.
 */
export const joinTerm = (
  weights: CriterionWeights,
  a: StudentFacts,
  b: StudentFacts,
): number => genderMixTerm(weights, [a, b]);

/**
 * The language term of a student needing support: a reward by how closely the
 * nearest strong speaker sits — seat partner, the same table, directly beside.
 * `closeness` is the weight of the closest such relation, 0 without one.
 */
export const languageTerm = (
  weights: CriterionWeights,
  student: StudentFacts,
  closeness: number,
): number =>
  weights.language > 0 && student.languageNeedsSupport
    ? -weights.language * CRITERION_WEIGHTS.languageSupport * closeness
    : 0;
