// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * How well a plan meets each criterion, read from the same terms the mixing
 * optimises (decision 0031).
 *
 * Every criterion is a set of cases — a student who needs something, a wish,
 * a table — and every case gets a credit from 0 to 1 by the same relation
 * weights the score uses: a restless student whose restless seat partner
 * costs the plan the most gets 0, one with a restless classmate directly
 * behind gets 0.7. The percentage is the mean credit, so a plan the mixing
 * could not improve on a criterion reads as 100 %: where the class's make-up
 * or the room caps a criterion (more boys than girls, fewer strong than weak
 * students, single desks with no seat partner to give), the cases are counted
 * against what they allow.
 */
import type { ScalarMixSettingKey } from '@/types';
import { isTableActive } from '@/utils/math/scene';
import {
  experienceWeight,
  genderExcess,
  historyWeight,
  isCloseKind,
  isNeighbourKind,
  isTableKind,
  relationWeight,
  wentWellTogether,
  wishEachOther,
  GENDER_COUNT,
  type SeatPlace,
} from './criteria';
import {
  bestWishCredits,
  closestHelpCredits,
  mostWishedPairs,
  fewestPairsTogether,
  leastRepetition,
  maxMatching,
  mostApartCredits,
  mostBalancedUnits,
} from './bounds';
import { frontRowsOf, toleratesRowBehind } from './frontPool';
import {
  strongSpeakerCloseness,
  groupMembers,
  type ModelContext,
  type Occupants,
} from './objective';

/** The cases of one criterion in a plan. */
export interface CriterionCases {
  /** How many cases the criterion is about */
  total: number;
  /** The sum of their credits, each from 0 to 1 */
  credit: number;
  /** How many cases got full credit */
  full: number;
  /** The lowest credit of the cases each seat (flat index) takes part in */
  seats: Map<number, number>;
  /**
   * The credit is a measure, not a tally — how near the window a seat is — so
   * there is no count of fulfilled cases to show.
   */
  measured?: boolean;
}

export type CriteriaCases = Partial<
  Record<ScalarMixSettingKey, CriterionCases>
>;

class CaseCollector {
  total = 0;
  credit = 0;
  full = 0;
  seats = new Map<number, number>();
  constructor(private readonly measured = false) {}

  add(credit: number, seats: readonly number[]) {
    const bounded = Math.min(1, Math.max(0, credit));
    this.total += 1;
    this.credit += bounded;
    if (bounded >= 1 - 1e-9) this.full += 1;
    this.mark(bounded, seats);
  }

  mark(credit: number, seats: readonly number[]) {
    for (const seat of seats) {
      const known = this.seats.get(seat);
      this.seats.set(
        seat,
        known === undefined ? credit : Math.min(known, credit),
      );
    }
  }

  result(): CriterionCases {
    return {
      total: this.total,
      credit: this.credit,
      full: this.full,
      seats: this.seats,
      ...(this.measured && { measured: true }),
    };
  }
}

/** The closest relation from `seat` to a seat whose student passes `test`. */
const closestTo = (
  context: ModelContext,
  occupants: Occupants,
  seat: number,
  test: (student: number) => boolean,
): number => {
  let closest = 0;
  for (const relation of context.layout.relations[seat]!) {
    const other = occupants[relation.seat]!;
    if (other < 0 || !test(other)) continue;
    closest = Math.max(closest, relationWeight(relation.kind));
  }
  return closest;
};

/**
 * Adds the cases of a criterion whose best credits the class and the room cap
 * (`bounds`, highest first): the credits the plan reached, highest first, each
 * against the bound at its rank. A rank the bound leaves at 0 is no case —
 * nothing could meet it — and every seat keeps its own credit, `raw`, for the
 * highlights.
 */
const addAgainstBounds = (
  collector: CaseCollector,
  reached: Array<[credit: number, raw: number, seats: number[]]>,
  bounds: readonly number[],
) => {
  reached.sort((a, b) => b[0] - a[0]);
  reached.forEach(([credit, raw, seats], rank) => {
    const bound = bounds[rank] ?? 0;
    if (bound > 1e-9) collector.add(credit / bound, []);
    collector.mark(raw, seats);
  });
};

/**
 * Adds cases of which the plan must lose `forced` credit in all, whatever it
 * does: that much is given back to the worst cases first, so a plan that
 * loses no more than it must reads 100 %. Every seat keeps the credit its
 * case had, for the highlights.
 */
const addForgiving = (
  collector: CaseCollector,
  cases: Array<[credit: number, seats: number[]]>,
  forced: number,
) => {
  let left = forced;
  cases.sort((a, b) => a[0] - b[0]);
  for (const [credit, seats] of cases) {
    const given = Math.min(left, 1 - credit);
    left -= given;
    collector.add(credit + given, []);
    collector.mark(credit, seats);
  }
};

/**
 * What the best seat of the tables in the mix offers at each rank, highest
 * first: the closest relation any seat has, the second closest, and so on,
 * among the kinds `include` accepts.
 */
const bestOfferInMix = (
  context: ModelContext,
  include: (kind: number) => boolean,
): number[] => {
  const best: number[] = [];
  for (let seat = 0; seat < context.layout.size; seat++) {
    if (!isSeatInMix(context, seat)) continue;
    context.layout.relations[seat]!.filter(
      (relation) =>
        include(relation.kind) && isSeatInMix(context, relation.seat),
    )
      .map((relation) => relationWeight(relation.kind))
      .sort((a, b) => b - a)
      .forEach((weight, rank) => {
        best[rank] = Math.max(best[rank] ?? 0, weight);
      });
  }
  return best;
};

/**
 * The units of seats bound by table relations — a table group with the desks
 * pushed onto it in a row — among the seats of tables in the mix, empty ones
 * too, since a student may move there; each as the weights between its seats
 * (`mostApartCredits`).
 */
const unitsInMix = (context: ModelContext): number[][][] => {
  const { layout } = context;
  const size = layout.size;
  const unitOf = new Int32Array(size).fill(-1);
  const units: number[][] = [];
  for (let start = 0; start < size; start++) {
    if (!isSeatInMix(context, start) || unitOf[start]! >= 0) continue;
    const seats = [start];
    unitOf[start] = units.length;
    for (let head = 0; head < seats.length; head++) {
      for (const relation of layout.relations[seats[head]!]!) {
        const other = relation.seat;
        if (!isTableKind(relation.kind) || !isSeatInMix(context, other)) {
          continue;
        }
        if (unitOf[other]! >= 0) continue;
        unitOf[other] = units.length;
        seats.push(other);
      }
    }
    units.push(seats);
  }
  return units.map((seats) =>
    seats.map((a) =>
      seats.map((b) => {
        const kind = a === b ? -1 : layout.kindBetween[a * size + b]!;
        return kind >= 0 ? relationWeight(kind) : 0;
      }),
    ),
  );
};

/** Whether a seat belongs to a table in the mix. */
const isSeatInMix = (context: ModelContext, seat: number): boolean => {
  const table = context.scene.tables[context.layout.tableOf[seat]!];
  return table ? isTableActive(table) : false;
};

/**
 * The closest relation the room offers between two seats of tables in the
 * mix, among the kinds `include` accepts: 1 where there are seat partners,
 * 0.5 in a room of single desks set side by side, 0 where nobody sits near
 * anybody. A wish fulfilled as well as the room allows is fulfilled.
 */
const closestTheRoomOffers = (
  context: ModelContext,
  include: (kind: number) => boolean,
): number => {
  const { layout } = context;
  const inMix = (seat: number) => isSeatInMix(context, seat);
  let best = 0;
  for (let seat = 0; seat < layout.size; seat++) {
    if (!inMix(seat)) continue;
    for (const relation of layout.relations[seat]!) {
      if (!include(relation.kind) || !inMix(relation.seat)) continue;
      best = Math.max(best, relationWeight(relation.kind));
    }
  }
  return best;
};

/**
 * How near a window or a door a seat counts, against what the room allows: as
 * many students as want one can sit no nearer than the `count` nearest seats
 * of the tables in the mix, so a seat as near as the last of them — or up to
 * `slack` farther, the gap that still counts as directly beside — is full
 * credit, the room's farthest seat none, and linear between.
 */
const nearnessCredit = (
  context: ModelContext,
  distanceOf: (place: SeatPlace) => number | null,
  count: number,
  slack: number,
): ((distance: number) => number) => {
  const distances: number[] = [];
  for (let seat = 0; seat < context.layout.size; seat++) {
    if (!isSeatInMix(context, seat)) continue;
    const distance = distanceOf(context.places[seat]!);
    if (distance !== null) distances.push(distance);
  }
  distances.sort((a, b) => a - b);
  const nearest = distances[Math.min(count, distances.length) - 1] ?? 0;
  const reach = Math.min(1, nearest + slack);
  return (distance) =>
    reach >= 1 ? 1 : Math.min(1, (1 - distance) / (1 - reach));
};

/**
 * How many students with wishes can sit as close as `closest`, the room's
 * closest relation, to a classmate they wish for: the wishes pairs can meet
 * at once (`mostWishedPairs`), and 2 more for every further seat at that
 * distance a seat has — a student inside a row of desks pushed together has
 * a seat partner on either side and can meet a chain of wishes. The seats
 * counted are the ones with most of them, one per seated student.
 */
const closestWishesMet = (
  context: ModelContext,
  wishers: readonly number[],
  choices: ReadonlyArray<readonly number[]>,
  closest: number,
  seated: number,
): number => {
  if (closest <= 0) return 0;
  const { layout } = context;
  const further: number[] = [];
  let seats = 0;
  for (let seat = 0; seat < layout.size; seat++) {
    if (!isSeatInMix(context, seat)) continue;
    seats += 1;
    const atClosest = layout.relations[seat]!.filter(
      (relation) =>
        isSeatInMix(context, relation.seat) &&
        relationWeight(relation.kind) >= closest - 1e-12,
    ).length;
    if (atClosest > 1) further.push(atClosest - 1);
  }
  const extra = further
    .sort((a, b) => b - a)
    .slice(0, Math.min(seats, seated))
    .reduce((sum, count) => sum + count, 0);
  // Each pair once, by how many of the two wish the other.
  const weightOf = new Map<string, [number, number, number]>();
  wishers.forEach((student, index) => {
    for (const other of choices[index]!) {
      const [a, b] = student < other ? [student, other] : [other, student];
      const key = `${a},${b}`;
      const known = weightOf.get(key);
      if (known) known[2] += 1;
      else weightOf.set(key, [a, b, 1]);
    }
  });
  return (
    mostWishedPairs(context.facts.length, [...weightOf.values()]) + 2 * extra
  );
};

/**
 * The least repetition any plan of the seated students must have in the
 * tables of the mix (`leastRepetition`): per student the weights to every
 * classmate — none for two who wish each other or did well together, who are
 * no case — and per kind of seat its table relations; the empty seats spare
 * the relations the most bordered of them have.
 */
const unavoidableRepetition = (
  context: ModelContext,
  seated: readonly number[],
): number => {
  const { layout, facts, weights } = context;
  const histories = seated.map((i) =>
    seated
      .filter((j) => j !== i)
      .map((j) =>
        wishEachOther(weights, facts[i]!, facts[j]!) ||
        wentWellTogether(weights, context.experience, facts[i]!, facts[j]!)
          ? 0
          : Math.min(
              1,
              historyWeight(context.previousPairs, facts[i]!, facts[j]!),
            ),
      )
      .sort((a, b) => a - b),
  );
  const kinds = new Map<string, number[]>();
  const degrees: number[] = [];
  for (let seat = 0; seat < layout.size; seat++) {
    if (!isSeatInMix(context, seat)) continue;
    const relations = layout.relations[seat]!.filter(
      (relation) =>
        isTableKind(relation.kind) && isSeatInMix(context, relation.seat),
    )
      .map((relation) => relationWeight(relation.kind))
      .sort((a, b) => b - a);
    kinds.set(relations.join(','), relations);
    degrees.push(relations.length);
  }
  const empty = Math.max(0, degrees.length - seated.length);
  const spare = degrees
    .sort((a, b) => b - a)
    .slice(0, empty)
    .reduce((sum, degree) => sum + degree, 0);
  return leastRepetition(histories, [...kinds.values()], spare);
};

/**
 * The cases of every criterion in the plan `occupants` stands for. The context
 * decides which apply: wishes give way to distance wishes while those count,
 * and a pair that wishes to sit together is no repetition while wishes count.
 */
export function evaluateCriteria(
  context: ModelContext,
  occupants: Occupants,
): CriteriaCases {
  const { layout, facts, weights } = context;
  const size = layout.size;
  const seatOf = new Int32Array(facts.length).fill(-1);
  for (let seat = 0; seat < size; seat++) {
    const student = occupants[seat]!;
    if (student >= 0) seatOf[student] = seat;
  }
  const seated: number[] = [];
  for (let student = 0; student < facts.length; student++) {
    if (seatOf[student]! >= 0) seated.push(student);
  }
  const indexById = new Map(facts.map((fact, index) => [fact.id, index]));
  const kindBetween = (a: number, b: number) =>
    layout.kindBetween[a * size + b]!;
  const closenessBetween = (a: number, b: number) => {
    const kind = kindBetween(a, b);
    return kind >= 0 ? relationWeight(kind) : 0;
  };

  const wishReach = closestTheRoomOffers(context, () => true);
  const countSeated = (test: (fact: (typeof facts)[number]) => boolean) =>
    seated.filter((student) => test(facts[student]!)).length;
  const windowCredit = nearnessCredit(
    context,
    (place) => place.window,
    countSeated((fact) => fact.prefersWindow),
    context.nearSlack.window,
  );
  const doorCredit = nearnessCredit(
    context,
    (place) => place.door,
    countSeated((fact) => fact.prefersDoor),
    context.nearSlack.door,
  );
  const languageReach = closestTheRoomOffers(context, isCloseKind);

  const wish = new CaseCollector();
  const avoid = new CaseCollector();
  const restless = new CaseCollector();
  const concentration = new CaseCollector();
  const nearRestless = new CaseCollector();
  const shy = new CaseCollector();
  const front = new CaseCollector();
  const height = new CaseCollector();
  const windowSeats = new CaseCollector(true);
  const doorSeats = new CaseCollector(true);
  const language = new CaseCollector();
  const leftHanders = new CaseCollector();
  // Credits counted against what the class and the room allow, after the
  // walk: restless, concentration and language by rank (`addAgainstBounds`),
  // body height by the seats at the front and at the back.
  const restlessReached: Array<[number, number, number[]]> = [];
  const concentrationReached: Array<[number, number, number[]]> = [];
  const languageReached: Array<[number, number, number[]]> = [];
  // Wishes too, with the classmates each student may sit near.
  const wishReached: Array<[number, number, number[]]> = [];
  const wishChoices: number[][] = [];
  const wishers: number[] = [];
  const heightReached = { small: 0, tall: 0, smallMet: 0, tallMet: 0 };
  // Students needing the seats beside them free, with whether they are.
  const freeNeighbours: Array<[seat: number, free: boolean]> = [];

  for (const student of seated) {
    const fact = facts[student]!;
    const seat = seatOf[student]!;
    const place = context.places[seat]!;

    // One case per student with wishes: the wish met best. A student has one
    // seat partner, so a second wish can never count as fully as the first.
    const choices: number[] = [];
    let bestWish = 0;
    let bestWishSeat = -1;
    for (const [id] of fact.wishRank) {
      const other = indexById.get(id);
      if (other === undefined || seatOf[other]! < 0) continue;
      // A wish the other answers with a distance wish is the distance wish's
      // case while those count: avoiding wins, the wish cannot be met.
      if (weights.avoid > 0 && facts[other]!.avoidRank.has(fact.id)) continue;
      choices.push(other);
      const closeness = closenessBetween(seat, seatOf[other]!);
      if (closeness > bestWish) {
        bestWish = closeness;
        bestWishSeat = seatOf[other]!;
      }
    }
    if (choices.length > 0 && wishReach > 0) {
      wishReached.push([
        bestWish,
        bestWish / wishReach,
        bestWishSeat >= 0 ? [seat, bestWishSeat] : [seat],
      ]);
      wishChoices.push(choices);
      wishers.push(student);
    }
    for (const [id] of fact.avoidRank) {
      const other = indexById.get(id);
      if (other === undefined || seatOf[other]! < 0) continue;
      avoid.add(1 - closenessBetween(seat, seatOf[other]!), [
        seat,
        seatOf[other]!,
      ]);
    }
    if (fact.restless) {
      const credit =
        1 - closestTo(context, occupants, seat, (o) => facts[o]!.restless);
      restlessReached.push([credit, credit, [seat]]);
    }
    if (fact.concentration) {
      const credit =
        1 - closestTo(context, occupants, seat, (o) => facts[o]!.concentration);
      concentrationReached.push([credit, credit, [seat]]);
      nearRestless.add(
        1 - closestTo(context, occupants, seat, (o) => facts[o]!.restless),
        [seat],
      );
    }
    if (fact.shy) shy.add(place.hasCloseNeighbour ? 1 : 0, [seat]);
    if (fact.freeNeighbour) {
      freeNeighbours.push([
        seat,
        !layout.relations[seat]!.some(
          (relation) =>
            isNeighbourKind(relation.kind) && occupants[relation.seat]! >= 0,
        ),
      ]);
    }
    if (fact.leftHanded) {
      const left = layout.leftOf[seat]!;
      const neighbour = left >= 0 ? occupants[left]! : -1;
      leftHanders.add(neighbour < 0 || facts[neighbour]!.leftHanded ? 1 : 0, [
        seat,
      ]);
    }
    if (fact.height) {
      const met =
        fact.height === 'small' ? place.depth > 0.5 : place.depth < 0.5;
      heightReached[fact.height] += 1;
      if (met) heightReached[`${fact.height}Met`] += 1;
      height.mark(met ? 1 : 0, [seat]);
    }
    if (fact.prefersWindow && place.window !== null) {
      windowSeats.add(windowCredit(place.window), [seat]);
    }
    if (fact.prefersDoor && place.door !== null) {
      doorSeats.add(doorCredit(place.door), [seat]);
    }
    if (fact.languageNeedsSupport && languageReach > 0) {
      const closeness = strongSpeakerCloseness(context, occupants, seat);
      languageReached.push([closeness, closeness / languageReach, [seat]]);
    }
  }

  // Wishes, against how many students the room lets sit close to one wished
  // classmate: a classmate wished for by six has one seat partner.
  if (wishReached.length > 0) {
    const offer = bestOfferInMix(context, () => true);
    addAgainstBounds(
      wish,
      wishReached,
      bestWishCredits(
        wishChoices,
        offer,
        closestWishesMet(
          context,
          wishers,
          wishChoices,
          offer[0] ?? 0,
          seated.length,
        ),
      ),
    );
  }

  // The restless and those who lose concentration, against the best spread
  // over the tables: more of them than tables must share one.
  if (restlessReached.length > 0 || concentrationReached.length > 0) {
    const units = unitsInMix(context);
    addAgainstBounds(
      restless,
      restlessReached,
      mostApartCredits(units, restlessReached.length),
    );
    addAgainstBounds(
      concentration,
      concentrationReached,
      mostApartCredits(units, concentrationReached.length),
    );
  }

  // Language support, against how close the strong speakers can come to the
  // students needing it: one strong speaker has only so many seats near.
  if (languageReached.length > 0) {
    const offers: number[][] = [];
    for (let seat = 0; seat < size; seat++) {
      if (!isSeatInMix(context, seat)) continue;
      offers.push(
        layout.relations[seat]!.filter(
          (relation) =>
            isCloseKind(relation.kind) && isSeatInMix(context, relation.seat),
        ).map((relation) => relationWeight(relation.kind)),
      );
    }
    const strong = countSeated((fact) => fact.languageStrong);
    addAgainstBounds(
      language,
      languageReached,
      closestHelpCredits(offers, strong, languageReached.length),
    );
  }

  // Body height, against the seats the room has in front and at the back.
  if (heightReached.small + heightReached.tall > 0) {
    let front = 0;
    let back = 0;
    for (let seat = 0; seat < size; seat++) {
      if (!isSeatInMix(context, seat)) continue;
      const depth = context.places[seat]!.depth;
      if (depth > 0.5) front += 1;
      else if (depth < 0.5) back += 1;
    }
    const possible =
      Math.min(heightReached.small, front) + Math.min(heightReached.tall, back);
    const met = heightReached.smallMet + heightReached.tallMet;
    for (let k = 0; k < possible; k++) height.add(k < met ? 1 : 0, []);
  }

  // Free seats beside, against what the room allows: a student is free at a
  // seat with no seat directly beside it, or beside a seat left empty — no
  // more of them than the room has such seats and empty seats in the mix.
  const freeNeighbour = new CaseCollector();
  if (freeNeighbours.length > 0) {
    let room = 0;
    for (let seat = 0; seat < size; seat++) {
      if (!isSeatInMix(context, seat)) continue;
      const alone = !layout.relations[seat]!.some(
        (relation) =>
          isNeighbourKind(relation.kind) && isSeatInMix(context, relation.seat),
      );
      if (alone || occupants[seat]! < 0) room += 1;
    }
    const possible = Math.min(freeNeighbours.length, room);
    const met = freeNeighbours.filter(([, free]) => free).length;
    for (let k = 0; k < possible; k++) {
      freeNeighbour.add(k < met ? 1 : 0, []);
    }
    for (const [seat, free] of freeNeighbours) {
      freeNeighbour.mark(free ? 1 : 0, [seat]);
    }
  }

  // Front seats: the front rows that hold every student needing one, and
  // below "Sehr wichtig" the row behind them.
  const needFront = seated.filter((student) => facts[student]!.needsFront);
  if (needFront.length > 0) {
    const rows = frontRowsOf(
      context.scene,
      layout,
      needFront.length,
      (seat) => occupants[seat]! >= 0,
      toleratesRowBehind(weights.front),
    );
    for (const student of needFront) {
      const seat = seatOf[student]!;
      front.add(rows.behind[seat]! <= rows.tolerance ? 1 : 0, [seat]);
    }
  }

  // Repetition: the pairs at one table, by the history's weight. Two students
  // who wish each other and stay together are what the class asked for, not
  // a repetition the plan failed to part (decision 0033): the mixing counts
  // them at `mutualWishRepetition`, the fulfilment leaves them out — and so
  // two from a plan that went well (decision 0054).
  const previous = new CaseCollector();
  const previousCases: Array<[number, number[]]> = [];
  for (let a = 0; a < size; a++) {
    const i = occupants[a]!;
    if (i < 0) continue;
    for (const relation of layout.relations[a]!) {
      const b = relation.seat;
      if (b <= a || !isTableKind(relation.kind)) continue;
      const j = occupants[b]!;
      if (
        j < 0 ||
        wishEachOther(weights, facts[i]!, facts[j]!) ||
        wentWellTogether(weights, context.experience, facts[i]!, facts[j]!)
      ) {
        continue;
      }
      const weight = historyWeight(context.previousPairs, facts[i]!, facts[j]!);
      previousCases.push([
        1 - Math.min(1, weight) * relationWeight(relation.kind),
        [a, b],
      ]);
    }
  }
  // After many plans everybody sat with everybody: the repetition no plan
  // can avoid is forgiven (`leastRepetition`).
  addForgiving(
    previous,
    previousCases,
    previousCases.some(([credit]) => credit < 1)
      ? unavoidableRepetition(context, seated)
      : 0,
  );

  // Experience (decision 0054): every pair of a table at which a plan in use
  // did not work, by how much it still counts and how closely the two sit
  // now. A table of six cannot be parted over four tables: per such table
  // the pairs its students must form wherever they sit — spread as evenly as
  // the plan's tables take them — are left out, the closest first.
  const experience = new CaseCollector();
  if (weights.experience > 0 && context.experience.groups.length > 0) {
    const capacity = new Array<number>(context.scene.tables.length).fill(0);
    for (let seat = 0; seat < size; seat++) {
      if (occupants[seat]! >= 0) capacity[layout.tableOf[seat]!]! += 1;
    }
    for (const group of context.experience.groups) {
      const members: number[] = [];
      for (const key of group) {
        const student = context.indexOf.get(key);
        if (student !== undefined && seatOf[student]! >= 0) {
          members.push(student);
        }
      }
      if (members.length < 2) continue;
      const pairs: Array<[credit: number, a: number, b: number]> = [];
      members.forEach((i, index) => {
        for (const j of members.slice(index + 1)) {
          const a = seatOf[i]!;
          const b = seatOf[j]!;
          const kind = kindBetween(a, b);
          const weight = Math.min(
            1,
            experienceWeight(context.experience, facts[i]!, facts[j]!),
          );
          pairs.push([
            kind >= 0 && isTableKind(kind)
              ? 1 - weight * relationWeight(kind)
              : 1,
            a,
            b,
          ]);
        }
      });
      const allowed =
        pairs.length - fewestPairsTogether(members.length, capacity);
      pairs.sort((x, y) => y[0] - x[0]);
      pairs.forEach(([credit, a, b], index) => {
        if (index < allowed) experience.add(credit, [a, b]);
        else experience.mark(credit, [a, b]);
      });
    }
  }

  // Per table group (`SeatLayout.groups`) and per join of desks pushed
  // together in a row (`SeatLayout.joins`), which counts as a double desk:
  // gender and performance; the social roles per group alone.
  const genderTotals = new Array<number>(GENDER_COUNT).fill(0);
  const genderUnits: Array<{ seats: number[]; known: number[]; ok: boolean }> =
    [];
  let strongSeated = 0;
  let weakSeated = 0;
  // Who can sit as a pair: two students at one table group, or at a join.
  const pairs: Array<[number, number]> = [];
  const roles = new CaseCollector();
  // Per role how many students have it and at how many tables it sits.
  const roleStudents = new Map<string, number>();
  const roleTables = new Map<string, number>();
  const groupsInMix = layout.groups.filter((seats) =>
    seats.some((seat) => isSeatInMix(context, seat)),
  ).length;

  for (let group = 0; group < layout.groups.length; group++) {
    const seats = layout.groups[group]!.filter((seat) => occupants[seat]! >= 0);
    if (seats.length === 0) continue;
    const members = groupMembers(context, occupants, group);

    const counts = new Array<number>(GENDER_COUNT).fill(0);
    for (const member of members) {
      if (member.gender >= 0) {
        counts[member.gender]!++;
        genderTotals[member.gender]!++;
      }
    }
    const known = seats.filter((seat) => facts[occupants[seat]!]!.gender >= 0);
    if (known.length >= 2) {
      genderUnits.push({ seats, known, ok: genderExcess(counts) === 0 });
    }

    strongSeated += members.filter((member) => member.strong).length;
    weakSeated += members.filter((member) => member.weak).length;
    seats.forEach((a, index) => {
      for (const b of seats.slice(index + 1)) pairs.push([a, b]);
    });

    const roleSeats = seats.filter(
      (seat) => facts[occupants[seat]!]!.role !== null,
    );
    if (roleSeats.length > 0) {
      const seen = new Map<string, number>();
      for (const seat of roleSeats) {
        const role = facts[occupants[seat]!]!.role!;
        seen.set(role, (seen.get(role) ?? 0) + 1);
      }
      for (const [role, count] of seen) {
        roleStudents.set(role, (roleStudents.get(role) ?? 0) + count);
        roleTables.set(role, (roleTables.get(role) ?? 0) + 1);
      }
      const balanced = [...seen.values()].every((count) => count <= 1);
      roles.mark(balanced ? 1 : 0, roleSeats);
    }
  }
  // Social roles, as the mixing weighs them: every further student of a role
  // at a table costs alike, so a role spreads over as many tables as it can —
  // one case per student up to the tables there are, met where the role sits
  // at one more table. Students beyond the tables must share one.
  for (const [role, students] of roleStudents) {
    const possible = Math.min(students, groupsInMix);
    const met = roleTables.get(role) ?? 0;
    for (let k = 0; k < possible; k++) roles.add(k < met ? 1 : 0, []);
  }
  for (const [a, b] of layout.joins) {
    const i = occupants[a]!;
    const j = occupants[b]!;
    if (i < 0 || j < 0) continue;
    pairs.push([a, b]);
    const genderA = facts[i]!.gender;
    const genderB = facts[j]!.gender;
    if (genderA >= 0 && genderB >= 0) {
      genderUnits.push({
        seats: [a, b],
        known: [a, b],
        ok: genderA !== genderB,
      });
    }
  }

  // Gender, against what the class allows: a balanced table or join holds at
  // least half of its seats' worth of students outside the largest gender of
  // the class, and a student at a desk's end or in the middle of a row counts
  // for every one of them it sits at.
  const gender = new CaseCollector();
  if (genderUnits.length > 0) {
    const knownTotal = genderTotals.reduce((sum, count) => sum + count, 0);
    const reachable = mostBalancedUnits(
      genderUnits.map(({ known }) => known),
      knownTotal - Math.max(...genderTotals),
    );
    const balanced = genderUnits.filter(({ ok }) => ok).length;
    for (let k = 0; k < reachable; k++) {
      gender.add(k < balanced ? 1 : 0, []);
    }
    for (const { seats, ok } of genderUnits) gender.mark(ok ? 1 : 0, seats);
  }

  // Performance, as pairs formed against the pairs the class has in it: the
  // most pairs the occupied tables and joins can seat at once — none at
  // single desks standing apart — and the most of them that are a strong and
  // a weak student, or two of one level.
  const isStrong = (seat: number) => facts[occupants[seat]!]!.strong;
  const isWeak = (seat: number) => facts[occupants[seat]!]!.weak;
  const pairRoom = maxMatching(size, pairs);
  const tutoringPairs = maxMatching(
    size,
    pairs.filter(
      ([a, b]) => (isStrong(a) && isWeak(b)) || (isWeak(a) && isStrong(b)),
    ),
  );
  const sameLevelPairs = maxMatching(
    size,
    pairs.filter(
      ([a, b]) => (isStrong(a) && isStrong(b)) || (isWeak(a) && isWeak(b)),
    ),
  );
  // Every strong or weak student, with whether a complement and a peer sit
  // at the same table group or the join.
  const partnersOf = new Map<number, number[]>();
  for (const [a, b] of pairs) {
    for (const [seat, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const list = partnersOf.get(seat);
      if (list) list.push(other);
      else partnersOf.set(seat, [other]);
    }
  }
  const tutoringSeats: Array<[number, number]> = [];
  const sameLevelSeats: Array<[number, number]> = [];
  for (let seat = 0; seat < size; seat++) {
    if (occupants[seat]! < 0 || !(isStrong(seat) || isWeak(seat))) continue;
    const partners = partnersOf.get(seat) ?? [];
    const peer = isStrong(seat) ? isStrong : isWeak;
    const complement = isStrong(seat) ? isWeak : isStrong;
    tutoringSeats.push([seat, partners.some(complement) ? 1 : 0]);
    sameLevelSeats.push([seat, partners.some(peer) ? 1 : 0]);
  }

  const peerTutoring = new CaseCollector();
  const tutoringPossible = Math.min(strongSeated, weakSeated, pairRoom);
  for (let k = 0; k < tutoringPossible; k++) {
    peerTutoring.add(k < tutoringPairs ? 1 : 0, []);
  }
  for (const [seat, credit] of tutoringSeats) peerTutoring.mark(credit, [seat]);
  const homogeneous = new CaseCollector();
  const sameLevelPossible = Math.min(
    Math.floor(strongSeated / 2) + Math.floor(weakSeated / 2),
    pairRoom,
  );
  for (let k = 0; k < sameLevelPossible; k++) {
    homogeneous.add(k < sameLevelPairs ? 1 : 0, []);
  }
  for (const [seat, credit] of sameLevelSeats) homogeneous.mark(credit, [seat]);

  return {
    considerWishPartners: wish.result(),
    avoidConflictPartners: avoid.result(),
    avoidPreviousPairs: previous.result(),
    considerPlanFeedback: experience.result(),
    avoidRestlessTogether: restless.result(),
    avoidConcentrationTogether: concentration.result(),
    avoidConcentrationNearRestless: nearRestless.result(),
    avoidShyAlone: shy.result(),
    preferGenderMix: gender.result(),
    peerTutoring: peerTutoring.result(),
    homogeneousPerformanceGroups: homogeneous.result(),
    preferFrontForNeedsFrontSeat: front.result(),
    preferFrontForSmallerStudents: height.result(),
    preferWindowSeats: windowSeats.result(),
    preferDoorSeats: doorSeats.result(),
    keepNeighbourSeatFree: freeNeighbour.result(),
    seatLeftHandersLeft: leftHanders.result(),
    preferLanguageMixing: language.result(),
    distributeSocialRoles: roles.result(),
  };
}
