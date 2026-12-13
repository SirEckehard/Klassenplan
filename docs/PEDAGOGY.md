# Pedagogical Foundations and Design Decisions

> **Status:** current · **Last reviewed:** 2026-12-13

This document explains the pedagogical assumptions Klassenplan is built on, why the default weights are set the way they are, and where the tool's limits lie. It is aimed at developers extending the model as well as teachers who want to understand which value judgments the tool encodes.

---

## 1. What Klassenplan can do – and what it cannot

According to educational research, seating arrangements have a small but measurable effect on learning behavior:

- Wannarka & Ruhl (2008): Row arrangements can reduce off-task behavior during individual work
- Marx, Fuhrer & Hartig (1999): Seating layout influences question frequency (horseshoe > rows)

Klassenplan's main value therefore lies not in the _optimal_ seating plan, but in **relieving the teacher's cognitive preparation load** and **structuring reflection** about class composition. The algorithm's output is a suggestion, not a decision.

---

## 2. Attributes: contextual, not diagnostic

All student attributes in Klassenplan (`restless`, `shy`, `concentrationIssues`, `performanceStrong`, `performanceWeak`, `needsFrontSeat`, `needsFreeNeighbourSeat`, `socialRole`) are intended as **contextual descriptions of current behavior**, not as stable diagnoses or personality traits.

Theoretical background:

- **Labeling theory** (Becker 1963; Rist 1970): Once a category is assigned, it feeds back into the assigner's own actions and can permanently shape how the labeled person is perceived.
- **Pygmalion effect** (Rosenthal & Jacobson 1968): Teacher expectations influence student performance. A digital tool that codifies these expectations can amplify the effect.

**Recommendations for teachers:**

- Review and update attributes regularly (at least once per school term). The app helps: every marker carries the day it changed, and after twelve weeks without a change the plan layer asks whether a class's markers still hold ([decision 0044](decisions/0044-markers-carry-a-date.md))
- Use attributes as a tool for seating-plan optimization, not as character descriptions of children
- Reflect on attributes in student conversations where pedagogically appropriate

### Special case: `needsFrontSeat`

As of v1.5.0 this field is deliberately **reason-agnostic**: it only records that a
student should get a fixed seat in the front row, regardless of the underlying
reason (hearing/vision impairment, concentration, height, or simply teacher
preference). The label was changed from "Hearing/vision impairment" to "Front
seats" precisely to avoid encoding a health diagnosis in the data.

If a teacher sets this flag _because of_ a health condition, the **reason** (kept
outside the tool) may still touch **Art. 9 GDPR** (special categories of personal
data: health). The flag itself stores no such reason, but teachers should make
sure there is an appropriate legal basis (e.g. consent from legal guardians, or a
school-law basis) where a health motive applies. German state-level school
data-protection regulations (NRW: VO-DV I; Bavaria: BaySchO; BW: DatenschutzVO
Schule) may impose stricter requirements than the GDPR.

### Special case: `needsFreeNeighbourSeat`

The seat beside a student kept free (since decision
[0043](decisions/0043-free-neighbour-seat-and-left-handers.md)) is
reason-agnostic in the same way: a wheelchair, a school assistant or the room a
student needs to work all read "Freier Nachbarplatz". What holds for the reason
behind a front seat holds here too. `leftHanded` describes how a student
writes, nothing more, and is no health matter.

### Experience with an arrangement, not with a child

How a plan in use went ("Gut", or "Nicht gut" and the tables where it did not
work; [decision 0054](decisions/0054-experience-of-a-plan-in-use.md)) is
recorded on the arrangement, not on a student. A restless table is often a
matter of who sat together, on which day, in which lesson — the same children
apart may work well. Turning that into "unruhig" for each of them would label
every child of the table for something true of the group; feedback on the plan
keeps it where it happened. It stores no reason and no free text, and it
fades: fully for as many plans as repetition counts, then out over as many
again; "Zurücksetzen" in the neighbourhoods ends it at once. When it is one
pair that does not work, the distance wish is the more exact tool; when a plan
went well, its pairs may sit together again sooner rather than being parted
like any repetition. Feedback is still information about the students who sat
at a table, which is why [PRIVACY.md](PRIVACY.md#data-inventory) lists it.

---

## 3. Rationale for the default weights

The weights in [`src/utils/mixSettings.ts`](../src/utils/mixSettings.ts) are normative choices, made transparent here.

| Criterion                               | Default | Rationale                                                                                                                       |
| --------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `considerWishPartners`                  | 8       | Respecting preferred partners is the strongest student preference we can capture directly; high social legitimacy               |
| `avoidConflictPartners`                 | 7       | Conflict avoidance has an immediate effect on classroom climate; slightly below preferred partners                              |
| `avoidPreviousPairs`                    | 6       | Prevents stagnation and encourages new social contacts; broadly accepted in pedagogy                                            |
| `considerPlanFeedback`                  | 6       | The teacher's own experience with an arrangement; weighs nothing until a plan in use has feedback, then like repetition         |
| `avoidRestlessTogether`                 | 5       | Evidence for disruption reduction through spatial separation (Wannarka & Ruhl 2008)                                             |
| `avoidConcentrationTogether`            | 5       | Analogous to `avoidRestlessTogether`; equal weight is deliberate                                                                |
| `avoidConcentrationNearRestless`        | 5       | Interaction between restless and distractible behavior                                                                          |
| `preferLanguageMixing`                  | 4       | Language support through proximity is pedagogically plausible, but not a direct language-support measure (Gogolin & Lange 2011) |
| `peerTutoring`                          | 3       | Effective (Hattie d ≈ 0.55), but only with didactic framing; spatial proximity alone does not create peer tutoring              |
| `homogeneousPerformanceGroups`          | 3       | Weak evidence (Hattie d ≈ 0.12); parity with `peerTutoring` is deliberate, as both approaches are legitimate                    |
| `preferFrontForNeedsFrontSeat`          | 8       | Accessibility measure: "Sehr wichtig" is the only level that guarantees the front row, and the recommendation keeps it there    |
| `preferFrontForSmallerStudents`         | 3       | Visibility heuristic; pragmatic, but no research backing                                                                        |
| `preferGenderMix`                       | 2       | Deliberately low weight; gender categories are complex (Butler 1990); the default signals optionality                           |
| `avoidShyAlone`                         | 2       | Social inclusion matters; low weight because it is hard to operationalize                                                       |
| `preferWindowSeats` / `preferDoorSeats` | 3 / 2   | Individual spatial preferences; no pedagogical evidence, but high subjective relevance                                          |
| `keepNeighbourSeatFree`                 | 8       | Accessibility measure like the front seat; a need weighs twice a wish of the same level                                         |
| `seatLeftHandersLeft`                   | 5       | Writing elbow to elbow is a daily nuisance that costs the plan little to avoid; no research backing                             |
| `distributeSocialRoles`                 | 3       | Balanced table composition as a general heuristic                                                                               |

### What "next to" means

Every criterion about who sits near whom reads the same relations
([decision 0031](decisions/0031-one-criterion-model.md)): the seat partner
counts fully, the rest of a group table strongly, and at another table only
the seat directly beside, in front or behind — relative to the board, with no
aisle in between — less. Restless and distractible students are kept apart in
that sense, wishes are met in it and distance wishes kept, and the fulfilment
a teacher reads counts the same: a restless classmate directly behind is a
smaller lapse than a restless seat partner, one across the aisle none.

### Levels

A criterion is set on one of four levels, and the mix weighs it accordingly —
a criterion at "Beachten" gives way to one at "Wichtig". "Vordere Plätze" is
the one criterion whose top level is a rule rather than a weight: at "Sehr
wichtig" the students needing a front seat stay in the front rows whatever
else the mix weighs. Below it the row behind them counts as a front seat
too, and a student sits further back only when a criterion weighed more asks
for it — enough for a student who needs to be near the teacher rather than to
read the board. A student who needs it for hearing or seeing should be at
"Sehr wichtig", which is why the recommendation sets it.

### Gender

Boys, girls and diverse students are three genders of their own; a student
without a stated gender counts for none. A table counts as mixed while no
gender holds more than half of it, so one diverse student at a table of six
leaves it as mixed as it was, and two diverse students at one double desk are
as unmixed as two boys. With few of one gender, mixing seats two of them
together and leaves a table of the other gender alone rather than one student
alone among three of the other at every table. The criterion is offered once
two different genders are in the class.

### A weight only acts where the class has the data

A criterion is offered only when the class carries the data it needs – no preferred partner, no `considerWishPartners`. Weights for criteria the inspector does not show are set to 0 rather than left in place, so a plan is never built on a criterion the teacher cannot see or change ([decision 0016](decisions/0016-hidden-criteria-carry-no-weight.md)). Distractibility is available for two distractible students **or** for one distractible student and at least one restless classmate, because it governs both distances; its two weights (`avoidConcentrationTogether`, `avoidConcentrationNearRestless`) move as one. "Erfahrung" (`considerPlanFeedback`) shows once a plan in use has feedback; its weight is kept meanwhile, since without feedback it acts on nothing.

### Tension between `peerTutoring` and `homogeneousPerformanceGroups`

Both criteria carry the same recommended weight. This is intentional: both approaches are legitimate and teachers should choose. They are either/or: the controls set the other one to 0, settings hold only one of the two, and the mixing and the fulfilment apply the same one — the higher weight, `peerTutoring` on a tie ([decision 0013](decisions/0013-one-performance-criterion.md)). A strong or weak student beside a student of neither level costs nothing: peer tutoring rewards a strong and a weak student at one table and keeps two weak (or two strong) students apart, nothing else.

---

## 4. Peer tutoring

Peer tutoring is one of the most effective learning methods (Hattie d ≈ 0.55; Topping 2005), but **only with didactic framing** (role clarity, task rotation, teacher monitoring). A seating plan produces spatial proximity, not a tutoring relationship. Activating the `peerTutoring` criterion therefore makes sense when teachers actively plan peer-tutoring phases – it should not be understood as a passively effective measure.

---

## 5. Language mixing (DaZ)

The `preferLanguageMixing` criterion pairs language-strong students with DaZ students (_Deutsch als Zweitsprache_ – German as a second language). Pedagogically well-intentioned, but worth critical reflection:

- Language support has to happen **didactically and methodically**, not through spatial proximity alone (Gogolin & Lange 2011)
- The language-strong child can be pushed into a translator role, which can strain the relationship (Dirim & Mecheril 2010)
- Two DaZ children sharing a first language can support each other productively through translanguaging (García & Wei 2014)

This criterion should be activated context-specifically, not as a permanent setting.

---

## 6. Social roles

The `loner` value in `SocialRole` describes introverted or independently working behavior. Introversion is a neutral personality dimension (Cain 2012), not a pedagogical weakness. The algorithm therefore classifies `loner` as `neutral` – the scoring code preferentially places students with this attribute next to mediator or social-hub roles, without treating them as a problem.

---

## 7. Further reading

- Becker, H. S. (1963). _Outsiders: Studies in the Sociology of Deviance_. Free Press.
- Butler, J. (1990). _Gender Trouble_. Routledge.
- Cain, S. (2012). _Quiet: The Power of Introverts in a World That Can't Stop Talking_. Crown.
- Dirim, İ., & Mecheril, P. (2010). Die Sprache(n) der Migrationsgesellschaft. In P. Mecheril et al., _Migrationspädagogik_. Beltz.
- García, O., & Wei, L. (2014). _Translanguaging: Language, Bilingualism and Education_. Palgrave Macmillan.
- Gogolin, I., & Lange, I. (2011). _Bildungssprache und Durchgängige Sprachbildung_. Waxmann.
- Hattie, J. (2009). _Visible Learning: A Synthesis of Over 800 Meta-Analyses Relating to Achievement_. Routledge.
- O'Neil, C. (2016). _Weapons of Math Destruction_. Crown.
- Reich, K. (2014). _Inklusive Didaktik: Bausteine für eine inklusive Schule_. Beltz.
- Rist, R. C. (1970). Student Social Class and Teacher Expectations. _Harvard Educational Review_, 40(3).
- Rosenthal, R., & Jacobson, L. (1968). _Pygmalion in the Classroom_. Holt, Rinehart and Winston.
- Slavin, R. E. (1995). _Cooperative Learning: Theory, Research, and Practice_ (2nd ed.). Allyn & Bacon.
- Topping, K. J. (2005). Trends in peer learning. _Educational Psychology_, 25(6).
- Wannarka, R., & Ruhl, K. (2008). Seating arrangements that promote positive academic and behavioural outcomes. _Support for Learning_, 23(2).
