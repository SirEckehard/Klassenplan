// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
//
// The texts of the copy review (scripts/capture-copy-review.mjs): every German
// translation in the order of its file, of the changelog only its frame and
// the newest release, and the German texts outside the translations — the
// titles and descriptions of src/data/seoRoutes.json, the description in
// index.html and the old-browser notice in public/browser-check.js.
//
// Each text carries its English counterpart, the placeholders and tags an
// edit must keep, its plural siblings, the section it is listed under and the
// places in src/ that ask for it — the way check-i18n.mjs finds them: a
// literal key, the fixed start of a template that builds it, or a parent that
// a suffix is added to.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const NAMESPACES = [
  'pages',
  'common',
  'students',
  'generator',
  'toast',
  'changelog',
];

/** The areas the review lists its sections under, in the order it shows them. */
const AREAS = {
  pages: 'Seiten',
  common: 'Allgemein',
  students: 'Klasse & Schüler',
  generator: 'Arbeitsfläche',
  toast: 'Meldungen',
  changelog: 'Versionshinweise',
  extra: 'Suchmaschinen & Browser',
};

/** German titles of the top-level groups of each translation file. */
const SECTION_TITLES = {
  pages: {
    startPage: 'Startseite',
    generator: 'Beschreibung für Suchmaschinen',
    support: 'Unterstützen',
    feedback: 'Feedback',
    legal: 'Impressum & Datenschutz',
    faq: 'FAQ',
    nameGame: 'Namensspiel',
    header: 'Kopf der Seiten',
  },
  common: {
    skipToContent: 'Sprunglink zum Inhalt',
    notFound: 'Seite nicht gefunden',
    language: 'Sprachwahl',
    nav: 'Navigation',
    downloadConfirm: 'Rückfrage beim Herunterladen',
    buttons: 'Allgemeine Knöpfe',
    quoted: 'Anführungszeichen',
    gender: 'Geschlecht',
    studentFlags: 'Merkmale (kurz)',
    theme: 'Farbschema',
    settings: 'Einstellungen',
    errors: 'Fehler',
    common: 'Allgemeine Wörter',
    footer: 'Fußzeile',
    dialogs: 'Dialoge',
    backupPassword: 'Backup: Passwort',
    backupRestore: 'Backup: Wiederherstellen',
    password: 'Passwortfeld',
    help: 'Hilfe',
    pwa: 'Installation, Updates & offline',
    offline: 'Offline',
    loading: 'Ladeanzeigen',
    classRegister: 'Klassenbuch auf der Fehlerseite',
  },
  students: {
    photo: 'Fotos',
    classManagement: 'Klassen verwalten',
    gender: 'Geschlecht',
    studentFlags: 'Merkmale',
    listHeader: 'Kopf der Klassenliste',
    studentList: 'Klassenliste',
    csv: 'CSV',
    csvHelp: 'CSV: Hilfe',
    csvDialog: 'CSV-Import',
    partners: 'Wunschpartner',
    distance: 'Abstand',
    environment: 'Umgebung',
    height: 'Körpergröße',
    languageSkill: 'Sprachstand',
    socialRole: 'Soziale Rolle',
    roomPreference: 'Platzwunsch',
    nameEditor: 'Namen bearbeiten',
    quickClass: 'Klasse schnell anlegen',
    common: 'Allgemeine Wörter',
    validation: 'Prüfung der Eingaben',
    studentInput: 'Schüler hinzufügen',
    listToolbar: 'Werkzeugleiste der Klasse',
    bulkEdit: 'Mehrere Schüler bearbeiten',
    history: 'Verlauf',
    inspector: 'Schüler im Inspektor',
    views: 'Ansichten',
    brush: 'Markieren',
    card: 'Merkmal-Karte',
    expand: 'Aufklappen',
    relations: 'Beziehungen',
    listStatus: 'Stand der Liste',
  },
  generator: {
    help: 'Hilfe',
    sidebar: 'Werkzeugleiste',
    tooltip: 'Tooltips',
    canvas: 'Zeichenfläche',
    actions: 'Aktionen',
    present: 'Präsentation',
    mode: 'Sitzplan oder Sitzkreis',
    legend: 'Legende',
    circleView: 'Sitzkreis',
    seat: 'Sitzplätze',
    backupReminder: 'Erinnerung ans Backup',
    markerReview: 'Merkmale prüfen',
    mixButton: 'Mischen-Knopf',
    cookieConsent: 'Hinweis zur Speicherung',
    storage: 'Backup, Verlauf & Nachbarschaften',
    classActions: 'Klasse anlegen & löschen',
    classPanel: 'Klasse im Inspektor',
    mix: 'Mischen & Kriterien',
    layout: 'Raum einrichten',
    export: 'Export & Druck',
    wizard: 'Ebenen',
    template: 'Vorlage',
    circle: 'Sitzkreis: Erzeugen',
    editor: 'Sitzplan bearbeiten',
    common: 'Allgemeine Wörter',
    circleStatus: 'Sitzkreis: Stand',
    statisticsBadge: 'Erfüllung',
    shortcuts: 'Tastenkürzel',
    tableType: 'Tischarten',
    demoClass: 'Beispielklasse',
    tour: 'Einführungstour',
    shell: 'Kopf- und Statusleiste',
    sceneInspector: 'Raum im Inspektor',
    toolRail: 'Werkzeugleiste: Abschnitte',
    planFeedback: 'Rückmeldung zum Plan',
    planFeedbackPrompt: 'Frage nach dem Plan',
    planSave: 'Plan speichern',
    tools: 'Klassenwerkzeuge',
    drag: 'Ziehen',
    rooms: 'Räume',
    library: 'Bibliothek',
    contextMenu: 'Kontextmenü',
  },
  toast: {
    save: 'Speichern',
    delete: 'Löschen',
    template: 'Vorlagen',
    export: 'Export',
    import: 'Import',
    backup: 'Backup',
    backupValidation: 'Backup prüfen',
    studentPhoto: 'Fotos',
    errors: 'Fehler',
    generation: 'Mischen',
    validation: 'Eingaben',
    general: 'Allgemein',
    class: 'Klasse',
    student: 'Schüler',
    csv: 'CSV',
    seating: 'Sitzplan',
    plan: 'Plan',
    mix: 'Mischung',
    data: 'Daten',
    storage: 'Speicher',
    feature: 'Raumelemente',
    planUsage: 'Nutzung der Pläne',
    room: 'Raum',
    rooms: 'Räume',
    library: 'Bibliothek',
    duties: 'Dienste',
    mixPresets: 'Voreinstellungen',
    sharedFile: 'Geteilte Dateien',
    cardFiles: 'Namensschilder',
  },
  changelog: {
    frame: 'Rahmen & Update-Hinweis',
  },
};

/** Titles of the parts a large group is split into, where its keys say little. */
const PART_TITLES = {
  'generator.help': {
    students: 'Klasse',
    layout: 'Raum',
    plan: 'Sitzplan',
    circle: 'Sitzkreis',
    export: 'Export',
    present: 'Präsentation',
    library: 'Bibliothek',
  },
  'generator.mix': {
    recipes: 'Voreinstellungen',
    importance: 'Wichtigkeit',
    criteria: 'Kriterien',
    unavailable: 'Nicht möglich',
    hints: 'Hinweise',
  },
  'generator.export': {
    noteList: 'Liste',
    substitute: 'Vertretungsblatt',
    cards: 'Namensschilder',
    rows: 'Zeilen der Liste',
  },
  'generator.shortcuts': {
    labels: 'Gruppen',
    descriptions: 'Beschreibungen',
    keys: 'Tasten',
  },
  'generator.tools': {
    whoIsNext: 'Wer kommt dran?',
    seatFinder: 'Wo sitzt wer?',
    groups: 'Gruppen bilden',
    duties: 'Dienste verteilen',
    seat: 'Sitzangaben',
  },
  'generator.library': {
    plan: 'Plan',
    room: 'Raum',
    preset: 'Voreinstellung',
    share: 'Teilen',
  },
  'generator.present': {},
  'generator.sceneInspector': {},
  'pages.startPage': {},
};

/** A group this large is split by its children of at least `PART_MIN` texts. */
const SPLIT_AT = 60;
const PART_MIN = 8;

/** The changelog's frame; besides it only the newest release is reviewed. */
const CHANGELOG_FRAME = [
  'types',
  'header',
  'footer',
  'updateNotice',
  'redesign',
];

const PLURAL_SUFFIXES = ['_zero', '_one', '_two', '_few', '_many', '_other'];
const PLURAL_LABELS = {
  _zero: 'null',
  _one: 'Einzahl',
  _two: 'zwei',
  _few: 'wenige',
  _many: 'viele',
  _other: 'Mehrzahl',
};

/** Where in the app a file of src/ puts its texts, for texts no screen shows. */
const PLACES = [
  ['src/components/students/', 'Klassenliste'],
  ['src/components/studentInput/', 'Schüler hinzufügen'],
  ['src/components/StudentInput', 'Schüler hinzufügen'],
  [
    'src/components/SeatingPlanGenerator/canvas/',
    'Zeichenfläche von Raum und Plan',
  ],
  ['src/components/SeatingPlanGenerator/Export', 'Export'],
  ['src/components/SeatingPlanGenerator/', 'Arbeitsfläche'],
  ['src/components/library/', 'Bibliothek'],
  ['src/components/onboarding/', 'Einführungstour'],
  ['src/components/help/', 'Hilfe'],
  ['src/components/shell/', 'Kopf, Werkzeugleiste und Statusleiste'],
  ['src/components/circle/', 'Sitzkreis'],
  ['src/components/scene/', 'Präsentation'],
  ['src/components/tools/', 'Klassenwerkzeuge'],
  ['src/components/nameGame/', 'Namensspiel'],
  ['src/components/pwa/', 'Installation & Updates'],
  ['src/components/errors/', 'Fehleranzeige'],
  ['src/components/FAQ/', 'FAQ'],
  ['src/components/publicPage/', 'Öffentliche Seiten'],
  ['src/components/Seo/', 'Seitentitel'],
  ['src/components/ui/', 'Allgemeiner Baustein'],
  ['src/components/CookieConsent', 'Hinweis zur Speicherung'],
  ['src/components/Footer', 'Fußzeile'],
  ['src/components/HeroMockup', 'Startseite'],
  ['src/components/', 'Oberfläche'],
  ['src/pages/StartPage', 'Startseite'],
  ['src/pages/FAQ', 'FAQ'],
  ['src/pages/Export', 'Export'],
  ['src/pages/Present', 'Präsentation'],
  ['src/pages/PlanLibrary', 'Bibliothek'],
  ['src/pages/NameGame', 'Namensspiel'],
  ['src/pages/WhoIsNext', 'Wer kommt dran?'],
  ['src/pages/SeatFinder', 'Wo sitzt wer?'],
  ['src/pages/Groups', 'Gruppen bilden'],
  ['src/pages/Duties', 'Dienste verteilen'],
  ['src/pages/Changelog', 'Versionshinweise'],
  ['src/pages/Support', 'Unterstützen'],
  ['src/pages/Feedback', 'Feedback'],
  ['src/pages/NotFound', 'Fehlerseite'],
  ['src/pages/', 'Seite'],
  ['src/hooks/', 'Ablauf der App'],
  ['src/utils/', 'Programmlogik'],
  ['src/workers/', 'Hintergrundberechnung'],
  ['src/i18n/', 'Übersetzung'],
  ['src/', 'App'],
];

/** What a line of code does with a text, read from the words around it. */
const USE_HINTS = [
  [/aria-label|ariaLabel|aria-description|srOnly|sr-only/, 'Screenreader'],
  [/placeholder/i, 'Platzhalter'],
  [/showToast|toast\(|notify|offerStudentUndo/, 'Meldung'],
  [/announce\(/, 'Ansage für Screenreader'],
  [/confirm|question/i, 'Rückfrage'],
  [/\btitle\s*[=:]|tooltip|HintTooltip/i, 'Tooltip oder Titel'],
  [/document\.title|<title/, 'Seitentitel'],
  [/pdf|Pdf|jsPDF|sheet/, 'Exportblatt oder PDF'],
];

function placeOf(file) {
  return PLACES.find(([prefix]) => file.startsWith(prefix))?.[1] ?? 'App';
}

/** `{{name}}`, `$t(…)` and the tags the Trans component reads. */
export function tokensOf(text) {
  return [
    ...text.matchAll(/\{\{[^}]+\}\}|\$t\([^)]*\)|<\/?[A-Za-z0-9]+\s*\/?>/g),
  ].map((match) => match[0]);
}

function docIdOf(namespace, key) {
  return `${namespace}--${key.replaceAll('.', '-')}`;
}

function flattenInOrder(value, prefix = '', out = []) {
  for (const [name, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${name}` : name;
    if (child && typeof child === 'object') flattenInOrder(child, full, out);
    else out.push([full, String(child)]);
  }
  return out;
}

function lookup(bundle, key) {
  return key.split('.').reduce((node, part) => node?.[part], bundle);
}

function baseKeyOf(key) {
  const suffix = PLURAL_SUFFIXES.find((s) => key.endsWith(s));
  return suffix
    ? { base: key.slice(0, -suffix.length), suffix }
    : { base: key };
}

function countTexts(value) {
  return value && typeof value === 'object'
    ? Object.values(value).reduce((sum, child) => sum + countTexts(child), 0)
    : 1;
}

function newestRelease(changelog) {
  const versions = Object.keys(changelog).filter((key) =>
    /^v\d+_\d+_\d+$/.test(key),
  );
  const parse = (key) => key.slice(1).split('_').map(Number);
  versions.sort((a, b) => {
    const [x, y] = [parse(a), parse(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  });
  return versions[0];
}

/**
 * The section a key is listed under: its top-level group, or for a group of
 * at least SPLIT_AT texts the child it belongs to (children with fewer than
 * PART_MIN texts and leaves stay together under the group's own name).
 */
function sectionsFor(namespace, bundle, newest) {
  const sections = [];
  const sectionOfKey = new Map();
  const add = (id, title, keys, extra = {}) => {
    sections.push({ id, area: AREAS[namespace], namespace, title, ...extra });
    for (const key of keys) sectionOfKey.set(key, id);
  };
  if (namespace === 'changelog') {
    const frame = flattenInOrder(bundle)
      .map(([key]) => key)
      .filter((key) => CHANGELOG_FRAME.includes(key.split('.')[0]));
    add('changelog.frame', SECTION_TITLES.changelog.frame, frame);
    const release = flattenInOrder(bundle[newest], newest).map(([key]) => key);
    const version = newest.slice(1).replaceAll('_', '.');
    add(`changelog.${newest}`, `Version ${version}`, release);
    return { sections, sectionOfKey };
  }
  for (const [group, value] of Object.entries(bundle)) {
    const id = `${namespace}.${group}`;
    const title = SECTION_TITLES[namespace]?.[group] ?? group;
    const keys = flattenInOrder({ [group]: value }).map(([key]) => key);
    const parts =
      value && typeof value === 'object' && countTexts(value) >= SPLIT_AT
        ? Object.entries(value).filter(
            ([, child]) =>
              child &&
              typeof child === 'object' &&
              countTexts(child) >= PART_MIN,
          )
        : [];
    if (parts.length < 2) {
      add(id, title, keys);
      continue;
    }
    const partKeys = new Set();
    const partSections = parts.map(([part, child]) => {
      const childKeys = flattenInOrder(child, `${group}.${part}`).map(
        ([key]) => key,
      );
      childKeys.forEach((key) => partKeys.add(key));
      const partTitle =
        PART_TITLES[id]?.[part] ??
        (typeof child.title === 'string' ? child.title : part);
      return [`${id}.${part}`, `${title}: ${partTitle}`, childKeys];
    });
    const rest = keys.filter((key) => !partKeys.has(key));
    if (rest.length) add(id, title, rest);
    for (const [partId, partTitle, childKeys] of partSections) {
      add(partId, partTitle, childKeys);
    }
  }
  return { sections, sectionOfKey };
}

async function sourceFiles(dir, acc = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'locales') continue;
      await sourceFiles(full, acc);
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)
    ) {
      acc.push(full);
    }
  }
  return acc;
}

/** Every string literal and template start in src/, with file and line. */
async function collectReferences(projectRoot) {
  const literals = new Map();
  const prefixes = new Map();
  const namespacesOfFile = new Map();
  const note = (map, text, location) => {
    const list = map.get(text) ?? [];
    if (list.length < 12) list.push(location);
    map.set(text, list);
  };
  for (const file of await sourceFiles(path.join(projectRoot, 'src'))) {
    const relative = path.relative(projectRoot, file);
    const contents = await fs.readFile(file, 'utf8');
    const lines = contents.split('\n');
    const used = new Set(
      [...contents.matchAll(/['"`](\w+):[\w.$]/g)].map((match) => match[1]),
    );
    for (const match of contents.matchAll(/useTranslation\(\s*\[?([^)]*)\)/g)) {
      for (const ns of match[1].matchAll(/['"](\w+)['"]/g)) used.add(ns[1]);
    }
    namespacesOfFile.set(relative, used);
    lines.forEach((line, index) => {
      const hint =
        USE_HINTS.find(([pattern]) => pattern.test(line))?.[1] ?? null;
      const location = [relative, index + 1, hint];
      for (const match of line.matchAll(
        /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g,
      )) {
        note(literals, match[1] ?? match[2], location);
      }
    });
    for (const match of contents.matchAll(/`((?:[^`\\]|\\.)*)`/gs)) {
      const line = contents.slice(0, match.index).split('\n').length;
      const hint =
        USE_HINTS.find(([pattern]) =>
          pattern.test(lines[line - 1] ?? ''),
        )?.[1] ?? null;
      const location = [relative, line, hint];
      const parts = match[1].split(/\$\{[^}]*\}/);
      if (parts.length === 1) {
        note(literals, parts[0], location);
        continue;
      }
      const [, rest = parts[0]] = parts[0].split(':');
      if (/^[a-zA-Z]/.test(rest)) note(prefixes, parts[0], location);
    }
  }
  return { literals, prefixes, namespacesOfFile };
}

/** The places that ask for `namespace:key`: [file, line, how, hint]. */
function usageOf(namespace, key, references) {
  const { literals, prefixes, namespacesOfFile } = references;
  const { base } = baseKeyOf(key);
  const found = [];
  const add = (locations, how) => {
    for (const [file, line, hint] of locations ?? []) {
      if (found.some(([f, l]) => f === file && l === line)) continue;
      found.push([file, line, how, hint]);
    }
  };
  const withNamespace = `${namespace}:${base}`;
  add(literals.get(withNamespace), 'direct');
  const bare = (literals.get(base) ?? []).filter(([file]) => {
    return (
      base.includes('.') || namespacesOfFile.get(file)?.has(namespace) === true
    );
  });
  add(bare, 'direct');
  if (!found.length) {
    for (const [prefix, locations] of prefixes) {
      if (withNamespace.startsWith(prefix) || base.startsWith(prefix)) {
        add(locations, 'built');
      }
    }
  }
  if (!found.length) {
    const segments = base.split('.');
    for (let length = segments.length - 1; length >= 2; length -= 1) {
      const parent = segments.slice(0, length).join('.');
      add(literals.get(parent), 'parent');
      add(literals.get(`${namespace}:${parent}`), 'parent');
      if (found.length) break;
    }
  }
  return found.slice(0, 6);
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

/** The German texts outside the translation files. */
async function extraTexts(projectRoot) {
  const texts = [];
  const sections = [
    {
      id: 'extra.seo',
      area: AREAS.extra,
      namespace: 'extra',
      title: 'Titel & Beschreibung für Suchmaschinen',
      note: 'Der Titel steht im Browser-Tab und als Überschrift eines Treffers bei Google, die Beschreibung darunter. Bei Seiten mit dem Vermerk „nicht bei Google“ erscheint nur der Titel, im Browser-Tab.',
    },
    {
      id: 'extra.other',
      area: AREAS.extra,
      namespace: 'extra',
      title: 'Vorschau & Browser-Hinweis',
    },
  ];
  const routes = await readJson(
    path.join(projectRoot, 'src/data/seoRoutes.json'),
  );
  for (const route of routes) {
    const slug = route.path === '/' ? 'start' : route.path.slice(1);
    for (const field of ['title', 'description']) {
      const de = route[field];
      if (!de) continue;
      texts.push({
        id: `seo:${route.path}#${field}`,
        doc: `seo--${slug}-${field}`,
        file: 'src/data/seoRoutes.json',
        ns: 'extra',
        key: `${route.path} ${field === 'title' ? 'Titel' : 'Beschreibung'}`,
        section: 'extra.seo',
        de,
        en: route[`${field}En`] ?? '',
        tokens: tokensOf(de),
        where: `Seite ${route.path}${route.noindex ? ' (nicht bei Google)' : ''}`,
        hint: field === 'title' ? 'Seitentitel' : 'Beschreibung bei Google',
        usage: [],
      });
    }
  }
  const html = await fs.readFile(path.join(projectRoot, 'index.html'), 'utf8');
  const description = html.match(
    /<meta name="description"\s+content="([^"]*)"/,
  )?.[1];
  if (description) {
    texts.push({
      id: 'html:index.html#description',
      doc: 'html--index-description',
      file: 'index.html',
      ns: 'extra',
      key: 'index.html description',
      section: 'extra.other',
      de: description,
      en: '',
      tokens: [],
      where:
        'Vorschau, wenn jemand einen Link teilt (Messenger, soziale Netzwerke); gilt, wo eine Seite keine eigene Beschreibung hat',
      hint: 'Beschreibung',
      usage: [],
    });
  }
  const check = await fs.readFile(
    path.join(projectRoot, 'public/browser-check.js'),
    'utf8',
  );
  const joined = (block) =>
    [...block.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]).join('');
  const english = check.match(/\?\s*('This browser[\s\S]*?')\s*:/)?.[1] ?? '';
  const german = check.match(/:\s*('Dieser Browser[\s\S]*?');/)?.[1] ?? '';
  if (german) {
    texts.push({
      id: 'browser:public/browser-check.js#message',
      doc: 'browser--message',
      file: 'public/browser-check.js',
      ns: 'extra',
      key: 'browser-check.js message',
      section: 'extra.other',
      de: joined(german),
      en: joined(english),
      tokens: [],
      where: 'Hinweis statt der App in einem Browser, der zu alt für sie ist',
      hint: 'Hinweis',
      usage: [],
    });
  }
  const close = check.match(/english \? '([^']*)' : '([^']*)'/);
  if (close) {
    texts.push({
      id: 'browser:public/browser-check.js#close',
      doc: 'browser--close',
      file: 'public/browser-check.js',
      ns: 'extra',
      key: 'browser-check.js close',
      section: 'extra.other',
      de: close[2],
      en: close[1],
      tokens: [],
      where: 'Knopf unter dem Hinweis für zu alte Browser',
      hint: 'Knopf',
      usage: [],
    });
  }
  return { texts, sections };
}

export async function readCopyReviewTexts(projectRoot) {
  const localesDir = path.join(projectRoot, 'src', 'i18n', 'locales');
  const references = await collectReferences(projectRoot);
  const texts = [];
  const sections = [];

  for (const namespace of NAMESPACES) {
    const de = await readJson(path.join(localesDir, 'de', `${namespace}.json`));
    const en = await readJson(path.join(localesDir, 'en', `${namespace}.json`));
    const newest = namespace === 'changelog' ? newestRelease(de) : null;
    const { sections: own, sectionOfKey } = sectionsFor(namespace, de, newest);
    sections.push(...own);
    for (const [key, value] of flattenInOrder(de)) {
      const section = sectionOfKey.get(key);
      if (!section) continue;
      const { base, suffix } = baseKeyOf(key);
      const usage = usageOf(namespace, key, references);
      texts.push({
        id: `${namespace}:${key}`,
        doc: docIdOf(namespace, key),
        file: `src/i18n/locales/de/${namespace}.json`,
        ns: namespace,
        key,
        section,
        de: value,
        en: lookup(en, key) ?? '',
        tokens: tokensOf(value),
        ...(suffix ? { plural: base, form: PLURAL_LABELS[suffix] } : {}),
        where: usage.length ? placeOf(usage[0][0]) : null,
        hint: usage.find(([, , , hint]) => hint)?.[3] ?? null,
        usage,
      });
    }
  }

  const extra = await extraTexts(projectRoot);
  texts.push(...extra.texts);
  sections.push(...extra.sections);

  // Plural forms list each other, so the page can show them side by side.
  const pluralGroups = new Map();
  for (const text of texts) {
    if (!text.plural) continue;
    const id = `${text.ns}:${text.plural}`;
    pluralGroups.set(id, [...(pluralGroups.get(id) ?? []), text.id]);
  }
  for (const text of texts) {
    if (text.plural)
      text.siblings = pluralGroups.get(`${text.ns}:${text.plural}`);
  }

  const counts = new Map();
  for (const text of texts)
    counts.set(text.section, (counts.get(text.section) ?? 0) + 1);
  return {
    texts,
    sections: sections
      .filter((section) => counts.get(section.id))
      .map((section) => ({ ...section, count: counts.get(section.id) })),
  };
}
