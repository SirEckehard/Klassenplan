# Backup import format

> **Status:** current · **Last reviewed:** 2027-01-02

This document describes the structure of JSON backups and the limits that apply
when importing them into Klassenplan.

## The file

A backup is saved as `backup-<timestamp>.klassenplan`, for example
`backup-2026-10-15T08-30-00-000Z.klassenplan`. The content is JSON — the
encrypted envelope described under [Encryption](#encryption) — and only the
extension is the app's own, so an installed app can register itself for these
files without claiming every JSON file. Name, extension and media type are set
in `src/config/backupFile.ts`.

- **Import** accepts `.klassenplan` and, for backups made before the extension
  existed, `.json` (`klassenplan-backup-<timestamp>.json`). Both go the same
  way; the extension is not checked beyond the file dialog. On an iPhone or an
  iPad the dialog takes any file (`backupFileAccept`): iOS knows no file type
  for `.klassenplan` and greyed every backup out, and the restore tells a
  backup by its content anyway.
- **Opening a backup with the installed app** (Chrome and Edge on the desktop):
  the manifest lists the extension under `file_handlers` (`vite.config.ts`),
  and `src/hooks/pwa/useBackupFileLaunch.ts` hands the file from
  `window.launchQueue` to the same restore as the file dialog — password, then
  replace or merge. `launch_handler` keeps it in a window that is already open.
- The download is written as `application/octet-stream`, so Safari keeps the
  extension instead of appending one of its own; the save dialog pairs the
  extension with `application/x-klassenplan`.

## Room templates and presets as files

A room template or a mixing preset can be saved on its own, to hand to a
colleague ([decision 0046](decisions/0046-room-template-and-preset-files.md)):
`Raumvorlage Raum 204.klassenplan`, `Voreinstellung Stillarbeit.klassenplan`.
It holds nothing about a student and is **plain JSON, not encrypted**:

```json
{
  "format": "klassenplan-room-template",
  "version": 1,
  "app": "3.4.0",
  "savedAt": "2026-11-13T08:00:00.000Z",
  "template": {
    "name": "Raum 204",
    "scene": { "tables": [], "totalStudents": 0 }
  }
}
```

A preset's file says `"format": "klassenplan-mix-preset"` and carries
`"preset": { "name", "weights", "criteriaVersion" }` — every criterion's
weight, 0–10, and what the weights mean (decision 0031).

- **Import** takes the backup's way — the restore's file dialog, "Aus Datei
  öffnen" in "Bibliothek", the installed app's file handler — and
  `importBackupFile` reads `format` before it looks for the encrypted
  envelope; no password is asked. `readSharedFile`
  (`src/utils/data/shareFiles.ts`) checks the template or preset with the
  backup's own validators, refuses a file over 1 MB and a version above 1, and
  says a `klassenplan-…` format it does not know comes from a newer version.
- **What it adds** stands beside what is here under a name of its own
  ("Raum 204 (2)"); nothing is replaced, and a preset becomes the teacher's
  own.

## Structure overview

A backup (`ExportBundle`) contains the following required fields:

- `version` – current format version (currently `3`). Version 3 names every
  seated student by id: a seat is a student id or `null`, a place of a circle
  carries `studentId` instead of `student`
  ([decision 0035](decisions/0035-seats-stored-by-id.md)); the import puts the
  students back from the class they belong to, the global `circleLayouts` from
  every student the backup holds. Version 2 (whole students on the seats) and
  version 1 (without student photos) remain importable.
- `students` – list of all students, including status flags.
- `seatingHistory` – stored seating plans together with scenes and optional locks.
- `mixHistory` – history of automatically generated seating arrangements.
- `classroomScene` – the currently active classroom layout.
- `classroomScene.features` – optional room features (windows, doors, blackboard, teacher's desk) as `ClassroomFeature`.
- `mixSettings` – most recently used weights for the shuffle algorithm, with
  `criteriaVersion` since decision 0031; a backup without it is migrated on
  import (see [data-model.md](data-model.md#class-collection)). An optional
  `presetId` names the preset the weights came from (decision 0038).
- `lockedPositions` – fixed seat assignments for individual students.
- `classroomTemplates` – saved layout templates.

Optional fields (version ≥ 2):

- `studentPhotos` – map of student id → downscaled photo as `data:image/…`
  Data URL (each at most 96 KB, at most 2,000 entries).
- `classCollection`, `circleLayouts`, `currentCircleLayout` – multi-class and
  seating-circle state. A class may carry `rooms` and `activeRoomId`, and its
  plans and mixes a `roomId` ([decision 0024](decisions/0024-rooms-of-a-class.md));
  a class without them is given one room holding every plan as it is read.
- `planUsage` – map of class id → `PlanUsage[]`, the record of which seating
  plans were actually in use (pair keys and timestamps only, never a full
  arrangement). Absent when nothing has been recorded yet. A full import
  replaces the stored record; a merge only adds classes that have none yet.
  A record may carry `feedback`, how the plan went: a rating and the tables
  at which it did not work, as student ids
  ([decision 0054](decisions/0054-experience-of-a-plan-in-use.md)); versions
  before it restore the record without using it.
  See [ALGORITHM.md](ALGORITHM.md#plan-usage-record).
- `planUsageResetAt` – map of class id → ISO 8601 timestamp of the class's last
  neighbourhood reset. Absent when no class was reset; older backups without
  it restore as never reset. It travels with `planUsage` on a full import and
  with a class's records on a merge.
- `planUsageManualClassIds` – the ids of the classes that mark the plans in use
  by hand instead of having them detected
  ([decision 0025](decisions/0025-plan-usage-marked-by-hand.md)). Absent when
  every class detects them; older backups restore as detecting. A full import
  replaces the list; a merge adds the classes that have no records on this
  device yet.
- `duties` – map of class id → `ClassDuties`: the class's duties and the rounds
  they were handed out in ([decision 0028](decisions/0028-duties-remembered-per-class.md)).
  Absent when no class has duties. A full import replaces the stored duties; a
  merge only adds classes that have none yet.
- `mixPresets` – the mixing presets as stored (`MixPresetData`,
  [decision 0038](decisions/0038-own-mixing-presets.md)): the changed shipped
  presets and the teacher's own. Absent when there are none. A full import
  replaces them: after a backup without them only the shipped presets remain,
  as shipped.
- `cardFiles` – the name cards' own font and picture
  ([decision 0047](decisions/0047-name-cards.md)): `font` and `image`, each
  `{ name, type, dataUrl }` where there is one. Absent when there are none. A
  full import replaces them; a merge only fills a kind this device has none of.

Inside the nested objects, the same structures apply as in the application's
TypeScript types (`Student`, `SavedPlan`, `MixResult`,
`ClassroomScene`, `MixSettings`, `LockedPositions`, `ClassroomTemplate`,
`PlanUsage`).

## Replacing or merging

Once the password is accepted, the restore asks how the backup applies
(`BackupRestoreModeModal`):

- **Replace** puts the backup in place of everything stored: the classes, the
  templates, the photos and the plan usage. A backup without `classCollection`
  (version 1) becomes one class, "Importierte Klasse". Edits of the open class
  that were still waiting to be saved are written first; nothing the restore
  shows on the way is written into the restored classes, and the class open
  when the backup was made opens afterwards. A restore that breaks off reloads
  the open class as it is stored.
- **Merge** adds the backup's classes – its `classCollection`, or the one class
  made from a version 1 backup – to the stored ones and leaves those as they
  are, the open class included (`mergeClassCollections` in
  `src/utils/data/classCollection.ts`):
  - a class whose id is stored already is the same class from an earlier
    backup and is left out;
  - a class whose name is taken gets a free one, `7b (2)`;
  - a template is added where neither its id nor its name is taken;
  - photos come back only for students no stored class has;
  - plan usage is added for classes that have no records yet;
  - an own preset is added where neither its id nor its name is taken, a
    change to a shipped preset where this device has none.

  The message after a merge says how many classes came, else how many
  templates, else that the backup held nothing new.

## Size limits

To detect malicious or corrupted backups, the following upper limits apply on
import (see `BACKUP_LIMITS` in
[`src/utils/validation/backupLimits.ts`](../src/utils/validation/backupLimits.ts)).
The export holds itself to them: it writes the JSON without indentation and
checks the result with the import's own validator, and a backup the import
would refuse is not written — the teacher is told why (`BackupExportError`:
too large, with its size, or not restorable, which is a bug to report).

Nor is one written when the classes or the room templates cannot be read
(`unreadable`): the file would pass for a backup and hold the open class alone.
What lies in a store of its own — photos, plans in use, duties, presets, the
name cards' files, circles — is left out when it cannot be read, and the
teacher is told what is missing (`BackupContents.missing`); such a file does
not count as a backup for the reminder, and the automatic backup removes no
older file beside it. On the way in, templates that cannot be stored end the
import, and whatever else could not is named in the message after it.

- Maximum size of the decrypted JSON payload: **24 MB**, room for a subject
  teacher's school year of some 30 classes with photos.
- Maximum file size of the encrypted backup: derived from the payload limit
  (Base64 of the payload and the AES-GCM tag, plus the envelope), so a payload
  at its limit is never refused for the size of its file.
- At most **36** entries in `students` (`MAX_STUDENTS`).
- At most **1,000** entries in `seatingHistory` and **200** in `mixHistory`.
- At most **500** entries in `classroomTemplates`.
- At most **500** entries in `lockedPositions`.
- At most **150** tables per `classroomScene` with at most **12** seats each.
- At most **30** `rooms` per class (`MAX_ROOMS_PER_CLASS`), each with an id and
  a name of at most 120 characters; a parked room is checked like the working
  state it stands for.
- At most **2,000** entries in `studentPhotos`, each Data URL at most **96 KB**.
- At most **200** classes in `planUsage`, **200** records each, with at most
  **1,000** pair keys per record, its `feedback` rated `good` or `poor` with at
  most **36** tables of at most **36** ids; at most **200** classes in
  `planUsageResetAt`,
  each a parseable timestamp; at most **200** class ids in
  `planUsageManualClassIds`.
- At most **60** presets of the teacher's own in `mixPresets`, twice the 30
  the app keeps (`MAX_MIX_PRESETS`): a merge before 2026-11-06 could pass 30,
  and such a device must still be able to save a backup. Each is named in at
  most 120 characters, every weight from 0 to 10. A merge adds presets only
  up to 30 and counts the ones left out.
- In `cardFiles`, a font of type `font/woff2`, `font/woff`, `font/ttf` or
  `font/otf` and a picture of type `image/png`, `image/jpeg` or `image/webp`,
  each name at most 255 characters and each data URL at most **6 MB**: twice
  what the app writes (a font of 2 MB, a picture of 1.5 MB), so that a file
  kept before a limit was tightened never stops a backup.

## Encryption

Backups are encrypted symmetrically with the browser's Web Crypto API. The
primitives are implemented in
[`src/utils/data/backupCrypto.ts`](../src/utils/data/backupCrypto.ts)
(`deriveKey`, `encryptJson`, `decryptJson`):

| Parameter             | Value                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Key derivation (KDF)  | PBKDF2                                                                                    |
| KDF hash              | SHA-256                                                                                   |
| KDF iterations        | 600,000 (stored in the envelope; legacy files without a `kdf` field decrypt with 250,000) |
| Salt                  | 16 bytes, random per export (`crypto.getRandomValues`)                                    |
| Encryption            | AES-GCM, 256 bit                                                                          |
| IV (nonce)            | 12 bytes, random per export (`crypto.getRandomValues`)                                    |
| Additional data (AAD) | `klassenplan-backup-v1` (UTF-8, integrity binding)                                        |

The resulting JSON document has the following structure:

```json
{
  "encrypted": true,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000 },
  "iv": "<12-byte nonce as Base64>",
  "salt": "<16-byte salt as Base64>",
  "data": "<AES-GCM ciphertext as Base64>"
}
```

Each export uses a fresh salt and IV. The password is chosen by the user on
export (minimum 8 characters, confirmed with a second prompt) and is never
stored; without the correct password, decryption is impossible. On import, a
declared `kdf.iterations` value outside 100,000–10,000,000 is rejected so a
tampered envelope can neither weaken the derivation nor stall the browser.

**The automatic backup** ([decision 0050](decisions/0050-automatic-backup.md))
writes the same envelope into a folder the teacher chose
(`klassenplan-auto-YYYY-MM-DD.klassenplan`, the newest seven kept, and all
of them while a new one lacks something). Its key was
derived once from a password of its own (`deriveStoredBackupKey`), so all its
files share one salt until it is set up anew; each still has a fresh IV. The
key that stays in the browser may only encrypt and cannot be exported — the
files open with the password alone, through the same import.

## Type definitions & validation

- The full type definitions live in [`src/types/index.ts`](../src/types/index.ts) (`ExportBundleV1`, `Student`, `ClassroomScene`, …).
- Runtime validation happens in [`src/utils/validation/backupValidation.ts`](../src/utils/validation/backupValidation.ts). The export `parseExportBundle(json: string)` checks size limits, structure, and field types and then returns an `ExportBundle`. The checks of each area — students, scene, classes, circle, mix settings, plan usage, class tools — live in [`src/utils/validation/backup/`](../src/utils/validation/backup/).
- `src/services/backup/dataBackup.ts` uses the parser both for exports (writing) and for imports (reading and merging backups). Tests in `src/utils/__tests__/backupValidation.test.ts` cover all edge cases.
