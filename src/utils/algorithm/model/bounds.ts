// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * What the room and the class allow at most, for the cases the fulfilment
 * counts against (decision 0031). A table group and a join of desks pushed
 * together in a row share seats — the student in the middle of a row sits at
 * the joins on either side, the one at a desk's end at the desk and at the
 * join — so neither bound may count them apart.
 */

/**
 * The most pairs that can sit at once: a matching of the largest size in a
 * graph of seats (Edmonds' blossom algorithm; a class has at most 36
 * students, so the cubic run time costs nothing).
 *
 * @param vertexCount - Number of seats; edges name them from 0
 * @param edges - The seat pairs where two students count as a pair
 */
export function maxMatching(
  vertexCount: number,
  edges: ReadonlyArray<readonly [number, number]>,
): number {
  const n = vertexCount;
  const adjacent: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) {
    if (a === b) continue;
    adjacent[a]!.push(b);
    adjacent[b]!.push(a);
  }
  const match = new Int32Array(n).fill(-1);
  const parent = new Int32Array(n);
  const base = new Int32Array(n);
  const inTree = new Uint8Array(n);
  const inBlossom = new Uint8Array(n);
  const onPath = new Uint8Array(n);
  const queue = new Int32Array(n);

  const commonBase = (first: number, second: number): number => {
    onPath.fill(0);
    let a = first;
    for (;;) {
      a = base[a]!;
      onPath[a] = 1;
      if (match[a] === -1) break;
      a = parent[match[a]!]!;
    }
    let b = second;
    for (;;) {
      b = base[b]!;
      if (onPath[b]) return b;
      b = parent[match[b]!]!;
    }
  };

  const markBlossom = (start: number, blossomBase: number, child: number) => {
    let v = start;
    let next = child;
    while (base[v] !== blossomBase) {
      inBlossom[base[v]!] = 1;
      inBlossom[base[match[v]!]!] = 1;
      parent[v] = next;
      next = match[v]!;
      v = parent[match[v]!]!;
    }
  };

  /** The free seat an augmenting path from `root` ends at, or -1. */
  const augmentingPathEnd = (root: number): number => {
    inTree.fill(0);
    parent.fill(-1);
    for (let v = 0; v < n; v++) base[v] = v;
    inTree[root] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = root;
    while (head < tail) {
      const v = queue[head++]!;
      for (const to of adjacent[v]!) {
        if (base[v] === base[to] || match[v] === to) continue;
        if (to === root || (match[to] !== -1 && parent[match[to]!] !== -1)) {
          const blossomBase = commonBase(v, to);
          inBlossom.fill(0);
          markBlossom(v, blossomBase, to);
          markBlossom(to, blossomBase, v);
          for (let u = 0; u < n; u++) {
            if (!inBlossom[base[u]!]) continue;
            base[u] = blossomBase;
            if (!inTree[u]) {
              inTree[u] = 1;
              queue[tail++] = u;
            }
          }
        } else if (parent[to] === -1) {
          parent[to] = v;
          if (match[to] === -1) return to;
          inTree[match[to]!] = 1;
          queue[tail++] = match[to]!;
        }
      }
    }
    return -1;
  };

  let size = 0;
  for (let root = 0; root < n; root++) {
    if (match[root] !== -1) continue;
    let v = augmentingPathEnd(root);
    if (v === -1) continue;
    size += 1;
    while (v !== -1) {
      const previous = parent[v]!;
      const following = match[previous]!;
      match[v] = previous;
      match[previous] = v;
      v = following;
    }
  }
  return size;
}

/**
 * The most units — table groups, joins of desks in a row — that can be
 * balanced at once: a unit is balanced while at least half of its seats,
 * rounded down, hold a student outside the class's largest gender, and
 * `others` such students are there to seat. A unit of fewer than two seats is
 * no case. Exact: the seats are walked unit after unit, so a unit's seats lie
 * close together, and for the units begun and not yet finished every state
 * keeps how far each has come — in a classroom a handful at most.
 *
 * @param units - The seats of every unit that hold a student of a stated gender
 * @param others - How many students outside the largest gender are seated
 */
export function mostBalancedUnits(
  units: ReadonlyArray<readonly number[]>,
  others: number,
): number {
  const cases = units.filter((seats) => seats.length >= 2);
  const unitsOf = new Map<number, number[]>();
  cases.forEach((seats, unit) => {
    for (const seat of seats) {
      const list = unitsOf.get(seat);
      if (list) list.push(unit);
      else unitsOf.set(seat, [unit]);
    }
  });

  const order: number[] = [];
  const placed = new Set<number>();
  const reached = new Uint8Array(cases.length);
  for (let start = 0; start < cases.length; start++) {
    if (reached[start]) continue;
    reached[start] = 1;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      for (const seat of cases[queue[head]!]!) {
        if (placed.has(seat)) continue;
        placed.add(seat);
        order.push(seat);
        for (const unit of unitsOf.get(seat)!) {
          if (reached[unit]) continue;
          reached[unit] = 1;
          queue.push(unit);
        }
      }
    }
  }
  const position = new Map(order.map((seat, index) => [seat, index]));
  const last = cases.map((seats) =>
    Math.max(...seats.map((seat) => position.get(seat)!)),
  );
  const need = cases.map((seats) => Math.floor(seats.length / 2));

  type State = { used: number; progress: number[]; balanced: number };
  let states = new Map<string, State>([
    ['0|', { used: 0, progress: [], balanced: 0 }],
  ]);
  let open: number[] = [];
  order.forEach((seat, step) => {
    const touching = unitsOf.get(seat)!;
    const current = [
      ...open,
      ...touching.filter((unit) => !open.includes(unit)),
    ];
    const next = new Map<string, State>();
    for (const state of states.values()) {
      for (const take of state.used < others ? [false, true] : [false]) {
        const progress = current.map((_, index) => state.progress[index] ?? 0);
        if (take) {
          for (const unit of touching) {
            const index = current.indexOf(unit);
            progress[index] = Math.min(need[unit]!, progress[index]! + 1);
          }
        }
        let balanced = state.balanced;
        const kept: number[] = [];
        current.forEach((unit, index) => {
          if (last[unit] !== step) kept.push(progress[index]!);
          else if (progress[index]! >= need[unit]!) balanced += 1;
        });
        const used = state.used + (take ? 1 : 0);
        const key = `${used}|${kept.join(',')}`;
        const known = next.get(key);
        if (!known || known.balanced < balanced) {
          next.set(key, { used, progress: kept, balanced });
        }
      }
    }
    states = next;
    open = current.filter((unit) => last[unit] !== step);
  });

  let best = 0;
  for (const state of states.values()) best = Math.max(best, state.balanced);
  return best;
}

/**
 * The fewest pairs a group of students must form at one table when spread
 * over tables that take `capacity` of them each — evenly, a student at a time
 * to the table holding fewest of them that has room: each one more at a table
 * pairs with everyone already there, so the even spread is the least
 * (decision 0054). The tables together hold at least the group.
 *
 * @param members - How many students the group has
 * @param capacity - How many of them each table can take
 */
export function fewestPairsTogether(
  members: number,
  capacity: readonly number[],
): number {
  const counts = capacity.map(() => 0);
  let pairs = 0;
  for (let placed = 0; placed < members; placed++) {
    let best = -1;
    for (let table = 0; table < counts.length; table++) {
      if (counts[table]! >= capacity[table]!) continue;
      if (best < 0 || counts[table]! < counts[best]!) best = table;
    }
    if (best < 0) break;
    pairs += counts[best]!;
    counts[best]! += 1;
  }
  return pairs;
}

/** The most seats of one unit `mostApartCredits` tries every choice of. */
const LARGEST_SEARCHED_UNIT = 12;

/**
 * The best credits students who should sit apart from each other — the
 * restless, those who lose concentration — can get at once, highest first:
 * each one's credit is 1 less the weight of the closest relation to another
 * of them. The seats fall into units, the seats bound by table relations — a
 * table group with the desks pushed onto it in a row — and within a unit
 * every choice of seats is tried, the best total for each number of students
 * kept; then the students are spread over the units for the best total of
 * all. Relations between units (beside, ahead, behind) are left out, so the
 * credits may be higher than a room with no aisle allows — never lower than
 * what a plan can reach. A unit too large to try every choice in counts its
 * students as apart.
 *
 * @param units - Per unit the weights between its seats (symmetric, 0 for no relation)
 * @param count - How many such students are seated
 */
export function mostApartCredits(
  units: ReadonlyArray<ReadonlyArray<readonly number[]>>,
  count: number,
): number[] {
  // One to a unit, each sits apart.
  if (count <= units.length) return new Array<number>(count).fill(1);
  // Per unit and number of students: the best total and its credits.
  const options = units.map((weights) => {
    const n = weights.length;
    const most = Math.min(n, count);
    const best: Array<{ total: number; credits: number[] }> = [
      { total: 0, credits: [] },
    ];
    if (n > LARGEST_SEARCHED_UNIT) {
      for (let k = 1; k <= most; k++) {
        best.push({ total: k, credits: new Array<number>(k).fill(1) });
      }
      return best;
    }
    for (let mask = 1; mask < 1 << n; mask++) {
      const members: number[] = [];
      for (let seat = 0; seat < n; seat++) {
        if (mask & (1 << seat)) members.push(seat);
      }
      if (members.length > most) continue;
      const credits = members.map(
        (seat) =>
          1 -
          Math.max(
            0,
            ...members.map((other) =>
              other === seat ? 0 : weights[seat]![other]!,
            ),
          ),
      );
      const total = credits.reduce((sum, credit) => sum + credit, 0);
      const known = best[members.length];
      if (!known || known.total < total - 1e-12) {
        best[members.length] = { total, credits };
      }
    }
    return best;
  });

  // Spread the students over the units: the best total for every number
  // placed so far, and per unit how many it took.
  let totals = new Array<number>(count + 1).fill(-Infinity);
  totals[0] = 0;
  const took: Int32Array[] = [];
  for (const option of options) {
    const next = new Array<number>(count + 1).fill(-Infinity);
    const choice = new Int32Array(count + 1).fill(-1);
    for (let placed = 0; placed <= count; placed++) {
      if (totals[placed] === -Infinity) continue;
      option.forEach(({ total }, k) => {
        const reach = placed + k;
        if (reach > count) return;
        if (totals[placed]! + total > next[reach]!) {
          next[reach] = totals[placed]! + total;
          choice[reach] = k;
        }
      });
    }
    took.push(choice);
    totals = next;
  }

  let placed = count;
  while (placed > 0 && totals[placed] === -Infinity) placed -= 1;
  const credits: number[] = [];
  for (let unit = options.length - 1; unit >= 0; unit--) {
    const k = took[unit]![placed]!;
    if (k <= 0) continue;
    credits.push(...options[unit]![k]!.credits);
    placed -= k;
  }
  return credits.sort((a, b) => b - a);
}

/**
 * The best closeness `needing` students can have to the nearest of `helpers`
 * students, highest first, `needing` entries: a helper reaches the seats
 * close to its own, each by its relation's weight, and a student counts the
 * closest helper alone. Each helper is given the seat that offers the most at
 * every rank, and two helpers never share a student — so the bound is reached
 * where helpers can sit apart on such seats, and never lower than what a plan
 * can reach.
 *
 * @param offers - Per seat the weights of the close relations to the seats around it
 * @param helpers - How many helpers are seated
 * @param needing - How many students needing one are seated
 */
export function closestHelpCredits(
  offers: ReadonlyArray<readonly number[]>,
  helpers: number,
  needing: number,
): number[] {
  const best: number[] = [];
  for (const offer of offers) {
    [...offer]
      .sort((a, b) => b - a)
      .forEach((weight, rank) => {
        best[rank] = Math.max(best[rank] ?? 0, weight);
      });
  }
  const credits: number[] = [];
  for (const weight of best) {
    for (let helper = 0; helper < helpers; helper++) {
      if (credits.length === needing) break;
      credits.push(weight);
    }
  }
  while (credits.length < needing) credits.push(0);
  return credits;
}

/**
 * A flow network whose edges each carry a cost, solved for the least total
 * cost: augmented one unit at a time along the cheapest path while that path
 * still gains (Bellman–Ford, since the costs are negative; the networks here
 * have a few hundred edges at most).
 */
class GainFlow {
  private readonly to: number[] = [];
  private readonly capacity: number[] = [];
  private readonly cost: number[] = [];
  private readonly out: number[][];

  constructor(private readonly nodes: number) {
    this.out = Array.from({ length: nodes }, () => []);
  }

  /** Adds an edge and its residual twin; returns the edge's id. */
  edge(from: number, target: number, capacity: number, cost: number): number {
    const id = this.to.length;
    this.out[from]!.push(id);
    this.to.push(target);
    this.capacity.push(capacity);
    this.cost.push(cost);
    this.out[target]!.push(id + 1);
    this.to.push(from);
    this.capacity.push(0);
    this.cost.push(-cost);
    return id;
  }

  /** How many units an edge carries. */
  used(id: number): number {
    return this.capacity[id + 1]!;
  }

  /** Runs the flow from `source` to `sink`; returns its total cost. */
  run(source: number, sink: number): number {
    const { to, capacity, cost, out, nodes } = this;
    let total = 0;
    for (;;) {
      const distance = new Array<number>(nodes).fill(Infinity);
      const via = new Int32Array(nodes).fill(-1);
      distance[source] = 0;
      for (let round = 0; round < nodes; round++) {
        let changed = false;
        for (let node = 0; node < nodes; node++) {
          if (distance[node] === Infinity) continue;
          for (const e of out[node]!) {
            if (capacity[e] === 0) continue;
            const next = distance[node]! + cost[e]!;
            if (next < distance[to[e]!]! - 1e-12) {
              distance[to[e]!] = next;
              via[to[e]!] = e;
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
      if (!(distance[sink]! < -1e-12)) return total;
      total += distance[sink]!;
      for (let node = sink; node !== source; node = to[via[node]! ^ 1]!) {
        capacity[via[node]!]! -= 1;
        capacity[via[node]! ^ 1]! += 1;
      }
    }
  }
}

/**
 * The best closeness students with wishes can have to a wished classmate at
 * once, highest first, one entry per such student: every wished classmate
 * offers the room's best seats around a seat — `offer`, the most any seat
 * offers at each rank, highest first — and each of them holds one student
 * at most, and no more than `closest` students in all sit as close as the
 * room's closest relation (`mostWishedPairs`). Among those, the students are
 * given to the classmates they wish for the best total (`GainFlow`). Who sits
 * where else is left out, so the bound is never below what a plan can reach;
 * a classmate wished for by more students than can sit round anybody, or a
 * chain of one-sided wishes at double desks, leaves the rest at less.
 *
 * @param choices - Per student the classmates (by index) they may sit near
 * @param offer - The closeness the best seats offer, rank by rank, highest first
 * @param closest - How many students can sit as close as `offer[0]` at most
 */
export function bestWishCredits(
  choices: ReadonlyArray<readonly number[]>,
  offer: readonly number[],
  closest = Infinity,
): number[] {
  const wishers = choices.length;
  const classmates = Math.max(0, ...choices.flat().map((index) => index + 1));
  // Every rank: with the closest seats used up, the next ones still count.
  const ranks = offer.length;
  // Nodes: source, the students, the classmates, the closest seats, sink.
  const source = 0;
  const top = 1 + wishers + classmates;
  const sink = top + 1;
  const flow = new GainFlow(sink + 1);
  const chose: number[][] = choices.map((wished, student) => {
    flow.edge(source, 1 + student, 1, 0);
    return [...new Set(wished)].map((classmate) =>
      flow.edge(1 + student, 1 + wishers + classmate, 1, 0),
    );
  });
  const slots: Array<Array<[id: number, value: number]>> = [];
  for (let classmate = 0; classmate < classmates; classmate++) {
    const own: Array<[number, number]> = [];
    for (let rank = 0; rank < ranks; rank++) {
      const value = offer[rank]!;
      if (value <= 0) continue;
      const atTop = value >= offer[0]! - 1e-12;
      own.push([
        flow.edge(1 + wishers + classmate, atTop ? top : sink, 1, -value),
        value,
      ]);
    }
    slots.push(own);
  }
  flow.edge(top, sink, Math.min(closest, wishers), 0);
  flow.run(source, sink);

  // Each classmate's slots the flow used, best first, go to the students it
  // gave that classmate.
  const values = slots.map((own) =>
    own
      .filter(([id]) => flow.used(id) > 0)
      .map(([, value]) => value)
      .sort((a, b) => b - a),
  );
  const credits = chose.map((edges, student) => {
    const index = edges.findIndex((id) => flow.used(id) > 0);
    if (index < 0) return 0;
    const classmate = [...new Set(choices[student])][index]!;
    return values[classmate]!.shift() ?? 0;
  });
  return credits.sort((a, b) => b - a);
}

/**
 * The most wishes that pairs can meet at once, where a pair meets one wish
 * for each of the two who wishes the other (`pairs`, weight 1 or 2) and
 * nobody is in two pairs — a matching of the largest weight, read as a
 * fractional one: half the best assignment of the students to each other,
 * every pair in both directions. That is never below the matching and above
 * it by half a pair at most for each ring of an odd number of students, so
 * whole wishes are its floor.
 *
 * @param students - How many students; `pairs` name them from 0
 * @param pairs - Two students and how many of them wish the other
 */
export function mostWishedPairs(
  students: number,
  pairs: ReadonlyArray<readonly [number, number, number]>,
): number {
  // Nodes: source, each student as the one who sits, as the one sat beside, sink.
  const source = 0;
  const sink = 1 + 2 * students;
  const flow = new GainFlow(sink + 1);
  for (let student = 0; student < students; student++) {
    flow.edge(source, 1 + student, 1, 0);
    flow.edge(1 + students + student, sink, 1, 0);
  }
  for (const [a, b, weight] of pairs) {
    if (a === b || weight <= 0) continue;
    flow.edge(1 + a, 1 + students + b, 1, -weight);
    flow.edge(1 + b, 1 + students + a, 1, -weight);
  }
  return Math.floor(-flow.run(source, sink) / 2 + 1e-9);
}

/**
 * The least repetition a plan must have, as the sum of every pair's weight
 * times their relation at one table: each student sits at a seat whose table
 * relations — `seats`, per kind of seat its weights, highest first — go to
 * classmates no more repeated than their least repeated ones (`histories`,
 * per student the weights to every classmate, lowest first), the closest
 * relation to the least repeated. Empty seats spare a relation each: `spare`
 * of them in all, the most the empty seats can border. Who sits where else is
 * left out, so the bound is never above what a plan must have.
 *
 * @param histories - Per student the repetition weights to the classmates, lowest first
 * @param seats - Per kind of seat the weights of its table relations, highest first
 * @param spare - How many relations empty seats can take at most
 */
export function leastRepetition(
  histories: ReadonlyArray<readonly number[]>,
  seats: ReadonlyArray<readonly number[]>,
  spare: number,
): number {
  if (seats.length === 0) return 0;
  const most = Math.max(...seats.map((weights) => weights.length));
  // Per student and number of relations spared: the least at any seat.
  const least = histories.map((history) =>
    Array.from({ length: Math.min(most, spare) + 1 }, (_, spared) =>
      Math.min(
        ...seats.map((weights) =>
          weights.reduce(
            (sum, weight, rank) =>
              sum +
              weight * (rank < spared ? 0 : (history[rank - spared] ?? 0)),
            0,
          ),
        ),
      ),
    ),
  );
  // Spread the spared relations over the students for the least total.
  let totals = new Array<number>(spare + 1).fill(0);
  for (const options of least) {
    const next = new Array<number>(spare + 1).fill(Infinity);
    for (let used = 0; used <= spare; used++) {
      options.forEach((value, spared) => {
        if (used + spared > spare) return;
        next[used + spared] = Math.min(
          next[used + spared]!,
          totals[used]! + value,
        );
      });
    }
    totals = next;
  }
  // Every pair is counted from both students.
  return Math.min(...totals) / 2;
}
