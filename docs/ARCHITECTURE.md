# Architecture

> **Status:** current · **Last reviewed:** 2027-01-02 · **Maintainer:** Eike
> Schäfer · **Describes:** Klassenplan 3.1.2

This is the entry point for anyone who wants to understand _why_ Klassenplan is
built the way it is. The documents linked at the end explain the individual
parts in depth; this one explains what they are for and how they fit together.

## Objective

Klassenplan helps teachers build, adjust and present seating plans from a class
list they already have — entirely in the browser, without an account, and
without student data ever leaving the device.

## Background

Teachers rebuild seating plans several times a year. Research puts the effect
of a seating arrangement on learning at a small d ≈ 0.1–0.2
([PEDAGOGY.md](PEDAGOGY.md)), so the value of a tool is not a mathematically
optimal plan. It lies in taking the preparation load off the teacher and in
structuring the reflection about how a class is composed. The algorithm's result
is a suggestion, never a decision.

The inputs are sensitive: names, optional photos and short descriptions of
current behaviour, mostly of minors. Depending on the reason behind it, a flag
such as `needsFrontSeat` can even touch Art. 9 GDPR. Klassenplan therefore runs
completely in the browser. The server only delivers static files; there is no
account, no server-side storage and no telemetry
([decision 0001](decisions/0001-offline-first-no-server.md)). Most of the
architecture follows from that one decision: the algorithm runs in a web worker,
data lives in IndexedDB, the app works offline as a PWA, moving between devices
happens through an encrypted backup file, and search engines get prerendered
HTML instead of a server-rendered page.

Klassenplan has been released since v1.0.0 (August 2025), works offline since
v1.2.0 and has been open source since v1.6.0 (June 2026);
[CHANGELOG.md](CHANGELOG.md) shows how it grew.

## Goals

1. **A usable plan in a few steps from the list the school already has.** Class
   lists exported from WebUntis, Schulmanager Online or SchILD-NRW import as
   they are; nobody has to retype a class.
2. **Student data stays on the teacher's device.** Nothing is transmitted,
   nothing is stored on a server.
3. **Teachers do not lose their work.** Changes are saved automatically, an
   encrypted backup moves everything to another device, and a reminder appears
   when the last backup is more than 30 days old.
4. **It works where lessons happen:** on the projector or whiteboard for a
   whole school day, on a tablet, on a laptop — and offline once loaded.
5. **The teacher stays in charge.** Seats can be locked and moved by hand, the
   weights are adjustable, statistics show which criteria a plan meets, and the
   pedagogical assumptions behind the defaults are written down.
6. **Everyone can use it:** keyboard only, with a screen reader, at 200 % zoom,
   in German or English.
7. **A school can run its own copy** from the published Docker image.

## Non-goals

- **No accounts, no sync, no sharing.** The only way data leaves a browser is
  a backup file the teacher exports.
- **No server-side storage, analytics, telemetry or remote logging.**
- **No classes above 36 students.**
- **No diagnoses.** Student attributes describe current behaviour in context;
  `needsFrontSeat` deliberately stores no reason.
- **No claim to the optimal plan** and no replacement for pedagogical judgement.
- **No free-form room geometry.** The room is a fixed 900 × 600 scene.
- **Phones are secondary.** The layout works there, but desktop, projector and
  tablet come first.
- **No English legal pages.** Impressum and Datenschutz are German only, as
  German law requires.

## Scenarios

**1. A new class at the start of the school year.** A teacher exports the class
list from WebUntis and drops the CSV onto the class layer. The import runs in its own
worker, detects the encoding and the WebUntis columns, and names the format it
found. On the room layer the teacher places tables from the toolbar and marks
window, door and board. On the plan layer they set a few criteria and press
_Mischen_: the
arrangement is constructed and then refined in the algorithm worker, so the UI
stays responsive. They swap two students by hand, lock one seat and save the
plan under a name — which the plan usage record notes as a plan that is really
in use.

**2. On the projector for a whole school day.** The teacher opens `/present` on
the classroom PC in the morning and leaves the tab open. After 30 seconds the
plan counts as presented. If a new version is deployed during the day, the open
tab notices within the hour and _offers_ a reload; it never reloads on its own
in the middle of a lesson.

**3. A new term, new neighbours.** Months later the teacher shuffles again. The
"avoid previous pairs" criterion reads the plans that were really used —
presented, exported, saved — instead of the dozens of experiments from the
afternoon the first plan was made. A plan that was counted by mistake can be
withdrawn in the neighbourhoods of "Bibliothek" — or the teacher switches the
detection off there and marks the plans in use by hand
([decision 0025](decisions/0025-plan-usage-marked-by-hand.md)).

**4. Moving to another device.** The teacher exports an encrypted backup with a
password of at least eight characters, copies the file to the school laptop and
imports it there. The password is never stored; without it the file is
unreadable.

**5. A school hosts its own instance.** An IT administrator runs
`docker compose up -d` with `SITE_URL` set to the school's domain and puts a
TLS-terminating reverse proxy in front. The image already carries the security
headers.

**6. A shared computer in the staff room.** Data is stored unencrypted in the
browser profile, so anyone using the same profile can read it. This is a known
trade-off of having no server and no account ([SECURITY.md](SECURITY.md)); the
mitigation today is organisational — one browser profile per person.

**7. Trying it out before committing a class list.** A teacher hears about
Klassenplan from a colleague, opens the generator and chooses _Beispielklasse
laden_ in the empty class list. Klassenplan creates an ordinary class with 24
invented students, drawn pictures and a furnished room. A short tour points out
the class switcher, the add menu, the attributes and the backup at the foot of
the toolbar; the room and the seating plan get a tour of their
own when they first open, including the criteria in the inspector, the
statistics and the seating circle. Convinced, the teacher imports the real list into a new class and
deletes the sample class
([decision 0015](decisions/0015-onboarding-sample-class-and-tour.md)).

## Constraints

| Constraint                | Value                                     | Why                                                                                                                                                                                |
| ------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No server                 | static files only                         | Follows from goal 2. Consequences: no telemetry, prerendering for SEO, canonical URLs from the build-time `SITE_URL`, backups as files                                             |
| Students per class        | 36 (`MAX_STUDENTS`)                       | Documented both as algorithm cost ([AGENTS.md](../AGENTS.md)) and as a cap on imported data ([SECURITY.md](SECURITY.md)); the original reason is not recorded — see open questions |
| Room                      | 900 × 600 scene                           | Sized for up to 36 students (`constants.ts`); editor, export and presentation share one coordinate system                                                                          |
| Mix history               | 20 entries (`MIX_HISTORY_LIMIT`)          | Bounds memory and storage; also the most plans in use the repetition criterion looks at, which reads no mix ([decision 0032](decisions/0032-repetition-reads-plans-in-use.md))     |
| Backup files              | 24 MB decrypted, file limit derived       | Rejects corrupted or malicious files before parsing ([backup-format.md](backup-format.md))                                                                                         |
| Student photos            | 20 MB input, stored as ~160 px JPEG       | Keeps IndexedDB small and strips EXIF/GPS by re-encoding                                                                                                                           |
| Content Security Policy   | `script-src 'self'`, `connect-src 'self'` | No inline scripts, no third-party requests; speculation rules come as an HTTP header                                                                                               |
| Algorithm request timeout | 120 s by default                          | A stuck worker must fail visibly instead of silently re-running on the main thread                                                                                                 |

## How the parts fit together

### Layers

```mermaid
flowchart TD
  subgraph ui["UI — src/pages, src/components"]
    wizard["Shell layers 1–3 + export + Bibliothek"]
    canvas["Classroom canvas"]
    present["/present, /export, /bibliothek"]
  end

  subgraph ctx["Contexts — src/contexts/seatingPlan"]
    domain["ClassManagement · StudentManagement<br/>ClassroomLayout · SeatingAlgorithm · CanvasPreferences"]
    bridge["SeatingPlanStoreProvider<br/>useSyncExternalStore snapshots"]
  end

  generator["useSeatingGenerator<br/>orchestration, undo/redo"]
  state["useSeatingState<br/>Zustand stores + state hooks"]
  machines["XState machines<br/>canvasPointer · keyboardInteraction"]
  persistence["useSeatingPersistence<br/>persist queue: debounced, versioned"]
  repos["Repositories<br/>Result pattern"]
  idb[("IndexedDB<br/>via idbClient")]
  ls[("localStorage<br/>UI preferences")]
  client["algorithmWorkerClient"]
  worker["algorithmWorker"]
  ops["algorithmOperations<br/>single implementation"]
  algo["utils/algorithm"]

  wizard --> domain
  present --> domain
  canvas --> machines
  canvas --> domain
  domain --> bridge --> generator
  generator --> state
  generator --> persistence --> repos --> idb
  generator --> client --> worker --> ops --> algo
  client -.->|inline fallback| ops
  ui -.-> ls
```

- **UI** components read trimmed state and actions from the domain contexts, not
  from the generator directly. `/present`, `/export` and `/bibliothek` sit inside
  the same provider tree, so they show exactly what the workspace shows;
  "Bibliothek" reads the classes that are not open from the repository
  (`useClassLibrary`), never the open one.
- **`useSeatingGenerator`** composes state, persistence, algorithm calls, class
  management and the plan usage record into one snapshot. The contexts slice
  that snapshot so a component only re-renders for what it uses.
- **Canvas interaction** (pointer and keyboard) is modelled as XState machines;
  domain data stays in the stores. See
  [canvas-interactions.md](canvas-interactions.md).
- **Persistence** is decoupled from rendering: state changes are queued per key
  (students, saved plans, mix history, current seating, locks, weights, room,
  circle layout, active plan), debounced and written through the repositories.
  Every repository call returns a `Result` ([ERROR-HANDLING.md](ERROR-HANDLING.md)).
- **The algorithm** runs in a web worker. `algorithmOperations.ts` is the only
  implementation, used by the worker and by the inline fallback alike, so both
  paths share their defaults. The fallback runs when workers are unavailable or
  a request fails; an aborted or timed-out request is rejected instead.

### Shuffling a plan

```mermaid
sequenceDiagram
  actor teacher as Teacher
  participant view as SeatingPlanEditorView
  participant mix as useSeatingMixHandler
  participant algo as useSeatingAlgorithm
  participant client as algorithmWorkerClient
  participant worker as Worker
  participant state as State and persist queue

  teacher->>view: Mischen
  view->>mix: handleMix()
  mix->>algo: generateSeatingPlan(settings, scene, signal)
  algo->>client: callOperation mix:run (refine while a criterion is on)
  client->>worker: postMessage
  Note over worker: runMixSession: construction, then refinement by the same targets and earlier pairs
  worker-->>client: seating, progress stages
  client-->>algo: seating
  algo->>state: set current seating, add mix result, set statistics
  mix->>view: onMix() — the circle follows
  Note over state: queued write to IndexedDB
```

With every weight at 0 the handler uses neutral settings and the session
skips the refinement — the students are dealt onto the seats at random.
Construction and refinement are one worker call that decides by one set of
facts and one score, three starts of it with criteria, and the mix history
records its result once ([decisions 0027](decisions/0027-one-mix-session.md)
and [0031](decisions/0031-one-criterion-model.md)). Nothing refines outside a
mix, a restored backup included. Details in [ALGORITHM.md](ALGORITHM.md).

### Setting the criteria, and reading the result

The weights are the algorithm's; the words around them are the panel's
([decision 0018](decisions/0018-criteria-in-words-with-recipes.md)):

- **`utils/mixImportance.ts`** maps each weight to one of four named levels and
  back, so a criterion is set as "Wichtig" rather than as 5. A weight inside the
  band — a preset's, or one stored by an earlier version — survives being set
  to its own level. There is no slider: the four words are the whole scale.
- **`utils/mixRecipes.ts`** holds five named mixes, the presets
  ("Voreinstellung"), that set all nineteen weights at once. Which one is
  active is derived from the weights, never stored.

### Switching classes

```mermaid
sequenceDiagram
  actor teacher as Teacher
  participant classes as useClassManagement
  participant repo as Repository
  participant gen as useSeatingGenerator
  participant pers as useSeatingPersistence
  participant queue as Persist queue

  teacher->>classes: select class
  classes->>repo: setActiveClass(classId)
  classes->>gen: applyClassReload()
  gen->>pers: reloadCurrentClassData()
  pers->>queue: flushPersistQueue()
  Note right of queue: writes what is still queued for the class that was open
  pers->>repo: loadClassCollection, loadActiveClassSnapshot
  pers->>pers: applyPersistedState: bump versions, then class data and class id in one flushSync
  gen->>gen: another class open: reset undo stacks, sync snapshot
```

A read that fails puts nothing empty on screen: the class a switch wanted to
leave stays open, and the repository goes back to it; where nothing on screen
stands for a stored class any more — at start-up, after another window wrote it,
after a restore or a deletion — no class is open, nothing is written, and the
workspace offers to load again (`classLoadStatus`, `ClassLoadErrorStage`).

The class id never changes ahead of the class data. `useClassManagement` only
records the choice in the repository and reloads; `applyPersistedState` then
sets the class's data and its id inside one `flushSync`, so both arrive in a
single render. A transition is not enough: students, plans and room live in
Zustand stores, which render at once even inside it, while seating and class id
are React state and would wait — the seating sync then looped and froze the
tab. Edits still
queued for the class that was open are written before the load, while the queue
still points at that class — when a write is running already, the flush waits
for it and then writes what arrived meanwhile. Creating a class beside the open
one or deleting another takes the same reload, but the open class comes back as
it was written, so its undo steps and what is unsaved in it stay
(`applyClassReload` resets them only for another class, or for one replaced
from outside). Two guards remain as a backstop: loading bumps the
persist versions, so a job from before the load is discarded, and the restore
gate keeps the freshly loaded data from being queued again. Work that needs the
class id and its data together — such as the plan usage backfill — runs inside
`applyPersistedState`.

Restoring a backup that replaces everything takes the same reload with one
difference: what is queued is dropped, not written
(`reloadCurrentClassData({ discardPending: true })`). The import writes the
open class's pending edits before it starts and holds the restore gate shut
while it puts the backup's top-level fields on screen; written after the new
collection, those fields — the class open when the backup was made — went into
whichever class carried the open class's id there. Once it is done, the undo
histories start afresh, as on a class switch: the class list's and the plan's
are reset, and the room and plan views remount (`reloadGeneration` in their
key), since a backup of the open class keeps its id.

Two windows of the app — two tabs, or the installed app beside a tab — share
the stored classes, and each keeps the class it has open
(`IndexedDBRepository`, see [data-model.md](data-model.md)). When a window
comes back to the front (`visibilitychange`, `focus`) and another one wrote
its open class in the meantime (`isOpenClassChangedElsewhere`, by the class's
`updatedAt`), it takes the class reload above and starts its views afresh
(`reloadGeneration`), so it never writes back a class list or plan it read
before the other window changed them.

### Switching rooms

A class keeps the rooms its plans were made in — its classroom, a lab
([decision 0024](decisions/0024-rooms-of-a-class.md)). Only one is open; its
state is the class's working state. Opening another room, in the room
inspector's "Raum öffnen" or by opening a plan or mix of it, works like opening
another class without the reload: `useRoomManagement` parks the working state
in the room left (`switchRoomState`) and puts the other room's parked state on
screen — tables, seating, locks, circle and open plan — inside one `flushSync`,
for the reason given above: tables in a Zustand store and seating in React
state must not arrive in different renders, or the plan view takes the room
for one its seating no longer fits and mixes anew. The views are keyed by
class and room, so their undo histories, selection and canvas start afresh,
and `useSeatingAlgorithm` drops a mix that ends after another room opened.
Nothing is saved on the way: the room left keeps what it had, unsaved changes
included. A template loaded from "Vorlagen" opens as a room of its own named
after it, and the message after it offers the way back to the room that was
open.

### Where data lives

| Data                                                                                              | Where                                                                                | Notes                                                                          |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Classes: students, saved plans, mix history, current seating, locks, weights, room, circle layout | IndexedDB, one key per class (`spg.class:<id>`) and `spg.classIndex` (decision 0049) | Older single-class keys are migrated on first load                             |
| Room templates                                                                                    | IndexedDB `spg.classroomTemplates`                                                   |                                                                                |
| Plan usage record                                                                                 | IndexedDB `spg.planUsage`, one bucket per class                                      | Pair keys and timestamps only ([ALGORITHM.md](ALGORITHM.md#plan-usage-record)) |
| Student photos                                                                                    | Separate IndexedDB database `spg-student-photos`                                     | Blobs keyed by student id                                                      |
| Name game statistics                                                                              | IndexedDB `spg.nameGameStats`                                                        |                                                                                |
| UI preferences                                                                                    | localStorage                                                                         | No personal data                                                               |
| Backups                                                                                           | A file wherever the teacher saves it                                                 | AES-GCM encrypted ([backup-format.md](backup-format.md))                       |

All IndexedDB access goes through `src/repositories/idbClient.ts`. Live data is
not encrypted ([SECURITY.md](SECURITY.md)). Record shapes, versions, retention
and what "delete all data" removes are described in
[data-model.md](data-model.md).

### Large modules

A handful of files grew past a thousand lines. What each one owns, and what
moved out of it, is listed here, so a change knows where to look and what else
it touches. Pure
logic moves out once it can be tested on its own. React state and wiring move
out as a hook or a component only where they share no ref and no closure with
the rest of the file, or are handed them as the same objects; an effect that
cleans up several parts at once keeps them together, because splitting it
changes behaviour more easily than it looks.

| File (lines on 2026-12-12)                                            | Owns                                                                                                                                                                       | Moved out                                                                                                                                                                                                                                                                                                                                                                                                     | Candidates, not done                                                                                                                        |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/pages/Export.tsx` (823)                                          | Export page: which sheet in which arrangement, its title and the substitute's day and note, the circle made on demand, the inspector's wiring                              | Toolbar, sheet inspector and status bar → `src/components/SeatingPlanGenerator/Export*.tsx`; the preview document → `src/services/export/previewDocument.ts`; the sheet's stored settings, seeded from the editor → `src/hooks/export/useExportSheetSettings.ts`; drawing the preview into its frame → `src/hooks/export/useSheetPreview.ts`; print, PDF, PNG and SVG → `src/hooks/export/useSheetOutputs.ts` | —                                                                                                                                           |
| `src/pages/PlanLibrary.tsx` (562)                                     | "Bibliothek": the path through the columns, which entry shows where, the open button, the keys                                                                             | The rows of an entry's menu → `src/components/library/libraryMenuItems.ts`; the inspector of the chosen entry → `src/components/library/LibraryInspector.tsx`; opening, adding, renaming and deleting with undo → `src/hooks/library/useLibraryActions.ts`, made anew with every render as they were                                                                                                          | —                                                                                                                                           |
| `src/hooks/canvas/useFeaturePaletteDrag.ts` (1,354)                   | Room elements on the canvas: palette drag and drop, dragging, rotating, group drag with tables, long press                                                                 | Placement math → `src/utils/canvas/featurePlacement.ts`                                                                                                                                                                                                                                                                                                                                                       | Splitting the interaction paths needs the shared drag model missing from [canvas-interactions.md](canvas-interactions.md#known-pain-points) |
| `src/components/circle/SimpleCircleView.tsx` (731)                    | The circle in the editor, the projection and "Wer kommt dran?": dragging, keys, locks, the swap a drag previews, the arcs                                                  | The ring's geometry — shrinking for photos, the places, the framed box, the arcs → `src/utils/math/circleGeometry.ts`; a place with its name, badges, photo and lock → `src/components/circle/CircleToken.tsx`, handed what the ring reads                                                                                                                                                                    | —                                                                                                                                           |
| `src/repositories/IndexedDBRepository.ts` (1,109)                     | The stored classes: each tab's lock and state, the move to version 4, creating, opening and deleting classes, every change in one transaction, the room templates' methods | The load and save methods per field went: nothing but their own tests called them. The snapshot of a class → `src/repositories/classSnapshot.ts`; the keys from before classes → `readLegacyKeysCollection` in `src/repositories/classStorage.ts`; the templates' reads and writes → `src/repositories/templateStore.ts`, still behind the repository's lock                                                  | —                                                                                                                                           |
| `src/utils/validation/backupValidation.ts` (222)                      | The backup's whole: versions, the encrypted envelope, the bundle's structure, shared templates and presets, parsing                                                        | The checks of each area → `src/utils/validation/backup/` (students, scene, classes, circle, mix settings, plan usage, class tools, primitives)                                                                                                                                                                                                                                                                | —                                                                                                                                           |
| `src/utils/data/csvUtils.ts` (344)                                    | The CSV import's whole: a file's rows become students, the class column read, the names of a class list                                                                    | Reading the records, in a worker or here → `src/utils/csv/csvRecords.ts`; a row's cells → `src/utils/csv/csvCells.ts`; the name columns → `src/utils/csv/csvNames.ts`; the importers read them from here as before                                                                                                                                                                                            | —                                                                                                                                           |
| `src/hooks/useSeatingPersistence.ts` (821)                            | Loading and applying a class, saved plans                                                                                                                                  | CSV export → `src/utils/csv/csvExport.ts`; the room templates' actions → `src/hooks/template/useTemplateActions.ts`; backup, restore and "delete all data" → `src/hooks/persistence/useAllDataActions.ts`, handed the queue and its restore gate                                                                                                                                                              | —                                                                                                                                           |
| `src/components/SeatingPlanGenerator/SeatingPlanEditorView.tsx` (939) | Plan layer: canvas, view settings, the feedback before a mix, shortcuts                                                                                                    | The fulfilment per criterion, the seats it marks, the ring a drop leaves → `src/hooks/plan/usePlanHighlights.ts`                                                                                                                                                                                                                                                                                              | —                                                                                                                                           |
| `src/components/SeatingPlanGenerator/LayoutEditorView.tsx` (1,131)    | Room layer: state and wiring of canvas, palette, context menus, shortcuts and room setup                                                                                   | Canvas column rendering → `src/components/SeatingPlanGenerator/views/LayoutEditorMainSection.tsx`                                                                                                                                                                                                                                                                                                             | —                                                                                                                                           |

`src/components/scene/TableSeat.tsx` (1,006) is of similar size and not
described yet. `src/utils/algorithm/seatingStatistics.ts` left the list: the
criterion model took its counting (decision 0031), 234 lines remain.

### Build and delivery

- `npm run build:static` builds with Vite, renders every route in both
  languages in Chromium, verifies the output and checks the bundle budgets
  ([SEO.md](SEO.md), [PERFORMANCE.md](PERFORMANCE.md)).
- The Docker image builds on `node:26-bookworm-slim` (Chromium for the
  prerender needs glibc) and serves the result with nginx on `alpine:3.25`,
  about 47 MB, nginx and its Brotli modules from Alpine's own repository.
  Security headers come from `nginx-security-headers.conf`.
- A push to `main` runs CI only. A `v*` tag publishes the multi-arch image to
  GHCR and creates the GitHub release.
- The service worker precaches the app, so it works offline after the first
  visit — on that visit too, once it has installed, since it takes over the open
  page without a reload. It uses the prompt update model: a new version waits
  until the teacher confirms the reload
  ([decision 0009](decisions/0009-prompt-update-model.md)).
- Where a page cannot have a service worker — served over plain HTTP, in a
  private window — the app loads every file of its version into the browser's
  cache once it is idle (`offline-files.json`, written by the build;
  `utils/performance/offlineWarmup.ts`), so it works offline as a whole there
  too.
- A chunk that cannot be fetched — offline before that is done, or gone after a
  deployment — never takes a page down. What a teacher
  opens on demand (a dialog, the settings menu's entries) loads through
  `loadOnDemand` and says in a message why it does not open
  (`utils/performance/chunkLoad.ts`); a page offline shows a notice with the way
  back (`RouteOfflineBoundary`) instead of reloading into the browser's offline
  page.

## Quality budgets

Without a server there are no service level objectives to promise. These
budgets take their place; measurements and details are in
[PERFORMANCE.md](PERFORMANCE.md#budgets).

| Quality                         | Budget                                                                  | Status                                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Load size                       | Initial payload ≤ 220 KB brotli                                         | 212.7 KB on 2026-11-25; enforced in CI and the Docker build                                                                                                        |
| Response to _Mischen_           | ≤ 500 ms for 36 students on the slowest supported device                | About 72 ms on an Apple M1 Pro under Vitest 5; measured by hand with `npm run bench`                                                                               |
| Page experience                 | Core Web Vitals "good"                                                  | Logged in the browser only; no field data; layout shift guarded by `e2e/layout-shift.spec.ts`                                                                      |
| Offline use                     | The generator works without a connection after the first load           | In place since v1.2.0; not tested automatically                                                                                                                    |
| No lost edits when a tab closes | Leaving asks while a change is pending; an explicit save writes at once | Implemented in `usePersistQueue` and `usePersistErrorHandling`; a reload ~30 ms after "Plan speichern" asks, one after 100 ms keeps the plan (probe of 2026-11-28) |
| No silent hang of the algorithm | A worker that stays silent for 120 s fails visibly                      | Enforced in `algorithmWorkerClient`                                                                                                                                |

## Monitoring without telemetry

Klassenplan collects nothing from teachers' browsers
([decision 0008](decisions/0008-no-telemetry.md)), so nobody is alerted when
something breaks there. These signals take the place of monitoring:

| Signal                                                                                                                                                                                                                                      | Catches                                              | Where it shows                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------- |
| CI on every push: lint, type checks, i18n parity, unused exports, licences, unit and property tests, Playwright smoke, core flow and onboarding, the export sheets as pictures, static build with prerender verification and bundle budgets | Regressions before a release                         | GitHub Actions (`ci.yml`)     |
| Release workflow on a version tag                                                                                                                                                                                                           | A failing image build or a missing changelog section | GitHub Actions (`docker.yml`) |
| Dependabot                                                                                                                                                                                                                                  | Outdated and vulnerable dependencies                 | Pull requests                 |
| Quarterly security audit (by hand)                                                                                                                                                                                                          | Header and CSP drift, `npm audit` findings           | [SECURITY.md](SECURITY.md)    |
| Search Console and IndexNow after a deploy (by hand)                                                                                                                                                                                        | Indexing and canonical problems                      | [SEO.md](SEO.md)              |
| Feedback e-mail, GitHub issues, security contact                                                                                                                                                                                            | Problems teachers actually run into                  | Inbox, issue tracker          |
| Browser console: logger and Web Vitals                                                                                                                                                                                                      | Errors and slow pages — on a developer's machine     | DevTools                      |

**Known gaps:** errors that only happen in a teacher's browser surface only when
someone reports them; offline use has no automated test; the algorithm runtime
is not re-measured automatically. CSP violation reports are not collected,
because a report endpoint is a server receiving data from visitors' browsers.

## Glossary

The UI speaks German, the code English. These are the terms that do not
translate one to one.

| UI (German)                               | Code                                                         | Meaning                                                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Klasse                                    | class, `activeClass`, `ClassCollectionState`                 | A group of up to 36 students with its own plans, room and weights                                                                      |
| Klassenliste (layer Klasse)               | `students`, `Student`                                        | The students of the active class                                                                                                       |
| Merkmal                                   | `restless`, `shy`, `concentrationIssues`, … on `Student`     | Contextual description of current behaviour, not a diagnosis                                                                           |
| Klassenraum (layer Raum)                  | `ClassroomScene`, "scene"                                    | The 900 × 600 room: tables and room elements                                                                                           |
| Raum                                      | `RoomRecord` in `ClassRecord.rooms`, `activeRoomId`          | A room of the class — its classroom, a lab — with the plans and mixes made in it ([decision 0024](decisions/0024-rooms-of-a-class.md)) |
| Einzelplatz, Doppelplatz, 4er-/6er-Gruppe | `TableTemplateType` (`single`, `double`, `group4`, `group6`) | Table types placed from the toolbar                                                                                                    |
| Klassenraum-Vorlage                       | `ClassroomTemplate`                                          | A saved room layout — not to be confused with the table types above                                                                    |
| Raumelement: Fenster, Tür, Tafel, Pult    | `ClassroomFeature` (`window`, `door`, `board`, `podium`)     | Fixed parts of the room that criteria can refer to                                                                                     |
| Sitzplan (layer Plan)                     | `SeatingArrangement`, `currentSeating`                       | Tables × seats → student or empty                                                                                                      |
| Mischen                                   | mix, shuffle, `mix:run`                                      | Build a new arrangement (and refine it when criteria are active)                                                                       |
| Kriterium, Wichtigkeit                    | `MixSettings`                                                | Weights 0–10 per criterion, set as four named levels; defaults in [PEDAGOGY.md](PEDAGOGY.md)                                           |
| Voreinstellung                            | `MixRecipe`, `mixRecipes.ts`, `MixPresetData`                | A named set of all nineteen weights for a kind of lesson: shipped, changed or the teacher's own (decision 0038)                        |
| Gesperrter Platz                          | `lockedPositions`, `isSeatLocked`                            | A seat the algorithm must not change                                                                                                   |
| Gespeicherter Plan                        | `SavedPlan` in `seatingHistory`                              | A plan saved under a name. Despite its name, `seatingHistory` holds saved plans, not a log                                             |
| Mischung                                  | `MixResult` in `mixHistory`                                  | One shuffle result, kept for the last 20                                                                                               |
| Nachbarschaften                           | plan usage record, `PlanUsage`                               | Which plans were really used, and who sat next to whom                                                                                 |
| Bibliothek                                | `/bibliothek`, `PlanLibrary`, `ColumnBrowser`                | Classes, rooms, plans, recent mixes and templates as folders in columns ([decision 0024](decisions/0024-rooms-of-a-class.md))          |
| Sitzkreis                                 | circle mode, `CircleLayout`, `seatingMode: 'circle'`         | Seating in a circle instead of tables                                                                                                  |
| Präsentation                              | `/present`                                                   | Full-screen view for projector and whiteboard                                                                                          |
| Namensspiel                               | `/namensspiel`                                               | Photo quiz and memory for learning students' names                                                                                     |
| Wer kommt dran?                           | `/wer-kommt-dran`, `useRandomStudentPicker`                  | Draws a student without replacement — everybody before anybody twice — and lights their seat in the plan                               |
| Wo sitzt wer?                             | `/wo-sitzt-wer`, `findSeatLocation`                          | Looks a seat up: table, depth, landmark, neighbour                                                                                     |
| Gruppen bilden                            | `/gruppen`, `buildGroups`                                    | Draws groups out of the class; not the seating algorithm ([decision 0019](decisions/0019-classroom-tools-as-routes.md))                |
| Dienste verteilen                         | `/dienste`, `drawDuties`, `dutyStore`                        | Hands out named duties in fair turns, remembered per class ([decision 0028](decisions/0028-duties-remembered-per-class.md))            |
| Kontrastmodus                             | `contrast` on `PresentationScene`                            | The projection in black on white for a bright room                                                                                     |
| Backup                                    | `ExportBundle`, encrypted envelope                           | The one way data leaves the browser                                                                                                    |

The English interface keeps one word per German term, so a teacher never
wonders whether two words mean two things. _Mischen_ is **mix** throughout —
the button, "mix result", "recent mixes", "mix criteria"; **shuffle** is kept
for the circle's _Zufällig mischen_, which ignores the criteria and really is
pure chance. The code keeps both words (`plan_shuffle`, `mixHistory`); only
the interface is held to this.

## Open questions

Each entry names the problem, the options and the next step. A question leaves
this list once answered; the decision record or the changelog keeps the answer.

1. **Why 36 students?** The limit is explained as algorithm cost in one place
   and as an import cap in another. The benchmark rules out runtime as the
   reason up to 36: _Mischen_ with criteria takes about 63 ms for a full class
   on an Apple M1 Pro, and annealing barely depends on class size
   ([PERFORMANCE.md](PERFORMANCE.md#algorithm-runtime)). Larger classes were not
   measured, and the 900 × 600 room is sized for 36. _Next step:_ record the
   actual reason next to the constant.

## Related documents

- [ALGORITHM.md](ALGORITHM.md) – construction, refinement, plan usage record
- [PEDAGOGY.md](PEDAGOGY.md) – assumptions behind criteria and default weights
- [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md) – public utils API and import rules
- [ERROR-HANDLING.md](ERROR-HANDLING.md) – Result pattern, toasts, logging levels
- [LOGGING.md](LOGGING.md) – logger configuration
- [SECURITY.md](SECURITY.md) – CSP, headers, data at rest
- [decisions/](decisions/README.md) – recorded design decisions and their reasons
- [data-model.md](data-model.md) – stored keys, record shapes, versions, retention
- [backup-format.md](backup-format.md) – backup file format and encryption
- [csv-import.md](csv-import.md) – class list import format
- [worker-protocol.md](worker-protocol.md) – messages to and from the web workers
- [canvas-interactions.md](canvas-interactions.md) – pointer and keyboard state machines
- [SEO.md](SEO.md) – prerendering, canonical URLs, languages
- [PERFORMANCE.md](PERFORMANCE.md) – Web Vitals, bundle budgets
- [UI.md](UI.md) – the interface: shell, layers, inspector, status bar and their rules
- [DESIGNSYSTEM.md](DESIGNSYSTEM.md) – design tokens
- [CHANGELOG.md](CHANGELOG.md) – release history
