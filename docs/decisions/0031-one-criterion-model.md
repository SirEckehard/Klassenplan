# 0031 – One criterion model for mixing, fulfilment and highlights

- **Status:** accepted
- **In place since:** v3.2.0 (2026-10-22)
- **Sources:** the review of the mixing algorithm of 2026-10-18 and the
  maintainer's decisions of the same day,
  [ALGORITHM.md](../ALGORITHM.md), [PEDAGOGY.md](../PEDAGOGY.md),
  [PERFORMANCE.md](../PERFORMANCE.md#algorithm-runtime),
  `src/utils/algorithm/model/`, `src/utils/algorithm/seatingAlgorithm.ts`,
  `src/utils/algorithm/simulatedAnnealing.ts`, `src/utils/pairs.ts`,
  `src/utils/mixImportance.ts` (`migrateStoredMixSettings`),
  `src/utils/algorithm/__tests__/mixRegressions.test.ts`,
  `src/utils/algorithm/__tests__/mixQuality.test.ts`

## Context

Every criterion existed four times: once in the construction (`scoring/*`),
once in the refinement (`scoring/arrangementScoring.ts`), once in the
fulfilment the teacher reads (`seatingStatistics.ts`) and once in the
highlights that explain it (`criterionHighlights.ts`). The four disagreed, and
the refinement — which decides last — did not see what the construction saw.
Measured with fixed seeds before the change:

- The annealing's delta read only the two swapped tables, while relations
  across tables were counted at the table with the lower index. Its running
  score drifted by about 200 points on average, and in 4 of 40 runs the
  "best" plan it handed back was worse than its start by its own score.
- At single desks the refinement saw no wish or distance wish — it scored
  seat pairs only: wish partners sat side by side in 74 % of constructions and
  32 % of mixes (chance: 29 %), conflict pairs in 17 % and 31 %.
- Students needing a front seat were placed by coordinate before anyone else,
  at any level, and frozen there: two of them who avoid each other and are
  both restless shared a desk in 100 of 100 mixes when one desk of the front
  row stood 2 px further forward.
- The refinement charged a weak student beside a neutral one as much as two
  weak students together, so the weak students left over always sat together;
  distractible-beside-restless counted only when the distractible student had
  the lower seat index (3.67 against 0.00 points for the same situation).
- The fulfilment counted restless neighbours across aisles, which nothing
  optimised (0 restless desk pairs read as 0.7 %), capped language support
  structurally (a perfect plan: 21 %) and read distance wishes at single desks
  as always met.
- "Mischen" without a criterion was not random: an unweighted capacity term,
  a fixed order (restless students first) and a tie broken by `rng() < 0.5`
  kept restless students apart in every plan (chance: 26 %) and put them at
  the tables added last (0.00 at the first, 0.66 at the last).
- Directions were screen directions: with the board on the right — the
  default — "beside" and "in front" were swapped, and the construction seated
  wish partners one behind the other.

## Decision

- **One model** in `src/utils/algorithm/model/`: `seatRelations.ts` relates
  every two seats once per scene — `partner` (the seat pair by index),
  `table` (the rest of the table), and at another table only the nearest seat
  `beside`, `ahead` or `behind`, read relative to the board
  (`determineFrontDirection`), with no aisle in between (`ADJACENT_GAP` 40 px
  along the board, `ROW_GAP` 70 px to the next row). `criteria.ts` writes
  every criterion down once as a pair, seat, table or language term, weighted
  by `RELATION_WEIGHTS` (1 / 0.6 / 0.5 / 0.3 / 0.3) and `CRITERION_WEIGHTS`.
  `objective.ts` sums them (`scoreArrangement`) and computes a swap exactly
  (`swapDelta`); `fulfilment.ts` turns the same terms into the cases the
  fulfilment and the highlights read. The scorers of `scoring/` are gone.
- **What "next to" means** (maintainer, 2026-10-18): the seat partner fully,
  the same table strongly, the seat directly beside, in front or behind at
  the next table less — for wishes, distance wishes, restless and distractible
  students alike, in the mixing and in what the teacher reads.
- **The fulfilment counts against what is possible:** a wish met as well as
  the room allows is met (single desks: the seat beside), a student with two
  wishes counts once by the wish met best, tutoring and same-level pairs count
  against the pairs the class and the tables can hold, gender against the
  tables the class's make-up can balance.
- **Front seats by level** (maintainer): only "Sehr wichtig" keeps a student
  needing a front seat within the front rows (`frontPool.ts`, rows as
  `tableRowsFromFront` counts them); who sits beside whom there is decided by
  every other criterion, and the refinement may swap such students within
  the pool. Below "Sehr wichtig" the front seat is a weight like any other.
  _How it weighs there: [addendum of 2026-10-19](#addendum-of-2026-10-19-the-row-behind-below-sehr-wichtig)._
  The recommended weight and the recipes set 8; settings stored before carry
  no `criteriaVersion` and are lifted once from a level below to 8
  (`migrateStoredMixSettings`), since every level guaranteed the front row
  until now.
- **Without a criterion, chance** (maintainer): the students are dealt onto
  the seats the tables take by Fisher–Yates, as the circle's shuffle is.
- **Gender** (maintainer): boys, girls and diverse students are three genders
  of their own; "not stated" is none. A table is balanced while no gender
  holds more than half of it; the criterion is offered once two different
  genders are in the class.
- **Repetition** (maintainer): an earlier plan weighs by its rank in a fixed
  window, whatever the number of plans, and a pair that sat together more
  often weighs more, up to `MAX_PAIR_WEIGHT` = 2. _Which plans count:
  [decision 0032](0032-repetition-reads-plans-in-use.md)._
- **The refinement** is simulated annealing alone, on the exact delta, with
  students picked evenly. Greedy refinement, which the app never ran, is gone
  with its tries, passes and table selection; so is `circle:generate`, which
  nothing could reach. "Mischen" takes three starts and keeps the best plan by
  the score, never one worse than a construction.
- **Hints:** `feasibility.ts` names in the plan's inspector what cannot be
  met — more students needing a front seat "Sehr wichtig" than the front row
  holds, a group avoiding each other larger than the tables, a wish answered
  with a distance wish, a student wished for by more than can sit around
  anybody.
- **The first plan** on the plan layer no longer sets weights of its own; it
  mixes by the teacher's.

## Alternatives considered

- **Correcting each finding within the four definitions.** Declined on
  2026-10-18: the four copies would keep drifting apart, and every correction
  changes the plans anyway.
- **Correcting only the critical findings.** Leaves the fulfilment measuring
  something else than the mixing optimises.
- **"Next to" as the same table only,** as the refinement had it — single
  desks would have no neighbours at all; **as the whole surrounding,** as the
  fulfilment had it — often impossible to meet in a full room.
- **Front seats guaranteed at every level, but aware of the other criteria.**
  Declined in favour of the levels meaning what they say.
- **Divers as neutral, balancing boys and girls only.** Declined: divers is a
  gender of its own.
- **"Freunde trennen"** for written tests, wish partners kept apart. Declined.

## Consequences

- Every plan with a criterion changes. A seed comparison — five rooms, 30 seeds
  each, by the new fulfilment
  (`MIX_QUALITY=1 npx vitest run mixQuality`) — found the weighted fulfilment:

  | Room                                       | Before |  After |
  | ------------------------------------------ | -----: | -----: |
  | Single desks close together                | 76.9 % | 87.0 % |
  | Double desks as "Neu einrichten" sets them | 84.2 % | 88.1 % |
  | Group tables of four                       | 85.1 % | 88.8 % |
  | Mixed and turned tables                    | 82.0 % | 86.7 % |
  | Double desks with history and locks        | 83.4 % | 84.9 % |

  Wishes at single desks 16.8 → 69.4 %, distance wishes 98 → 100 % in every
  room, restless students 66.8–95.3 → 75.0–100 %. Criteria at a low level give
  way more than before where the old refinement weighed them by accident:
  tutoring ("Beachten") 74.0 → 54.7 % beside a heavy history.

- "Mischen" is faster although it starts three times: 109 / 116 / 120 →
  63 / 70 / 72 ms for 12 / 24 / 36 students under Vitest 5
  ([PERFORMANCE.md](../PERFORMANCE.md#algorithm-runtime)).
- A "random" mix is random: restless students sit together as often as chance
  has it.
- The percentages a teacher reads change, mostly upwards, and mean what they
  say: 100 % is a plan the class and the room allow no better on that
  criterion.
- Stored settings gain `criteriaVersion`; older settings, backups and mixes of
  the history are migrated where they come in. `neighborWeights` stays in the
  stored settings and backups but is no longer read — there never was a
  control for it.
- The worker's `mix:run` takes `refine` as a flag, and `circle:generate` is
  gone; the worker ships with the app, so no stored data is affected.
- The initial payload grows by 6 KB brotli (195 → 201 KB of 220): the
  fulfilment reads the model.

## Addendum of 2026-10-19: the row behind below "Sehr wichtig"

Below "Sehr wichtig" the front seat was a seat term by the seat's depth, 0 at
the back to 1 at the front of the room: the second row cost as much more than
the first as the fifth more than the fourth, and how much a row cost depended
on how deep the room was — in a room three rows deep the second row was
halfway to the back. The fulfilment counted only the front rows as met at
every level, so a student in the second row read as unmet at "Wichtig" too.
Most students needing a front seat need to be near the teacher, not to read
the board, and for them the second row is a front seat (maintainer).

- **By rows, not by depth** (`frontRowsOf` in `model/frontPool.ts`): the
  front rows are the rows of the pool — row by row from the board until every
  student needing a front seat fits on the seats in use. Below "Sehr
  wichtig" the row behind them counts as a front seat too
  (`FRONT_TOLERANCE_ROWS` = 1), while a row of the mix stays behind it: a room
  two rows deep keeps its back row a back row, and a pool that already takes
  every row but the last gets no tolerance.
- **The cost** (`frontSeatCost`, `CRITERION_WEIGHTS.front`): nothing in the
  front rows, 0.15 in the tolerated row — so the front row still wins when
  nothing else matters — 1 in the first row that no longer counts and 0.25
  more per row behind it. "Beachten" and "Wichtig" share the rule and differ
  by their weight alone.
- **The fulfilment counts the same**: the front rows and the tolerated row
  are met, a row further back is not. A hint is not needed: the front rows
  grow until every student needing one fits, so the soft levels ask nothing
  the room cannot give.
- **"Sehr wichtig" is unchanged**: the pool, its fulfilment, and within the
  pool the seat term by depth, which draws a student to the board's side of
  a group table. The seed comparison at the recommended weight gives the same
  plans as before.

The seed comparison with "Vordere Plätze" at "Wichtig" (weight 5, otherwise
as in `mixQuality`, 30 seeds per room; the fulfilment before counts the
second row as unmet):

| Room                                       | Front seats before → after | Overall before → after |
| ------------------------------------------ | -------------------------: | ---------------------: |
| Single desks close together                |               50.0 → 100 % |          81.6 → 86.9 % |
| Double desks as "Neu einrichten" sets them |              47.8 → 93.3 % |          83.5 → 87.6 % |
| Group tables of four                       |              60.0 → 98.9 % |          84.7 → 88.2 % |
| Mixed and turned tables                    |                100 → 100 % |          85.8 → 86.0 % |
| Double desks with history and locks        |               66.7 → 100 % |          81.7 → 84.3 % |

Beyond the tolerated row a row costs more than before, so the criterion
holds harder against the back: wishes at single desks 74.7 → 69.5 %, the
other criteria within a point.

## Addendum of 2026-10-29: where a seat sits at a group table

`table` weighed every seat of a group table but the partner's alike, 0.6: at a
table of six the seat round the corner, shoulder to shoulder, counted as much
as the seat at the far end of the diagonal, and the gender mix by pairs did not
see the corner at all. Two restless students round a corner or face to face
cost as much as two at opposite ends.

- **Four relations at one table** (`seatRelations.ts`, `tableSeatKind`):
  `partner` stays the seat pair by index; `corner` is a seat whose cell
  touches at another edge, `opposite` one at the facing edge in the same
  column or row, `table` every seat further away. They are read from the
  template's grid and the edge each seat faces (`determineSeatEdge`), in the
  table's own frame, so a turn changes nothing; a seat count no template knows
  keeps the pair and the rest of the table (`hasTemplateSeatLayout`). A test
  holds that the pairs by index are exactly the seats side by side at one
  edge in every template.
- **Three steps for the teacher** (maintainer): partner 1, round the corner
  or across 0.8, further away at the table 0.4 — a little less than the seat
  directly beside at the next table (0.5), which is closer than the far end
  of a table of six. A table of four keeps its mean of 0.6 between the
  across pairs and the diagonals.
- **Every criterion reads the steps** (maintainer): one relation, one
  weight, as before — repetition and tutoring too, which therefore count a
  diagonal at a table of six less than before. All four relations count as
  the same table for repetition, tutoring, shyness and language support.
- **The gender mix by pairs counts the corner** (maintainer): partner,
  corner and beside; across the table does not.

Where pairs end up, counted by the seats' position alone and so comparable
before and after (`arrangeTables` with five tables of six and seven of four,
28 and 26 students, recommended weights, 30 seeds, per mix):

| Table of six                                    | before | after |
| ----------------------------------------------- | -----: | ----: |
| Two restless students round a corner/across     |   1.13 |  0.17 |
| Distractible and restless round a corner/across |   2.13 |  0.40 |
| Wish as the seat partner                        |   9.50 |  8.73 |
| Wish round the corner/across                    |   2.80 |  6.30 |
| Wish further away at the table                  |   6.33 |  2.93 |
| Same gender round the corner                    |   4.50 |  3.50 |

At the tables of four the across pairs take the wishes from the diagonals
(2.67 → 4.63 across, 2.20 → 1.20 diagonal) and no distractible student sits
across from a restless one any more (0.30 → 0).

The fulfilment over 80 other seeds (the percentages of wishes and restless
students read the new weights, so they are not quite the same measure):

| Room                 | Overall before → after | Social roles before → after |
| -------------------- | ---------------------: | --------------------------: |
| Group tables of four |          88.9 → 89.6 % |               78.3 → 72.6 % |
| Group tables of six  |          85.7 → 86.9 % |               65.5 → 62.4 % |

The social roles, a table term, lose because pairs at one table now differ
more and the mixing trades a role for a better pair; raising their weight
would move every room, the double and single desks too, so it stays as it is
— "Sehr wichtig" gives the roles precedence. Double desks and single desks
mix as before, and a mix takes no longer.

Repetition reads the same steps, while the history only knows who shared a
table: a group put together again at the far seats of a table of six costs
0.4 instead of 0.6. Measured over a run of five plans, each mixed with the
ones before as its history (30 seeds, plans 2 to 5, pairs that wish to sit
together left out, which were then no repetition), repeated table pairs per
plan against every earlier plan:

| Room, repetition at            | before | after | close (partner, corner, across) | further away |
| ------------------------------ | -----: | ----: | ------------------------------: | -----------: |
| Tables of six, recommended     |   7.03 |  7.87 |                     2.74 → 1.05 |  4.28 → 6.82 |
| Tables of six, "Sehr wichtig"  |   5.24 |  5.93 |                     1.96 → 0.47 |  3.28 → 5.47 |
| Tables of four, recommended    |   1.38 |  1.79 |                     0.77 → 0.30 |  0.61 → 1.49 |
| Tables of four, "Sehr wichtig" |   0.39 |  0.84 |                     0.17 → 0.06 |  0.23 → 0.78 |

A table of six seats about 50 pairs that do not wish each other; a random
plan repeats about 11 of the plan before, the mixing 2.4 (2.0 before). So
repetition is still held off firmly, and where a pair repeats it now sits at
the far end of the table rather than shoulder to shoulder: close repetitions
fall by about 60 %, the far ones rise. Read as the make-up of a group working
at the whole table that is a small step back (+12 %), read as who talks to
and distracts whom a step forward, and the second reading is the one the other
criteria now follow. A flat weight for repetition alone would win back the
0.8 pairs and most likely the close repetitions with them, so it stays as it
is; "Sehr wichtig" holds the groups apart harder than the recommended level
did before.

## Addendum of 2026-11-02: tables pushed together

Teachers push desks together into islands — an L of a desk facing the board
and one turned against its side, two desks face to face as a table of four.
Between tables the model knew only `beside`, `ahead` and `behind`, read
relative to the board: two restless students round the corner of an L, shoulder
to shoulder, cost as much as two one row apart (0.3), a wish met there read as
30 %, and the roles and the gender mix were counted per desk, so two leaders
on the two halves of one island were "spread out".

- **Seats at a join relate as at one table** (`seatRelations.ts`,
  `joinedKind`): cells meeting edge to edge, at most `JOIN_GAP` (10 px) apart
  and overlapping by 5 px along the edge; chairs at right angles are
  `corner`, chairs facing each other across the join `opposite`. The chair's
  direction is the edge the seat faces (`determineSeatEdge`), turned with the
  table.
- **Those tables are one group** (`SeatLayout.groups`, maintainer): the table
  term (gender, roles), tutoring in the fulfilment and the hint on a group of
  students avoiding each other read the group, not the desk — otherwise the
  model would call an island close for pairs and apart for its make-up.
- **A row stays desks** (maintainer): desks pushed together side by side,
  facing the same way, form no group — six students in a front row are no
  working group — but the two seats at a join are `partner`, so everybody but
  the ends of the row has two neighbours.
- What stays per table: how many students a table takes, tables out of the
  mix, filling from the front and the export's list by tables.

Measured with the new model, 30 seeds, the mixQuality class (recommended
weights, "Vordere Plätze" at 8), plans of the old and the new mixing:

| Room, 24 students                   | Overall old → new | Restless | Roles    | Tutoring | Wishes  |
| ----------------------------------- | ----------------: | -------: | -------- | -------- | ------- |
| Six L islands of two desks          |     82.0 → 85.1 % |  81 → 89 | 72 → 90  | 53 → 73  | 49 → 56 |
| Six tables of four from two desks   |     82.2 → 85.4 % |  71 → 88 | 71 → 94  | 49 → 69  | 53 → 49 |
| Four rows of three desks, no aisles |     83.8 → 86.0 % |  68 → 83 | 99 → 100 | 28 → 35  | 60 → 60 |

With 20 students the gains are smaller (overall +0.4 to +1.1), as there is
room to keep students apart anyway. Window and door seats and body height lose
a little in some rooms (up to −10 points) — the mixing has more closeness to
weigh now. Read with the new model, plans mixed before lose on the roles
(100 → 72 % at the L islands): the old mixing put roles together on an island
without seeing it. Rooms without a join this narrow — "Neu einrichten" with
double desks and tables of four, single desks 30 px apart, the mixed and
turned room of mixQuality — give the same plans for all 30 seeds, so the
figures in [PERFORMANCE.md](../PERFORMANCE.md) stand. A mix in a room with
islands takes about 5 ms longer (36 instead of 31 ms).

## Addendum of 2026-11-12: a free seat beside and left-handers

[Decision 0043](0043-free-neighbour-seat-and-left-handers.md) adds two
criteria within this model. The free seat beside is a pair term on the
relations `partner` and `beside`; the left-hander is a fifth shape of term,
the hand term, on the seat directly to the left (`SeatLayout.leftOf`), which
`swapDelta` and `placementCost` measure before and after on the seats it can
move, as they do the language term. The fulfilment counts both; rooms without
either marker give the same plans as before, seed for seed.

## Addendum of 2026-11-21: a join in a row counts as a double desk

A teacher pushed single desks together in pairs and found two girls at most
of the joins, while "Geschlechter" read 100 %. The row stayed desks (addendum
of 2026-11-02), so the gender mix of a join was only the pair term's 0.5 —
a fifth of what two of one gender cost at a double desk, where the table
term adds 2 — and the fulfilment, counting groups alone, saw no case at a
single desk at all. Tutoring was mixed at the join (a pair term) but had no
pair room there.

- **Every join of a row counts** (maintainer): the seat pairs at a join of
  tables pushed together in a row, facing the same way, of two groups
  (`SeatLayout.joins`) — between single desks and between double desks end
  to end alike. A join between two tables that are one group anyway is the
  group's make-up.
- **Gender**: the join term (`criteria.ts`) costs what the table term costs
  a double desk, so two of one gender at a join weigh 2.5 as at a desk. The
  fulfilment counts every join as a case beside the groups, against the most
  tables and joins the class can balance at once (`mostBalancedUnits` in
  `model/bounds.ts`): a student at a desk's end or in the middle of a row
  counts for each of them, which the old greedy count of disjoint tables
  could not see.
- **Tutoring and same-level pairs** (maintainer): a join seats a pair. The
  mixing needs nothing new; the fulfilment counts the pairs formed and the
  pairs the room can seat as the largest matchings over the table groups and
  the joins (`maxMatching`, Edmonds' blossom algorithm), and a student with a
  complement or a peer at the join is met.
- The roles stay with the groups: a row is no working group.

Measured with the mixQuality class (24 students, recommended weights,
"Geschlechter" at its default of 2, "Vordere Plätze" at 8), 30 seeds, plans
of the old and the new mixing both read with the new fulfilment:

| Room, 24 students                       | Overall old → new | Same gender at a join | Gender  | Tutoring | Wishes  |
| --------------------------------------- | ----------------: | --------------------: | ------- | -------- | ------- |
| Four rows of three desks, no aisles     |     84.8 → 84.9 % |        2.8 → 0.4 of 8 | 82 → 93 | 55 → 52  | 59 → 58 |
| Twelve pairs of single desks            |     81.6 → 82.7 % |       3.9 → 0.5 of 12 | 65 → 95 | 41 → 32  | 57 → 49 |
| Four rows of six single desks, no gaps  |     85.7 → 84.6 % |       6.5 → 1.6 of 20 | 65 → 91 | 63 → 49  | 66 → 57 |
| Twelve double desks where the pairs are |            81.5 % |                     — | 94      | 29       | 51      |

The pairs of single desks now mix as the double desks in their place do;
gender gains, tutoring and wishes give a little to it, as they do at double
desks. In a room like the teacher's — six pairs of single desks beside two
tables of four, the sample class, "Geschlechter" at "Sehr wichtig" — the
joins of two of one gender fell from 2–4 of 6 to none in eight seeds of
eight. Rooms without such a join — all rooms of mixQuality —
give the same plans for every seed and read the same, so the figures in
[PERFORMANCE.md](../PERFORMANCE.md) stand; a mix takes no longer.

## Addendum of 2026-11-22: experience of a plan in use

[Decision 0054](0054-experience-of-a-plan-in-use.md) adds "Erfahrung" within
this model: a pair term at the table kinds, `considerPlanFeedback` times
`CRITERION_WEIGHTS.experience` times how much a pair did not work, and a
factor of the repetition term for the pairs of a plan that went well, as
two who wish each other have. The fulfilment counts the pairs of a table
that did not work against the pairs the room forces together
(`fewestPairsTogether`). Without feedback the term is nothing and a mix
treats the criterion as off; every room of mixQuality gives the same plans
as before, seed for seed.

## Addendum of 2026-11-26: who sat together at tables pushed together

The maintainer found that "Wie hat der Plan funktioniert?" offered no table
for desks pushed together and that the circle did not count them as table
neighbours. The cause lay underneath: a usage record
([decision 0010](0010-plan-usage-from-actions.md)) reduced a plan to the
pairs at one table, without the room, so the plans in use knew nobody who
sat at a join. "Wiederholung" did not part them, "Nachbarschaften" did not
list them, and a room of single desks kept no record at all — neither
"Genutzt" nor feedback could be given there.

- **Who sat together is what this model reads** (`seatedTogether`,
  `collectSeatingPairKeys` in `utils/data/planUsage.ts`): everybody at one
  table group and the two at each join of desks in a row
  (`SeatLayout.groups`, `joins`), read in the room the plan was shown, saved
  or made in. Every place that writes or looks up a record passes that room:
  the signals, "Genutzt", the feedback and the question after a plan, the
  plans and mixes behind a record in "Bibliothek", the saved plans that
  stand in for the records and the plan being read (`buildPreviousPairs`'
  `scene`).
- **A record written before keeps counting.** It holds pairs and no room,
  so it cannot be read anew; for a plan with tables pushed together it
  carries the fingerprint of its tables alone. `planPairsOf` gives that one
  as `formerFingerprint`: the record still finds its plan by it, and the
  next signal, marking or feedback for the plan brings its pairs and
  fingerprint up to date instead of adding a second record. Until then it
  counts with the pairs it has.
- **Feedback names the tables of this model**
  ([decision 0054](0054-experience-of-a-plan-in-use.md)): a table group, and
  each join of a row as a table of two. A row of desks is no table, as it is
  no group — a horseshoe would be one table of twenty. A "Nicht gut" without
  a table counts, for the fulfilment, the largest groups of its students who
  are all pairs of each other (`tablesOfPairs`), so a row is its desks and
  joins there as well.
- **The circle** counts the two at a join as table neighbours, as seat
  partners are (`analyzeNeighborhoods`); round a corner and face to face
  only the seat partners are, as at a group table.

Measured with the mixQuality class (24 students, recommended weights), six
plans one after the other, each in use for the next, 30 seeds; "again" is
the share of who sat together in plans two to six that had sat together
earlier in the run:

| Room, 24 students                       | Again old → new | Overall old → new | Wiederholung old → new |
| --------------------------------------- | --------------: | ----------------: | ---------------------: |
| Twelve pairs of single desks            |   77.8 → 14.2 % |     89.8 → 85.2 % |           100 → 89.1 % |
| Four rows of six single desks, no gaps  |   62.4 → 17.5 % |     91.3 → 85.7 % |           100 → 86.0 % |
| Twelve double desks where the pairs are |          13.9 % |            85.2 % |                 89.4 % |

The old figures read 100 % for "Wiederholung" because the fulfilment saw no
repetition either; the pairs of single desks are now parted, and read, as
the double desks in their place are. Rooms without a join — the double desks above,
all rooms of mixQuality — give the same plans for every seed, so the
figures in [PERFORMANCE.md](../PERFORMANCE.md) stand.

## Addendum of 2026-12-13: what the class allows

The maintainer asked whether three strong speakers beside one student
needing support pull "Sprachförderung" down. They do not — the strong
speakers are no case — but the reverse did: one strong speaker and six
students needing support read 17 % at double desks however the plan was
mixed. A search with one criterion at "Sehr wichtig" over 26 students found
four more criteria the class's make-up held below 100 %, while gender,
tutoring, front seats, window and door already counted against what is
possible.

- **Language support** counts against how close the strong speakers can come
  (`closestHelpCredits` in `model/bounds.ts`): each gets the seat that offers
  the most at every rank, two never share a student. The credits a plan
  reached, highest first, are each read against the bound at their rank; a
  rank the bound leaves at 0 is no case.
- **Restless students and those who lose concentration** count the same way
  against the best spread over the units of seats bound by table relations
  (`mostApartCredits`): within a unit every choice of seats is tried, then the
  students are spread over the units. Beside, ahead and behind between units
  are left out, so the bound is never below what a plan reaches, but a room
  with no aisles and more restless students than tables can still read below
  100 %.
- **Body height** counts against the seats in the front half and the back
  half.
- **Social roles** count as the role term weighs them: every further student
  of a role at a table costs alike, so concentrating a role and spreading it
  cost the mixing the same. The old count of balanced tables read four
  leaders at one of seven tables higher than two at each of three. A role is
  now met at as many tables as it could sit at, at most the groups in the
  mix.
- The bounds take every seat of the tables in the mix, empty ones too, since
  a student can be moved there by hand — the safe side: a bound too high
  keeps the best plan a little below 100 %, never reads a plan that could be
  better as 100 %. Where the mixing leaves a front seat empty to spread the
  class evenly over the tables (`seatTargetsFor`), its plan can read a little
  below 100 %.

The mixing is unchanged, seed for seed; only the percentages and counts
change. With one criterion at "Sehr wichtig", 26 students, six seeds:

| Case                                    | 13 double desks | 7 tables of four |
| --------------------------------------- | --------------: | ---------------: |
| One strong speaker, six needing support |      17 → 100 % |       37 → 100 % |
| 13 restless students                    |     100 → 100 % |       63 → 100 % |
| 18 small students                       |      67 → 100 % | 81–89 → 88–100 % |
| Ten leaders                             |     100 → 100 % |    62–71 → 100 % |
| 18 restless students                    |            81 % |             73 % |

**Wishes and repetition** followed the same day:

- **Wishes** count against how many students can sit close to one wished
  classmate (`bestWishCredits`): every wished classmate offers the room's best
  seats round a seat once each, and the students are given to the classmates
  they wish for by a flow of least cost; the credits are read rank by rank as
  above. At the closest relation no more students can meet a wish than pairs
  can (`mostWishedPairs`): at double desks apart a chain of one-sided wishes
  — A wishes B, B wishes C — meets every other one. The pairs are a heaviest
  matching read as a fractional one, half the best assignment of the students
  to each other — the same flow, never below the matching and above it by
  half a pair a ring of an odd number of students at most; in 40 random
  classes of 26 it gave the matching every time. A seat with two such
  neighbours, inside a row of desks pushed together, can meet a whole chain
  and adds 2, so in such rows the bound stays as loose as before; exact there
  would be packing chains into rows, which no plan reading should wait for.
  The ranks below — ahead and behind — stay loose: at double desks apart the
  best plan still reads about 80 % with wishes alone, the rest lying behind
  and ahead of the wished classmates.
- **Repetition** forgives what no plan can avoid (`leastRepetition`): each
  student sits at a seat whose table relations go to classmates no less
  repeated than their least repeated ones, the closest relation to the least;
  empty seats spare as many relations as the most bordered of them have.
  The sum is given back to the worst pairs first. With a history of 14 mixed
  plans the best plan read 67 % at tables of four and 46 % at tables of six;
  it reads 91–93 % and 90–91 % now. The bound is cautious: below it a plan
  that could be better never reads 100 %.

mixQuality, the same plans seed for seed, overall 88.0 → 88.0 % (single
desks), 89.5 → 90.9, 90.1 → 91.2, 87.5 → 89.5 (tables of six), 87.7 → 87.8,
85.6 → 91.8 (history and locks), 90.1 → 90.6, 91.1 → 92.0 (feedback); most of
it is "Soziale Rollen" at group tables (73 → 85 % at fours, 60 → 85 % at
sixes) and the wishes at double desks (59 → 69 %, in the room with history
50 → 94 %, whose desks stand apart in every direction).

## Addendum of 2026-12-13: gender at group tables

The search for criteria held below 100 % (addendum above) found one the
mixing, not the fulfilment, missed: with 20 boys and 6 girls at seven tables
of four, "Geschlechter" read 50 %, 25 to 75 % by the seed, though every table
the class can balance could be. The table term cost the students by which a
gender holds more than half, linearly — and with few of one gender those add
up to the same however they are spread: one girl at each of four tables
costs what two girls at each of two do. The mixing could not tell them
apart; the fulfilment, which counts balanced tables, could.

- **The first student of excess costs in full, every further one half**
  (maintainer: `CRITERION_WEIGHTS.gender.furtherExcess` = 0.5): a table
  brought into balance is worth more than two tables each one student closer.
  Two of the smaller gender now sit together and a table of the other gender
  is left, rather than one student alone among three of the other at every
  table — which is what "no gender holds more than half" asks for, and the
  maintainer's choice.
- **Double desks and joins** never have an excess above 1, so they give the
  same plans as before, seed for seed.

With "Geschlechter" alone, eight seeds:

| Class, room                    | Geschlechter before → after | Tables with one girl alone |
| ------------------------------ | --------------------------: | -------------------------: |
| 20 boys, 6 girls, fours        |                  50 → 100 % |                    4.5 → 2 |
| 16 boys, 10 girls, fours       |                  84 → 100 % |                    3.4 → 2 |
| 20 boys, 8 girls, sixes        |                  35 → 100 % |                    1.9 → 1 |
| 17 boys, 11 girls, sixes       |                  75 → 100 % |                      0 → 1 |
| 20 boys, 6 girls, double desks |                 100 → 100 % |                          6 |

The girls left alone after it sit at tables of three, where two boys and a
girl are balanced. A factor of 0.25 balanced as well with the criterion
alone, but gave back what the recommended weights gained at tables of six.
mixQuality, recommended weights: tables of four 91.2 → 91.5 % ("Geschlechter"
84.7 → 88.7 %), of six 89.5 → 90.2 % (85.0 → 90.5 %), with feedback 92.0 →
92.1 %, mixed and turned 87.8 → 87.7 %; the four rooms of single and double
desks give the same plans. A mix takes no longer.
