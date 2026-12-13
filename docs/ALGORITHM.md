# Algorithm Documentation

> **Status:** current · **Last reviewed:** 2026-12-13

This document describes the algorithms used in the Klassenplan seating generator.

## Overview

A plan is mixed in two phases that decide by one score:

1.  **Construction**: the students are placed one by one, each on the seat that costs the plan least so far.
2.  **Refinement**: simulated annealing swaps students to lower the score.

Both run as one session, in one worker call (`mix:run`, `runMixSession`), and
decide by the same facts ([decision 0027](decisions/0027-one-mix-session.md)):
the tables' targets the construction draws, and the pairs of the plans in use
— never an earlier mix or the plan on screen as such
([decision 0032](decisions/0032-repetition-reads-plans-in-use.md)) —
weighed alike in both phases, never the pairs the construction itself just
made. They also decide by the same **criterion model**
([decision 0031](decisions/0031-one-criterion-model.md)), which the
fulfilment beside each criterion and the highlights on the seats read too: a
criterion is written down once, so what a teacher reads is what was optimised.

| UI action                                   | Runs                                                                         |
| :------------------------------------------ | :--------------------------------------------------------------------------- |
| "Mischen" / shuffle, at least one criterion | three starts of construction and refinement, the best plan by the score wins |
| "Mischen" / shuffle, all weights at 0       | the students dealt onto the seats at random (Fisher–Yates), nothing else     |
| The first plan on the plan layer            | the same as "Mischen", with the teacher's weights (`useSeatingWizard`)       |

Nothing refines outside a mix: a restored backup keeps its plan as it was
saved. The mix history gains one entry per mix, the arrangement the session
settled on — the one on screen, the plan the teacher actually got.

## The criterion model

`src/utils/algorithm/model/` holds it:

- **`seatRelations.ts`** relates every two seats of a scene once. At one
  table: `partner` (the seat pair by index — (0,1), (2,3), (4,5)), `corner`
  (round the corner: cells that touch at different edges), `opposite` (across
  the table: facing edges in one column or row) and `table` (every seat
  further away), read from the template's grid and the edge each seat faces,
  so a turn changes nothing; a seat count no template knows keeps the pair
  and the rest of the table. At a table of six the head's pair 0–1 meets 4
  and 2 round the corner (0–4, 1–2), 4–2 and 5–3 face each other, the other
  eight pairs are further away; at a table of four 0–2 and 1–3 face each
  other and the diagonals are further away. At another table, only the
  nearest seat in each direction
  — `beside` along the board, `ahead` towards it, `behind` away from it. The
  directions are read relative to the board (`determineFrontDirection`), not
  the screen, and a turned table meets its neighbours where it is drawn. A gap
  of more than `ADJACENT_GAP` (40 px, about 45 cm) along the board is an
  aisle; the next row counts while the gap is at most `ROW_GAP` (70 px, the
  room a chair takes). Diagonal seats and a seat beyond a seat are no
  neighbours. "Neu einrichten" leaves 60 px between desks along the board, so
  there the desks of a row are apart and the row behind is close; group
  tables it sets further apart than a row, so two islands are no neighbours
  (decision 0053).
  **Tables pushed together** — seat cells meeting edge to edge, at most
  `JOIN_GAP` (10 px, a grid step) apart — relate as at one table, by where
  the two chairs point (`joinedKind`): at right angles, as in an L of two
  desks, `corner`; facing each other across the join, as two desks pushed
  together into a table of four, `opposite`. Those tables are one **group**
  (`SeatLayout.groups`), and what a table's make-up decides — gender, roles,
  tutoring, and the hint on students avoiding each other — reads the group.
  Desks pushed together in a row, all facing the same way, stay desks of their
  own, but the two seats at each join are as close as seat partners
  (`partner`), so everybody but the ends of the row has two neighbours, and
  their make-up counts as a double desk's (`SeatLayout.joins`): two of one
  gender there cost what they cost at a double desk (the join term), and a
  join seats a tutoring or same-level pair. A room without a gap that narrow
  mixes as before. "Neu einrichten" leaves at
  least 15 px between the tables of one kind; its arrangements push desks
  together on purpose — a horseshoe's legs, a conference table, desks along a
  wall — and leave corners open.
- **`criteria.ts`** writes every criterion down once, as a `pair` term (two
  students in a relation), a `seat` term (a student on a seat), a `table`
  term (who shares a table group), the `join` term (who sits at a join of
  desks in a row), the language term (who sits around a student
  needing support) or the hand term (who sits to a left-hander's left, by
  `SeatLayout.leftOf`: the seat directly to the left as the student faces the
  table, the chair's direction turned with it, at the same table or the next
  one with no aisle between). A relation weighs by `RELATION_WEIGHTS` — partner 1,
  corner and opposite 0.8, beside 0.5, table 0.4, ahead and behind 0.3 — and
  a criterion by its weight and the multipliers in `CRITERION_WEIGHTS`.
- **`objective.ts`** builds a context once per mix and sums the terms
  (`scoreArrangement`); `swapDelta` computes what a swap changes exactly, by
  every relation the two seats take part in and the language and hand terms
  of the seats around them; `placementCost` what placing a student adds.
- **`fulfilment.ts`** turns the same terms into the cases the fulfilment and
  the highlights read (see [Fulfilment](#fulfilment)).

What each criterion counts ("same table" is partner, corner, opposite and
table):

| Criterion                     | Term                                                                                    | Relations                      |
| :---------------------------- | :-------------------------------------------------------------------------------------- | :----------------------------- |
| Wunschpartner                 | reward per directed wish, by its place in the list (1 / 0.85 / 0.7)                     | all                            |
| Distanzwünsche                | penalty per directed distance wish, twice a wish's weight (1 / 0.9 / 0.8)               | all                            |
| Unruhe, Ablenkbarkeit         | penalty for two restless or two distractible students, by the larger special weight     | all                            |
| Ablenkbar neben Unruhig       | penalty when one is distractible and the other restless, either way round               | all                            |
| Wiederholung                  | penalty by the history's weight of the pair; half for two who wish each other           | same table                     |
| Geschlechter                  | per table the students by which a gender holds more than half; same gender side by side | partner, corner, beside; table |
| Fördern (heterogen / homogen) | reward for a strong and a weak student (or two of one level), penalty for the other     | same table                     |
| Schüchternheit                | penalty for a shy student with no taken seat close by                                   | same table, beside             |
| Sprachförderung               | reward for a student needing support by the closest strong speaker                      | same table, beside             |
| Soziale Rollen                | per table: the same role twice, loners and mediators, a leader beside a mediator        | table                          |
| Vordere Plätze                | by the rows behind the front rows (see [Front seats](#front-seats))                     | —                              |
| Körpergröße, Fenster, Tür     | by the seat's depth (0 at the back, 1 at the front) or distance to window and door      | —                              |
| Freier Nachbarplatz           | penalty per classmate beside a student needing the seat free, twice a wish's weight     | partner, beside                |
| Linkshänder                   | penalty for a right-hander directly to a left-hander's left                             | the seat to the left           |

Boys, girls and diverse students are three genders of their own; "not stated"
counts for none. At a table the first student of excess costs in full and
every further one half (`furtherExcess`): a table brought into balance is
worth more than two tables each one student closer, so two of the smaller
gender sit together rather than one alone at each of two tables. A criterion
off costs nothing, and only one performance
criterion applies ([decision 0013](decisions/0013-one-performance-criterion.md)).

## How many students a table takes

Before a student is placed, `seatTargetsFor()`
(`src/utils/algorithm/seatTargets.ts`) decides how many students each table
takes. A seat at or beyond its table's target stays empty: the construction
skips it, and the refinement refuses a swap that would fill it. The
construction also stops at a table that has its count, and so does the
refinement of a mix, by the construction's targets — a student locked to a
back seat leaves the seats before it open to the index check. A refinement run
on its own draws targets of its own and counts only the tables
`tablesHeldByCount` names (every table when filling from the front, otherwise
the tables out of the mix), since holding the rest to its own draw would only
narrow its search. Two properties of the room change the
targets ([decision 0026](decisions/0026-tables-out-of-the-mix.md)):

- **A table out of the mix** (`ClassroomTable.inactive`) takes nobody. A
  student locked to one of its seats stays there and needs no other seat; the
  students needing a front seat only get seats of the mix.
- **Filling from the front** (`ClassroomScene.fillFromFront`) fills the tables
  of the mix to the brim one after the other: row by row away from the board
  (tables less than `FRONT_ROW_TOLERANCE` apart count as one row) and, within a
  row, from the board's middle outwards (`frontToBackTableOrder`). Locked
  students keep their tables first. The order is fixed, so construction and
  refinement agree on which tables stay empty.

Without either, the students spread evenly over all tables from a random one
on (`evenTargetsFor`).

## Front seats

"Vordere Plätze" acts by its level ([decision 0031](decisions/0031-one-criterion-model.md)):

- **"Sehr wichtig"** keeps every student needing a front seat within the front
  pool (`model/frontPool.ts`): row by row away from the board, as "Von vorne
  besetzen" counts rows, the seats the tables take until all of them fit. A
  table set a few pixels forward by hand is no row of its own. Who sits beside
  whom in the pool is up to every other criterion; the refinement may swap
  such students within it, never out of it. A lock wins.
- **"Wichtig" and "Beachten"** count by rows (`frontRowsOf`): the front rows
  as above cost nothing, the row behind them still counts as a front seat and
  costs little (`CRITERION_WEIGHTS.front.toleratedRow`, 0.15), the first row
  that no longer does costs 1 and every row behind it 0.25 more
  (`frontSeatCost`). The row behind is granted only while a row of the mix
  stays behind it, so a room two rows deep keeps its back row a back row. A
  student needing a front seat therefore takes the front row when nothing
  else matters, gives way to the second row for a criterion weighed more and
  reaches the third only for a much heavier one. The fulfilment counts the
  same: the front rows and the tolerated row are met, a row further back is
  not.

The recommended weight and the presets set "Sehr wichtig". Settings stored
before carry no `criteriaVersion`; a level below "Sehr wichtig" is lifted to
it once (`migrateStoredMixSettings`) where stored settings come in, since
until then every level kept the students in the front row. Settings from
before version 3 take "Erfahrung" at its default once, unless every weight is
off ([decision 0054](decisions/0054-experience-of-a-plan-in-use.md)).

## Construction

Locked students take their seats first. Without a criterion that is all the
construction knows: the other students are dealt onto the seats the tables
take in a random order, every order equally likely — no hidden order, no
seat preferred.

With criteria, the students needing a front seat "Sehr wichtig" are placed
first, within the pool; then the others, the most bound first (how many of
the active criteria ask something of them), wish partners right after each
other (`reorderByWishPartners`). Each takes the seat with the lowest
`placementCost`, plus what the seat still promises: a student whose wish or
tutoring partner is not seated yet prefers a seat with room beside it. A tie
falls to each tied seat alike — the n-th tie replaces the choice with
probability 1/n.

## Refinement Strategies

The refinement is **simulated annealing** on the score of the criterion model
([decision 0004](decisions/0004-simulated-annealing-default.md)); it is the
only refinement there is ([decision 0031](decisions/0031-one-criterion-model.md)).

**Concept**: The algorithm explores the solution space by trying random swaps
— a student who may move, picked evenly, and any seat.

- If a swap improves the score, it is **always accepted**.
- If a swap _worsens_ the score, it is **accepted with a probability** that depends on:
  1.  How much worse the new score is (small regressions are accepted more often).
  2.  The current "temperature" (early in the process, chaos is allowed; later, only improvements are accepted).

**Formula**: $P(accept) = e^{(currentScore - newScore) / temperature}$

The difference a swap makes comes from `swapDelta`, exactly: the running score
is what decides which arrangement counts as the best one seen, and the
arrangement handed back is never worse than the one the refinement started
from. A swap keeps the seats beyond a table's target empty, holds every table
of a mix to the construction's count, never moves a locked student and keeps
a student needing a front seat "Sehr wichtig" in the pool.

"Mischen" runs **three starts** of construction and annealing, each from a
random stream of its own, and keeps the best plan by the score — never one
worse than a construction. One annealing comes close to its best; the starts
settle what one leaves to chance
([PERFORMANCE.md](PERFORMANCE.md#algorithm-runtime)).

## Configuration

The **Simulated Annealing** process is controlled by these parameters:

| Parameter           | Default | Description                                                                               |
| :------------------ | :------ | :---------------------------------------------------------------------------------------- |
| `initialTemp`       | `10.0`  | Starting "chaos" level. Higher values allow more bad swaps early on.                      |
| `coolingRate`       | `0.97`  | How fast the system cools down (0-1). closer to 1 = slower cooling, more thorough search. |
| `iterationsPerTemp` | `50`    | Number of swap attempts at each temperature step.                                         |
| `minTemp`           | `0.01`  | When to stop.                                                                             |

## Fulfilment

The percentage beside a criterion and the highlights on the seats come from
`model/fulfilment.ts`, by the same relations and terms the mixing weighs. A
criterion is a set of cases — a student, a wish, a table — and every case gets
a credit from 0 to 1: a restless student with a restless seat partner 0, with
a restless classmate directly behind 0.7, with none close 1. The percentage is
the mean credit, the highlight of a seat the lowest credit of the cases it
takes part in.

The cases are counted against what the room and the class allow, so 100 % is a
plan the mixing could not improve on that criterion:

- A student with wishes counts once, by the wish met best — one seat partner
  cannot meet two wishes — and a wish met as well as the room allows is met:
  at single desks the seat beside. A classmate wished for by more students
  than can sit round one seat leaves the rest at less: the students are given
  to the classmates they wish for, each offering the room's best seats round
  a seat once (`bestWishCredits`, a flow of least cost), and the credits are
  read rank by rank against that. At the closest relation — the seat
  partner, at single desks the seat beside — no more students meet a wish
  than pairs can (`mostWishedPairs`): at desks apart, of a chain of one-sided
  wishes — A wishes B, B wishes C — only every other one. A seat with two
  such neighbours, inside a row of desks pushed together, can meet a chain,
  and lifts the bound by 2. The ranks below — ahead and behind — stay
  loose.
- Repetition forgives what no plan can avoid: each student sits at least
  with their least repeated classmates, as many as a seat has at its table
  (`leastRepetition`), empty seats sparing some. That much is given back to
  the worst pairs first, so a class that sat with everybody over many plans
  at group tables no longer reads half; the bound is cautious, and after many
  plans the best plan still reads about 90 %.
- Tutoring and same-level pairs count against the pairs the class and the
  tables can hold — the most pairs the table groups and the joins of a row
  can seat at once (`model/bounds.ts`, a largest matching); at single desks
  standing apart there is none.
- Gender counts against the tables and joins the class's make-up can
  balance: with 20 boys and 8 girls at 14 double desks, 8 mixed desks are all
  there can be. A student at a desk's end or in the middle of a row counts
  for every table and join they sit at, so in a row of single desks one girl
  between two boys balances two joins (`mostBalancedUnits`).
- A free seat beside counts against the seats that can have one: seats of the
  tables in the mix with no seat beside them, and the empty seats in the mix.
  A full room has none, and the criterion no case
  ([decision 0043](decisions/0043-free-neighbour-seat-and-left-handers.md)).
- Window and door seats count against the seats nearest to them: with three
  students wanting a window, a seat as near as the third-nearest seat of the
  tables in the mix — or up to `ADJACENT_GAP` farther — is met, the farthest
  seat of the room not at all, and linear between.
- Language support counts against how close the strong speakers can come:
  one strong speaker at a double desk reaches one student needing support,
  at a table of four the seats round it. The credits a plan reached, highest
  first, are each read against the best the room and the strong speakers
  allow at that rank (`closestHelpCredits`); strong speakers without such a
  student beside them are no case.
- Restless students and those who lose concentration count against the best
  spread over the tables: with more of them than tables, some must share
  one, and the best seats at it are full credit (`mostApartCredits`, every
  choice of seats tried per table group). Beside, ahead and behind between
  tables are left out of that bound, so in a room with no aisles a very
  restless class can still read below 100 %.
- Body height counts against the seats in the front half for small students
  and in the back half for tall ones.
- Social roles count as the mixing weighs them, where every further student
  of a role at a table costs alike: a role is met at as many tables as it
  could sit at — as many as it has students, at most the tables there are.
  Four leaders at three desks read 100 % however the fourth is placed.
- These bounds take every seat of the tables in the mix, empty ones too: a
  small student can be moved to an empty seat at the front by hand. Where the
  mixing leaves such a seat empty to spread the class evenly, its plan can
  read a little below 100 %.
- A wish the wished classmate answers with a distance wish is the distance
  wish's case while distance wishes count.
- A plan is no repetition of itself: when it is the newest mix, that mix is no
  history, and the mix before it counts as the plan that was on screen.

## Hints

`model/feasibility.ts` names in the plan's inspector what the mixing cannot
meet, while there is something to say: more students needing a front seat
"Sehr wichtig" than the front row holds, a group of students avoiding each
other larger than the tables in the mix, a wish answered with a distance wish,
and a student wished for by more classmates than can sit around anybody in
the room.

---

## Plan Usage Record

`avoidPreviousPairs` reads pair weights from `buildPreviousPairs()`
(`src/utils/pairs.ts`). It once fed on the mix history, which had a known
weakness: teachers shuffle many times before settling, so the mix history is
mostly experiments, and a pair that happened to come up in a dozen consecutive
tries looked exactly like a pair that really sat together for a term. Since
[decision 0032](decisions/0032-repetition-reads-plans-in-use.md) no mix counts
at all.

The plan usage record fixes that. It notes which arrangements were **actually in
use**, derived from actions that only happen for a real plan — no extra step in
the UI:

| Signal      | Raised by                                       | Confidence |
| :---------- | :---------------------------------------------- | ---------: |
| `presented` | `/present` after 30 s of dwell time, table mode |        1.0 |
| `exported`  | print, PDF, PNG or SVG export of a table plan   |        1.0 |
| `saved`     | a plan saved under a name the teacher chose     |        0.8 |
| `edited`    | seats rearranged by hand (debounced 4 s)        |        0.3 |
| `marked`    | "Genutzt" in a plan's inspector, "Bibliothek"   |        1.0 |

A record is rated by its **strongest** signal, never by their sum: presenting a
plan twice is not better evidence than presenting it once.

**Deduplication** is what keeps the record honest. Every signal is reduced to
the sorted pair keys of the arrangement and hashed into a fingerprint
(`computePlanFingerprint`). A signal whose fingerprint already exists extends
that record — `lastSeenAt` moves, the source is added — instead of appending a
second one. Presenting the same plan every week for a term is therefore one
record spanning that term, not twelve records. Experiments never enter at all,
because nobody presents, exports or names them.

**Who sat together** is read in the room the plan was shown in, as the
criterion model reads it (`seatedTogether`, `collectSeatingPairKeys`):
everybody at one table group — a table, or tables pushed together round a
corner or face to face — and the two at each join of desks pushed together in
a row. A row of desks is its desks and its joins, not one long table. Without
the room every table counts on its own, which is all a record written up to
3.5.0 knew; for a plan with tables pushed together such a record carries
another fingerprint (`formerFingerprint` in `planPairsOf`), still finds its
plan by it, and takes the plan's pairs with the next signal, marking or
feedback for it.

`edited` is deliberately weaker than the rest: rearranging seats says the
teacher means this arrangement, not yet that it was used. Such a record is
_provisional_ and is dropped as soon as a different arrangement turns up. If one
of the stronger signals arrives for the same fingerprint first, it is promoted
instead.

**Where it lives:** `src/utils/data/planUsage.ts` (pure merge rules),
`src/repositories/planUsageStore.ts` (storage, one bucket per class),
`src/hooks/plan/usePlanUsageTracking.ts` (the `edited` signal).

**One bucket per class, and it has to stay that way.** Until 2026-09-14
`activeClass` was set optimistically on a class switch, before the new class's
data had loaded, and an effect could see one class's id beside the previous
class's plans. Class id and class data now change in the same update
([ARCHITECTURE.md](ARCHITECTURE.md#switching-classes)); the one-time backfill
from older saved plans still runs inside `applyPersistedState`
(`src/hooks/useSeatingPersistence.ts`), where the id and the plans come from the
same load, and a pending `edited` signal is dropped when the class changes.
`sweepOrphanPlanUsage` is the backstop: at every start it drops records that name
nobody from the class they sit under, which also repairs buckets contaminated by
earlier versions.

**Starting afresh.** "Zurücksetzen" in the neighbourhood view forgets a class's
neighbourhoods in one click — a new school year, a class mixed up anew.
`resetPlanUsage` empties the bucket and stamps the moment; `buildPreviousPairs`
receives it as `since` and from then on leaves out what came before it: saved
plans dated up to the day of the reset (they carry a day, not a moment).
Without that, the empty bucket would make the saved plans the history of
record again. What is presented, exported or saved afterwards counts as usual.
A class that was never
reset produces exactly the plans it did before
([decision 0023](decisions/0023-neighbourhood-reset.md)).

### Confirmation

The signals are cheap because they are read from what the teacher does anyway —
which also means they can be wrong. So the record is written first and a toast
offers to take it back: doing nothing keeps the plan counted, one click marks it
`confirmed: false`. The prompt appears on the **first strong signal** for an
arrangement, never again for the same one, and never for a hand edit. The
projection keeps it until it is left (`usePlanUsagePrompt`'s
`holdUntilLeft`): the wall faces the class, the question is for the teacher.
The
neighbourhoods in "Bibliothek" list every counted plan and let one be
withdrawn or restored later — in the folder's inspector, and for a pair of
students in theirs. Each plan there is named by the saved plan that seats the same people side
by side, the date it was last used and the room it was made in
(`buildUsageOrigins`); one the class no longer holds keeps "Sitzplan vom" and
its date.

### Marking by hand

A teacher who does not want the plans detected switches "Automatisch erkennen"
off in a plan's inspector in "Bibliothek" — for the whole class, since the
neighbourhoods are the class's. From then on no signal is recorded for it, not
even the one-time backfill, and only what is marked as used counts: "Genutzt"
in the same inspector answers the plan's record (`confirmed: true` or `false`)
or, for a plan nobody detected, creates one with the source `marked`, dated the
day the plan was made so that marking an old plan does not make it the most
recent one. The switch works with the detection on as well, where it does what
the toast's correction does, at any time.

The detected records are kept while the class marks by hand.
`usePlanUsageRecords` resolves them for the mode (`resolvePlanUsageMode`): an
unanswered record reads as not counted, so the neighbourhood view and the
algorithm see only the marked plans, and switching the detection back on lets
the detected ones count again. `buildPreviousPairs` receives the mode as
`manual` (carried as `planUsageManual` beside `planUsageSince`, into the worker
too) and then never falls back to the saved plans — a class that marked
nothing has no history of real plans
([decision 0025](decisions/0025-plan-usage-marked-by-hand.md)).

`isCountedUsage()` in `src/utils/data/planUsage.ts` is the single definition of
what counts, shared by the evaluation and the scoring, so the number a teacher
reads and the number the algorithm optimizes cannot drift apart.

### How the weights are built

`buildPreviousPairs()` reads one history, the plans that were really in use
([decision 0032](decisions/0032-repetition-reads-plans-in-use.md)): the
counted usage records, weighted by `entry.confidence` — or, when no record
counts and the class detects its plans, the saved plans the teacher named
(not the auto-save), each at 1. A mix never counts, neither the mix history
nor the arrangement on screen: a plan on screen that was in use is in the
records anyway, and one that was not is an experiment. That two mixes in a
row turn out differently is left to chance and the other criteria.

The plans decay with recency over the window (`5 + ⌈students / 3⌉` plans, at
most 20): the newest counts fully, the last the window holds
`MIN_DECAY_WEIGHT`, and a plan weighs by its rank alone — last week's plan
weighs the same whether three plans or twelve came before it. A pair that sat
together in several plans adds up, to at most `MAX_PAIR_WEIGHT` = 2, twice a
single plan's weight, so the most frequent pairs are parted first
([decision 0031](decisions/0031-one-criterion-model.md)). The saved plans that
stand in when no usage record counts are ranked by their date. The
construction and the refinement charge a pair `avoidPreviousPairs` times its
weight alike, at the seat partner fully and at the other seats of a table by
their relation weight; the fulfilment counts a pair as repeated up to its
first full weight.

**A plan is no repetition of itself.** The fulfilment and the highlights read
a plan with `buildPreviousPairs`' `plan`: the record with the plan's own
fingerprint, and a saved plan seating the same pairs, are left out. Otherwise
presenting, exporting or saving a plan would turn its own pairs into
repetitions and drop its "Wiederholung" towards 0 %. The mixing passes no
`plan` — the plan on screen, once in use, is the newest plan to part.

### Wishes take turns

A wish does not shield a pair from repetition
([decision 0033](decisions/0033-wishes-take-turns.md)): `historyFactor` in
`src/utils/algorithm/model/criteria.ts` counts every pair in full, and while
`considerWishPartners` is active two students who wish each other at
`CRITERION_WEIGHTS.mutualWishRepetition` = 0.5. A one-sided wish counts like
any pair, so a student with several wishes takes them in turn and the
classmate who was wished is not tied to the one who wished. A friendship holds
anyway: both directions of the wish are rewarded, 16 against at most 12 for a
repetition at the recommended weights, so friends stay together unless
something weighs more. The fulfilment leaves the pairs who wish each other out
of "Wiederholung" (`wishEachOther`), since their staying together is what the
class asked for rather than a repetition the plan failed to part; the mixing
still counts them at half. `MIX_RUNS=1 npx vitest run mixRuns --silent=false` measures a run
of six plans.

### How a plan went

A plan in use can carry feedback
([decision 0054](decisions/0054-experience-of-a-plan-in-use.md)): "Gut", or
"Nicht gut" with the tables at which it did not work.
`buildPlanExperience()` (`src/utils/pairs.ts`) reads it from the counted
usage records, ranked as `buildPreviousPairs` ranks them, the plan being read
left out:

- **A table that did not work** weighs each of its pairs 1. The tables to
  choose are those of who sat together: a table group, and each join of
  desks pushed together in a row, which counts as a double desk. A plan rated
  "Nicht gut" without a table weighs each of its pairs `POOR_PLAN_PAIR_WEIGHT`
  = ¼: repetition parts them anyway, and the rating alone cannot say which
  pair it means; its tables, for the fulfilment, are the largest groups of
  its students who are all pairs of each other (`tablesOfPairs`). A pair adds
  up to `MAX_PAIR_WEIGHT`.
- **It lasts twice as long as a repetition**: fully within the repetition's
  window, then fading to nothing over a second window as long
  (`experienceFactor`). "Zurücksetzen" ends it at once with the records.
- **A plan that went well** gives its pairs — but those that did not work
  elsewhere — `CRITERION_WEIGHTS.goodPlanRepetition` = 0.5 in
  `historyFactor`, as two who wish each other: they may sit together again
  sooner.

`considerPlanFeedback` ("Erfahrung") charges a pair at one table its weight
times `CRITERION_WEIGHTS.experience` = 2 times the pair's weight and relation
weight, on top of the repetition — as much as a distance wish of the same
level. The halving of a good pair applies while "Erfahrung" counts, so "Gut"
acts through "Wiederholung" and needs both. Without feedback the
criterion weighs nothing, and a mix treats it as off (`buildMixProblem`), so
it never turns a mix by no other criterion from chance; its weight is never
cleared for want of data either, since the records load after the class.

The fulfilment counts every pair of a table that did not work, by its weight
and how closely the two sit now. Per table, the pairs its students must form
wherever they sit — spread as evenly as the plan's tables take them
(`fewestPairsTogether` in `bounds.ts`) — are left out, the closest first, so
a table of six spread over four tables still reads 100 %. The pairs of a plan
that went well stay out of "Wiederholung", as those who wish each other do.
