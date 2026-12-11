// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
//
// The screens of the copy review (scripts/capture-copy-review.mjs), in the
// order the review lists them: what a teacher meets on a first visit, the
// three layers, the export, "Bibliothek", the projection, the class tools,
// the pages beside the app, the notices that come by themselves and the
// phone.
//
// A scene finds what it clicks by translation key (`s.click('generator:…')`,
// `s.key(…)`), never by its words: the review exists to change them. Scenes
// with the same `context` share a browser profile and run one after the
// other in it — the sample class is loaded once, in the first one's
// `prepare`, and a plan the plan layer saves is there for "Bibliothek".
// `firstVisit` keeps the cookie notice and the tours; every other profile
// starts with both answered. A `s.step` may fail on its own: the scene logs
// it and goes on with the next.

const CLASS = 'class';
const PHONE = { width: 390, height: 844 };
/** The backup the export sheets are drawn from, and its password. */
const FIXTURE = new URL(
  '../../e2e/fixtures/sheets.klassenplan',
  import.meta.url,
).pathname;
const FIXTURE_PASSWORD = 'klassenplan-e2e';

/** Types into the password fields of the dialog on screen, in order. */
async function fillPasswords(s, ...values) {
  const fields = s.page.locator('[role=dialog] input[type=password]');
  for (const [index, value] of values.entries()) {
    await fields.nth(index).fill(value);
  }
  await s.settle(200);
}

/**
 * Steps through the tour on screen, one screen per mark. A tour can start a
 * while after its layer — the plan's waits for the first shuffle — so the
 * first mark is waited for.
 */
async function tourSteps(s, id, title) {
  const dialog = s.page.locator('[role=dialog]');
  await dialog
    .locator('key=generator:tour.next')
    .or(dialog.locator('key=generator:tour.finish'))
    .first()
    .waitFor({ timeout: 15000 })
    .catch(() => {});
  for (let step = 1; step <= 14; step += 1) {
    const next = dialog
      .locator('key=generator:tour.next')
      .or(dialog.locator('key=generator:tour.finish'))
      .first();
    if (!(await next.isVisible().catch(() => false))) return;
    await s.shot(`${id}-${step}`, `${title}, Schritt ${step}`, { settle: 700 });
    // The mark glides to its next element; a click that finds it moving
    // goes through without waiting for it to stand still.
    await next
      .click({ timeout: 5000 })
      .catch(() => next.click({ force: true, timeout: 5000 }));
    await s.settle(600);
  }
}

/**
 * Loads the sample class and lets the plan layer shuffle its first plan, so
 * the projection and the export have one to show.
 */
async function loadSampleClass(s) {
  await s.goto('/generator', { wait: 1200 });
  await s.click('generator:demoClass.button', { wait: 2500 });
  await s.page.locator('[data-tour="student-row"]').first().waitFor();
  await s.click('generator:shell.layers.plan', {
    within: 'header',
    wait: 5000,
  });
  await s.click('generator:shell.layers.class', {
    within: 'header',
    wait: 1000,
  });
}

async function layer(s, name, wait = 1500) {
  await s.click(`generator:shell.layers.${name}`, { within: 'header', wait });
}

async function toolbar(s, key, wait = 700) {
  await s.click(key, { within: '[data-shell-toolbar]', wait });
}

/**
 * Opens the help beside the stage with its shortcuts unfolded, captures it
 * whole and closes it.
 */
async function helpPanel(s, id, title) {
  await s.click('common:help.title', { within: 'header', wait: 700 });
  const shortcuts = s.page
    .locator('[data-shell-inspector]')
    .locator('key=common:help.shortcuts')
    .filter({ visible: true })
    .first();
  if (await shortcuts.isVisible().catch(() => false)) {
    await shortcuts.click();
    await s.settle(500);
  }
  await s.shot(id, title, { scroll: '[data-shell-inspector]' });
  await s.click('common:help.close', { wait: 400 });
}

/** In "Bibliothek", the first entry of the last column. */
async function firstEntry(s) {
  await s.page
    .locator('main [role=listbox]')
    .last()
    .locator('[role=option]')
    .first()
    .click();
  await s.settle(700);
}

/** Opens what `key` names, captures it and closes it again with Escape. */
async function popup(s, id, title, key, options = {}) {
  await s.step(id, async () => {
    await s.click(key, { within: options.within ?? null, wait: 700 });
    await s.shot(id, title, { scroll: options.scroll ?? null });
    await s.close();
  });
}

export const SCENES = [
  {
    id: 'erster-besuch',
    title: 'Erster Besuch mit Einführungstour',
    firstVisit: true,
    async run(s) {
      await s.goto('/generator', { wait: 1500 });
      await s.shot('erster-besuch', 'Die App beim ersten Besuch');
      await s.click('generator:cookieConsent.accept', { wait: 800 });
      await tourSteps(s, 'tour-willkommen', 'Einführung: Willkommen');
      await s.shot('keine-klasse', 'Noch keine Klasse');
      await s.click('generator:demoClass.button', { wait: 3000 });
      await s.step('tour-klasse', () =>
        tourSteps(s, 'tour-klasse', 'Einführung in die Klasse'),
      );
      await s.step('tour-raum', async () => {
        await layer(s, 'room');
        await tourSteps(s, 'tour-raum', 'Einführung in den Raum');
      });
      await s.step('tour-plan', async () => {
        await layer(s, 'plan', 5000);
        await tourSteps(s, 'tour-plan', 'Einführung in den Sitzplan');
      });
      await s.step('tour-bibliothek', async () => {
        await s.goto('/bibliothek', { wait: 1500 });
        await tourSteps(s, 'tour-bibliothek', 'Einführung in die Bibliothek');
      });
    },
  },
  {
    id: 'klasse',
    title: 'Ebene Klasse',
    context: CLASS,
    prepare: loadSampleClass,
    async run(s) {
      await s.goto('/generator', { wait: 1200 });
      await layer(s, 'class');
      await s.shot('klasse', 'Klassenliste');
      await s.step('schueler', async () => {
        await s.page
          .locator('[data-tour="student-row"]')
          .nth(1)
          .getByRole('button')
          .first()
          .click();
        await s.settle(600);
        await s.shot('klasse-schueler', 'Ein Schüler ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
        await s.close();
      });
      await s.step('mehrere', async () => {
        const boxes = s.page.locator(
          '[data-tour="student-row"] input[type=checkbox]',
        );
        await boxes.nth(0).check();
        await boxes.nth(2).check();
        await s.settle(600);
        await s.shot('klasse-mehrere', 'Mehrere Schüler ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
        await boxes.nth(0).uncheck();
        await boxes.nth(2).uncheck();
      });
      await s.step('markieren', async () => {
        await s.click('students:brush.start', { wait: 600 });
        await s.shot('klasse-markieren', 'Markieren');
        await s.click('students:brush.done');
      });
      await popup(
        s,
        'klasse-filter',
        'Anzeigen und sortieren',
        'students:listToolbar.filters.all',
      );
      await s.step('beziehungen', async () => {
        await toolbar(s, 'students:relations.title', 1200);
        await s.shot('klasse-beziehungen', 'Beziehungen');
        await toolbar(s, 'students:views.list', 800);
      });
      await popup(
        s,
        'klasse-hinzufuegen',
        'Schüler hinzufügen',
        'students:studentList.addStudent',
        { within: '[data-shell-toolbar]' },
      );
      await popup(
        s,
        'klasse-platzhalter',
        'Platzhalter erstellen',
        'students:studentList.createPlaceholders',
        { within: '[data-shell-toolbar]' },
      );
      await popup(
        s,
        'klasse-merkmale-ansicht',
        'Merkmale ein- und ausblenden',
        'generator:editor.badges.title',
        { within: '[data-shell-toolbar]' },
      );
      await popup(
        s,
        'klasse-import',
        'Klassenliste importieren',
        'students:csv.import',
        { within: '[data-shell-toolbar]', scroll: '[role=dialog]' },
      );
      // A class list with first and last names apart, so the import asks
      // which columns make the name.
      await s.step('csv', async () => {
        await toolbar(s, 'students:csv.import');
        await s.page.locator('input[type=file][accept=".csv"]').setInputFiles({
          name: 'klasse-7b.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            'Vorname;Nachname;Geschlecht\nAnna;Becker;w\nBen;Yilmaz;m\nCem;Wagner;m\n',
          ),
        });
        await s.settle(1200);
        await s.shot('klasse-csv', 'Spalten einer CSV-Datei wählen', {
          scroll: '[role=dialog]',
        });
        await s.close();
      });
      await popup(
        s,
        'klasse-werkzeuge',
        'Menü „Klassenwerkzeuge“',
        'generator:toolRail.classTools',
        { within: '[data-shell-toolbar]' },
      );
      await popup(
        s,
        'klasse-backup',
        'Menü „Backup“',
        'generator:storage.backup',
        {
          within: '[data-shell-toolbar]',
        },
      );
      await s.step('backup-export', async () => {
        await toolbar(s, 'generator:storage.backup');
        await s.click('generator:storage.exportBackup', { wait: 800 });
        await s.shot('klasse-backup-export', 'Backup exportieren');
        await s.close();
      });
      await popup(
        s,
        'klasse-klassenmenue',
        'Klasse wechseln',
        'students:classManagement.switchClass',
        { within: 'header' },
      );
      await s.step('neue-klasse', async () => {
        await s.click('students:classManagement.switchClass', {
          within: 'header',
        });
        await s.click('students:classManagement.newClass', { wait: 600 });
        await s.shot('klasse-neue-klasse', 'Neue Klasse anlegen');
        await s.close();
      });
      await s.step('klasse-loeschen', async () => {
        await s.goto('/generator', { wait: 1000 });
        await layer(s, 'class');
        await s.click('generator:library.class.delete', {
          within: '[data-shell-inspector]',
          wait: 600,
        });
        await s.shot('klasse-loeschen', 'Klasse löschen (Rückfrage)');
        await s.close();
      });
      await popup(
        s,
        'einstellungen',
        'Einstellungen',
        'common:footer.settings',
        { within: 'header' },
      );
      await s.step('installieren', async () => {
        await s.click('common:footer.settings', { within: 'header' });
        await s.click('common:pwa.install', { wait: 800 });
        await s.shot('installieren', 'Als App installieren');
        await s.close();
      });
      await s.step('alle-daten-loeschen', async () => {
        await s.click('common:footer.settings', { within: 'header' });
        await s.click('common:footer.clearAllData', { wait: 800 });
        await s.shot('alle-daten-loeschen', 'Alle Daten löschen (Rückfrage)');
        await s.close();
      });
    },
  },
  {
    id: 'raum',
    title: 'Ebene Raum',
    context: CLASS,
    async run(s) {
      await s.goto('/generator', { wait: 1200 });
      await layer(s, 'room');
      await s.shot('raum', 'Raum einrichten');
      await popup(
        s,
        'raum-einrichten',
        'Sitzordnung wählen',
        'generator:sceneInspector.setupChoose',
        { scroll: '[role=dialog]' },
      );
      await s.step('tisch', async () => {
        await s.page.locator('g[data-table-index="0"]').first().click();
        await s.settle(600);
        await s.shot('raum-tisch', 'Ein Tisch ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
        await s.page
          .locator('g[data-table-index="1"]')
          .first()
          .click({ modifiers: ['Shift'] });
        await s.settle(600);
        await s.shot('raum-tische', 'Mehrere Tische ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
        await s.close();
      });
      await s.step('kontextmenue', async () => {
        await s.page
          .locator('g[data-table-index="2"]')
          .first()
          .click({ button: 'right' });
        await s.settle(600);
        await s.shot('raum-kontextmenue', 'Rechtsklick auf einen Tisch', {
          keepPointer: true,
        });
        await s.close();
      });
      await s.step('element', async () => {
        // On the canvas: the toolbar's "Fenster" would add one.
        await s.click('generator:layout.window', {
          within: '[data-tour="layout-canvas"]',
          wait: 0,
        });
        await s.settle(600);
        await s.shot('raum-element', 'Ein Fenster ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
        await s.close();
      });
      await popup(
        s,
        'raum-arbeitsflaeche',
        'Arbeitsfläche ein- und ausblenden',
        'generator:editor.workspace',
        { within: '[data-shell-toolbar]' },
      );
      await popup(
        s,
        'raum-raumelemente',
        'Raumelemente ein- und ausblenden',
        'generator:layout.roomElements',
        { within: '[data-shell-toolbar]' },
      );
      await s.step('neuer-raum', async () => {
        // A click beside the tables leaves nothing selected: the inspector
        // shows the room again.
        const canvas = await s.page
          .locator('[data-tour="layout-canvas"]')
          .first()
          .boundingBox();
        await s.page.mouse.click(canvas.x + 12, canvas.y + 12);
        await s.settle(500);
        await s.click('generator:sceneInspector.newRoom', { wait: 600 });
        await s.shot('raum-neuer-raum', 'Neuer Raum');
        await s.close();
      });
    },
  },
  {
    id: 'plan',
    title: 'Ebene Sitzplan',
    context: CLASS,
    async run(s) {
      await s.goto('/generator', { wait: 1200 });
      await layer(s, 'plan', 5000);
      await s.shot('plan', 'Sitzplan und Kriterien', {
        scroll: '[data-shell-inspector]',
      });
      await popup(
        s,
        'plan-voreinstellungen',
        'Voreinstellungen',
        'generator:mix.recipes.title',
        { within: '[data-shell-inspector]', scroll: '[role=dialog]' },
      );
      await s.step('erfuellung', async () => {
        await s.page.locator('[data-tour="plan-fulfillment"]').first().click();
        await s.settle(700);
        await s.shot('plan-erfuellung', 'Erfüllung der Kriterien', {
          scroll: '[data-shell-inspector]',
        });
        await s.page.locator('[data-tour="plan-fulfillment"]').first().click();
        await s.settle(400);
      });
      await s.step('sitz', async () => {
        const seat = s.page
          .locator('g[data-table-index="3"] [data-seat-student]')
          .first();
        const box = await seat.boundingBox();
        await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await s.settle(700);
        await s.shot('plan-sitz', 'Maus über einem Sitz', {
          keepPointer: true,
        });
        await s.page.mouse.click(
          box.x + box.width / 2,
          box.y + box.height / 2,
          { button: 'right' },
        );
        await s.settle(600);
        await s.shot('plan-kontextmenue', 'Rechtsklick auf einen Sitz', {
          keepPointer: true,
        });
        await s.close();
      });
      await s.step('speichern', async () => {
        await s.click('generator:planSave.save', {
          within: '[data-shell-inspector]',
          wait: 1000,
        });
        await s.shot('plan-gespeichert', 'Plan gespeichert');
      });
      await popup(s, 'plan-oeffnen', 'Plan öffnen', 'generator:planSave.open', {
        within: '[data-shell-inspector]',
      });
      await popup(
        s,
        'plan-merkmale-ansicht',
        'Merkmale im Plan ein- und ausblenden',
        'generator:editor.badges.title',
        { within: '[data-shell-toolbar]' },
      );
      await s.step('kreis', async () => {
        await toolbar(s, 'generator:shell.layers.circle', 3000);
        await s.shot('kreis', 'Sitzkreis', {
          scroll: '[data-shell-inspector]',
        });
        await toolbar(s, 'generator:shell.layers.plan', 1500);
      });
    },
  },
  {
    id: 'export',
    title: 'Export',
    context: CLASS,
    async run(s) {
      await s.goto('/export', { wait: 3000 });
      await s.shot('export-sitzplan', 'Sitzplan drucken', {
        scroll: '[data-shell-inspector]',
      });
      const views = [
        [
          'generator:shell.layers.circle',
          'export-sitzkreis',
          'Sitzkreis drucken',
        ],
        ['generator:export.noteList.view', 'export-liste', 'Liste drucken'],
        [
          'generator:export.substitute.view',
          'export-vertretung',
          'Vertretungsblatt drucken',
        ],
        [
          'generator:export.cards.view',
          'export-namensschilder',
          'Namensschilder drucken',
        ],
      ];
      for (const [key, id, title] of views) {
        await s.step(id, async () => {
          await toolbar(s, key, 3000);
          await s.shot(id, title, { scroll: '[data-shell-inspector]' });
        });
      }
    },
  },
  {
    id: 'bibliothek',
    title: 'Bibliothek',
    context: CLASS,
    async run(s) {
      // "Bibliothek" opens on the plan the plan layer saved.
      await s.goto('/bibliothek', { wait: 1500 });
      await s.shot('bibliothek-plan', 'Ein Plan ausgewählt', {
        scroll: '[data-shell-inspector]',
      });
      await s.step('raum', async () => {
        await s.click('generator:library.room.tables', {
          within: 'main',
          wait: 700,
        });
        await s.shot('bibliothek-raum', 'Ein Raum ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
      });
      const columns = [
        [
          'generator:storage.mixHistory',
          'bibliothek-mischungen',
          'Letzte Mischungen',
        ],
        [
          'generator:storage.neighbors.tab',
          'bibliothek-nachbarschaften',
          'Nachbarschaften',
        ],
        ['generator:library.templates', 'bibliothek-vorlagen', 'Raumvorlagen'],
        [
          'generator:library.presets',
          'bibliothek-voreinstellungen',
          'Voreinstellungen',
        ],
      ];
      for (const [key, id, title] of columns) {
        await s.step(id, async () => {
          await s.page.locator('main').locator(`key=${key}`).first().click();
          await s.settle(700);
          await s.shot(id, title, { scroll: '[data-shell-inspector]' });
        });
      }
      await s.step('mischung', async () => {
        await s.click('generator:storage.mixHistory', { within: 'main' });
        await firstEntry(s);
        await s.shot('bibliothek-mischung', 'Eine Mischung ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
      });
      await s.step('nachbarn', async () => {
        await s.click('generator:storage.neighbors.tab', { within: 'main' });
        await firstEntry(s);
        await s.shot('bibliothek-nachbarn', 'Neben wem ein Schüler saß', {
          scroll: '[data-shell-inspector]',
        });
        await firstEntry(s);
        await s.shot('bibliothek-paar', 'Eine Nachbarschaft ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
      });
      await s.step('neue-vorlage', async () => {
        await toolbar(s, 'generator:library.template.newName', 1000);
        await s.shot('bibliothek-neue-vorlage', 'Neue Raumvorlage', {
          scroll: '[data-shell-inspector]',
        });
      });
      await s.step('neue-voreinstellung', async () => {
        await toolbar(s, 'generator:library.preset.newName', 1000);
        await s.shot('bibliothek-neue-voreinstellung', 'Neue Voreinstellung', {
          scroll: '[data-shell-inspector]',
        });
      });
      await s.step('voreinstellung', async () => {
        await s.page
          .locator('main')
          .locator('key=generator:mix.recipes.standard.label')
          .first()
          .click();
        await s.settle(700);
        await s.shot(
          'bibliothek-voreinstellung',
          'Eine Voreinstellung ausgewählt',
          { scroll: '[data-shell-inspector]' },
        );
      });
      await s.step('klasse', async () => {
        await s.click('generator:demoClass.label', {
          within: 'main',
          wait: 700,
        });
        await s.shot('bibliothek-klasse', 'Die Klasse ausgewählt', {
          scroll: '[data-shell-inspector]',
        });
      });
    },
  },
  {
    id: 'hilfe',
    title: 'Hilfe und Tastenkürzel',
    context: CLASS,
    async run(s) {
      const places = [
        ['klasse', 'Klasse', async () => layer(s, 'class')],
        ['raum', 'Raum', async () => layer(s, 'room')],
        ['plan', 'Sitzplan', async () => layer(s, 'plan', 3000)],
        [
          'kreis',
          'Sitzkreis',
          async () => {
            await layer(s, 'plan', 3000);
            await toolbar(s, 'generator:shell.layers.circle', 2500);
          },
        ],
      ];
      for (const [id, title, open] of places) {
        await s.step(id, async () => {
          await s.goto('/generator', { wait: 1000 });
          await open();
          await helpPanel(s, `hilfe-${id}`, `Hilfe zu: ${title}`);
        });
      }
      await s.step('kreis-zurueck', () =>
        toolbar(s, 'generator:shell.layers.plan', 1500),
      );
      for (const [route, id, title] of [
        ['/export', 'export', 'Export'],
        ['/bibliothek', 'bibliothek', 'Bibliothek'],
      ]) {
        await s.step(id, async () => {
          await s.goto(route, { wait: 2000 });
          await helpPanel(s, `hilfe-${id}`, `Hilfe zu: ${title}`);
        });
      }
    },
  },
  {
    id: 'praesentation',
    title: 'Präsentation',
    context: CLASS,
    async run(s) {
      await s.goto('/present', { wait: 1500 });
      await s.shot('praesentation', 'Schüleransicht');
      const states = [
        [
          'generator:present.teacherView',
          'praesentation-lehrkraft',
          'Lehreransicht',
        ],
        [
          'generator:present.circleShort',
          'praesentation-kreis',
          'Sitzkreis an der Tafel',
        ],
        [
          'generator:present.pick',
          'praesentation-aufrufen',
          'Wer kommt dran? an der Tafel',
        ],
        [
          'generator:present.groups',
          'praesentation-gruppen',
          'Präsentation: Gruppen',
        ],
        [
          'generator:present.duties',
          'praesentation-dienste',
          'Präsentation: Dienste',
        ],
      ];
      // Each from a fresh projection; a button that leads to a class tool's
      // page leaves it, and that page has a scene of its own.
      for (const [key, id, title] of states) {
        await s.step(id, async () => {
          await s.goto('/present', { wait: 1000 });
          await s.click(key, { wait: 900 });
          if (!new URL(s.page.url()).pathname.endsWith('/present')) return;
          await s.shot(id, title);
        });
      }
      await s.step('kuerzel', async () => {
        await s.goto('/present', { wait: 1200 });
        await s.press('?', 700);
        await s.shot('praesentation-hilfe', 'Tastenkürzel');
        await s.close();
      });
    },
  },
  {
    id: 'werkzeuge',
    title: 'Klassenwerkzeuge',
    context: CLASS,
    async run(s) {
      await s.goto('/namensspiel', { wait: 1200 });
      await s.shot('namensspiel', 'Namensspiel');
      await s.step('quiz', async () => {
        await s.click('pages:nameGame.menu.quizTitle', { wait: 1200 });
        await s.shot('namensspiel-quiz', 'Namensspiel: Foto-Quiz');
      });
      await s.step('memory', async () => {
        await s.goto('/namensspiel', { wait: 1000 });
        await s.click('pages:nameGame.menu.memoryTitle', { wait: 1200 });
        await s.shot('namensspiel-memory', 'Namensspiel: Memory');
      });
      await s.goto('/wer-kommt-dran', { wait: 1000 });
      await s.shot('wer-kommt-dran', 'Wer kommt dran?');
      await s.step('aufrufen', async () => {
        await s.click('generator:tools.whoIsNext.start', { wait: 1000 });
        await s.shot(
          'wer-kommt-dran-aufgerufen',
          'Wer kommt dran? – aufgerufen',
        );
      });
      await s.goto('/wo-sitzt-wer', { wait: 1000 });
      await s.shot('wo-sitzt-wer', 'Wo sitzt wer?');
      await s.step('suchen', async () => {
        await s.page.getByRole('searchbox').first().fill('Em');
        await s.settle(800);
        await s.shot('wo-sitzt-wer-treffer', 'Wo sitzt wer? – Treffer');
      });
      await s.goto('/gruppen', { wait: 1000 });
      await s.shot('gruppen', 'Gruppen bilden');
      await s.step('gruppen', async () => {
        await s.click('generator:tools.groups.draw', { wait: 1000 });
        await s.shot('gruppen-gebildet', 'Gruppen gebildet', {
          scroll: 'page',
        });
      });
      await s.goto('/dienste', { wait: 1000 });
      await s.shot('dienste', 'Dienste verteilen', { scroll: 'page' });
      await s.step('dienste', async () => {
        await s.click('generator:tools.duties.suggestion.board', { wait: 500 });
        await s.click('generator:tools.duties.draw', { wait: 1000 });
        await s.shot('dienste-verteilt', 'Dienste verteilt', {
          scroll: 'page',
        });
      });
    },
  },
  {
    id: 'seiten',
    title: 'Seiten neben der App',
    context: CLASS,
    async run(s) {
      await s.goto('/', { wait: 1500 });
      await s.shot('startseite', 'Startseite', { scroll: 'page' });
      await s.goto('/faq', { wait: 1200 });
      await s.page.evaluate(() => {
        for (const details of document.querySelectorAll('main details')) {
          details.open = true;
        }
      });
      await s.shot('faq', 'Häufige Fragen', { scroll: 'page', maxParts: 40 });
      const pages = [
        ['/feedback', 'feedback', 'Feedback', 3],
        ['/support', 'unterstuetzen', 'Unterstützen', 4],
        ['/changelog', 'changelog', 'Versionshinweise', 2],
        ['/impressum', 'impressum', 'Impressum', 1],
        ['/datenschutz', 'datenschutz', 'Datenschutz', 1],
        ['/gibt-es-nicht', 'fehlerseite', 'Seite nicht gefunden', 2],
      ];
      for (const [route, id, title, maxParts] of pages) {
        await s.step(id, async () => {
          await s.goto(route, { wait: 1200 });
          await s.shot(id, title, { scroll: 'page', maxParts });
        });
      }
    },
  },
  {
    id: 'hinweise',
    title: 'Hinweise, die von selbst kommen',
    context: CLASS,
    async run(s) {
      await s.step('update', async () => {
        await s.storage({ 'spg.lastSeenVersion': '"3.4.1"' });
        await s.goto('/generator', { wait: 2000 });
        await layer(s, 'class');
        await s.shot('update-hinweis', 'Hinweis nach einem Update');
        await s.click('changelog:updateNotice.dismiss', { wait: 600 });
      });
      await s.step('redesign', async () => {
        await s.storage({ 'spg.lastSeenVersion': '"2.2.0"' });
        await s.goto('/generator', { wait: 2000 });
        await s.shot(
          'redesign',
          'Willkommen nach dem Wechsel von einer alten Version',
          { scroll: '[role=dialog]' },
        );
        await s.close();
      });
      await s.step('backup-erinnerung', async () => {
        const since = new Date(Date.now() - 40 * 86400000).toISOString();
        await s.storage({
          'spg.lastSeenVersion': JSON.stringify(s.appVersion),
          'spg.backupDataSince': since,
          'spg.lastBackupAt': null,
        });
        await s.goto('/generator', { wait: 2000 });
        await layer(s, 'plan', 2500);
        await s.shot('backup-erinnerung', 'Erinnerung ans Backup');
      });
      // Last, because it changes the class: a student deleted and the card
      // that brings them back.
      await s.step('rueckgaengig', async () => {
        await s.goto('/generator', { wait: 1200 });
        await layer(s, 'class');
        await s.page
          .locator('[data-tour="student-row"]')
          .nth(3)
          .getByRole('button')
          .first()
          .click();
        await s.settle(500);
        await s.click('students:studentList.delete', {
          within: '[data-shell-inspector]',
          wait: 900,
        });
        await s.shot('rueckgaengig', 'Meldung nach dem Löschen');
        await s.click('common:buttons.undo', { wait: 600 });
      });
    },
  },
  {
    // What is read when something does not work: a backup with the wrong
    // password, the questions of a restore, a password refused, offline
    // (review of 2026-12-11, I24). A profile of its own: the restore
    // replaces what is stored.
    id: 'fehler',
    title: 'Wenn etwas nicht klappt',
    async run(s) {
      await loadSampleClass(s);
      await s.step('backup-entschluesseln', async () => {
        await s.page
          .locator('input[type="file"][accept*=".klassenplan"]')
          .setInputFiles(FIXTURE);
        await s.settle(800);
        await s.shot('backup-entschluesseln', 'Backup öffnen: Passwort');
        await fillPasswords(s, 'falsches-passwort');
        await s.click('common:backupPassword.submitUnlock', {
          within: '[role=dialog]',
          wait: 2500,
        });
        await s.shot('backup-falsches-passwort', 'Backup: falsches Passwort');
        await fillPasswords(s, FIXTURE_PASSWORD);
        await s.click('common:backupPassword.submitUnlock', {
          within: '[role=dialog]',
          wait: 2500,
        });
        await s.shot('backup-wiederherstellen', 'Backup wiederherstellen');
        await s.close();
      });
      await s.step('backup-passwort', async () => {
        await s.goto('/generator', { wait: 1200 });
        await layer(s, 'class');
        await toolbar(s, 'generator:storage.backup');
        await s.click('generator:storage.exportBackup', { wait: 800 });
        await s.click('common:backupPassword.submitCreate', {
          within: '[role=dialog]',
          wait: 400,
        });
        await s.shot('backup-passwort-leer', 'Backup: kein Passwort');
        await fillPasswords(s, 'kurz', 'kurz');
        await s.click('common:backupPassword.submitCreate', {
          within: '[role=dialog]',
          wait: 400,
        });
        await s.shot('backup-passwort-kurz', 'Backup: Passwort zu kurz');
        await fillPasswords(s, 'lang-genug-1', 'lang-genug-2');
        await s.click('common:backupPassword.submitCreate', {
          within: '[role=dialog]',
          wait: 400,
        });
        await s.shot(
          'backup-passwort-ungleich',
          'Backup: Passwörter verschieden',
        );
        await s.close();
      });
      await s.step('offline', async () => {
        await s.goto('/generator', { wait: 1200 });
        await s.page.context().setOffline(true);
        await s.settle(800);
        await s.shot('offline', 'Offline in der Arbeitsfläche');
        // A page not loaded yet cannot open offline: its code is missing.
        await s.page.evaluate(() => {
          window.history.pushState({}, '', '/changelog');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await s.settle(2500);
        await s.shot('offline-seite', 'Seite offline noch nicht geladen');
        await s.page.context().setOffline(false);
      });
    },
  },
  {
    id: 'handy',
    title: 'Auf dem Handy',
    viewport: PHONE,
    mobile: true,
    touch: true,
    async run(s) {
      await loadSampleClass(s);
      await s.shot('handy-klasse', 'Klasse auf dem Handy');
      await layer(s, 'room');
      await s.shot('handy-raum', 'Raum auf dem Handy');
      await layer(s, 'plan', 5000);
      await s.shot('handy-plan', 'Sitzplan auf dem Handy');
    },
  },
];

/**
 * The chapters the review is read in. A screen belongs to the first chapter
 * whose `screens` starts its id or whose `scenes` names its scene. A text
 * no screen shows joins the chapter that shows most of its section, or the
 * last one.
 */
export const CHAPTERS = [
  { id: 'startseite', title: 'Startseite', screens: ['startseite'] },
  {
    id: 'einstieg',
    title: 'Erster Besuch und Einführung',
    scenes: ['erster-besuch'],
  },
  { id: 'klasse', title: 'Klasse', scenes: ['klasse'] },
  { id: 'raum', title: 'Raum', scenes: ['raum'] },
  { id: 'sitzplan', title: 'Sitzplan', scenes: ['plan'] },
  { id: 'drucken', title: 'Drucken', scenes: ['export'] },
  { id: 'bibliothek', title: 'Bibliothek', scenes: ['bibliothek'] },
  { id: 'praesentation', title: 'Präsentation', scenes: ['praesentation'] },
  { id: 'werkzeuge', title: 'Klassenwerkzeuge', scenes: ['werkzeuge'] },
  { id: 'hilfe', title: 'Hilfe', scenes: ['hilfe'] },
  { id: 'hinweise', title: 'Hinweise', scenes: ['hinweise'] },
  { id: 'fehler', title: 'Wenn etwas nicht klappt', scenes: ['fehler'] },
  { id: 'handy', title: 'Auf dem Handy', scenes: ['handy'] },
  { id: 'faq', title: 'Häufige Fragen', screens: ['faq'] },
  { id: 'seiten', title: 'Weitere Seiten', scenes: ['seiten'] },
  { id: 'sonstiges', title: 'Meldungen und Sonstiges' },
];
