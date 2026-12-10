// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
//
// The part of capture-copy-review.mjs that runs in the page. Playwright
// installs `copyReviewProbe` before any script of the page runs; the capture
// rewrites src/i18n/i18n.ts on its way to the browser so that the module ends
// with `window.__copyReview.install(i18next)`.
//
// From then on every translation ends in an invisible mark that names its key:
// U+2064 and seven digits written with U+2060–U+2063, all of them default
// ignorable code points that take no room on screen and break no line. The
// mark sits at the end, never at the start, so a text sorts and capitalises as
// it would without it. `collect()` walks the document — text nodes, attributes,
// same-origin frames such as the export sheet — decodes the marks and says
// where each text stands, what kind of element carries it and whether it can
// be seen. `find(key)` lets the capture's selector engine reach an element by
// its key instead of by its words.
//
// Playwright serialises the function, so it must not refer to anything
// outside its own body; the keys of the translation files come in as its
// argument.
export function copyReviewProbe(knownKeys = []) {
  const MARK = '\u2064';
  const DIGIT_BASE = 0x2060;
  const RADIX = 4;
  const ID_LENGTH = 7;
  const MARK_PATTERN = /\u2064([\u2060-\u2063]{7})/g;
  // Every key has the same number in every page load: what the app stores
  // with a mark — the sample class's name, a room's — still names its key
  // after a reload. A key the list lacks gets a number above it.
  const keys = [...knownKeys];
  const ids = new Map(keys.map((key, index) => [key, index]));

  const encode = (key) => {
    let id = ids.get(key);
    if (id === undefined) {
      id = keys.length;
      keys.push(key);
      ids.set(key, id);
    }
    let digits = '';
    for (let i = 0, n = id; i < ID_LENGTH; i += 1, n = Math.floor(n / RADIX)) {
      digits = String.fromCharCode(DIGIT_BASE + (n % RADIX)) + digits;
    }
    return MARK + digits;
  };

  const decode = (text) => {
    const found = [];
    for (const match of text.matchAll(MARK_PATTERN)) {
      let n = 0;
      for (const char of match[1]) {
        n = n * RADIX + (char.charCodeAt(0) - DIGIT_BASE);
      }
      if (keys[n] && !found.includes(keys[n])) found.push(keys[n]);
    }
    return found;
  };

  const strip = (text) => text.replace(MARK_PATTERN, '');

  const install = (i18n) => {
    const translator = i18n?.translator;
    if (!translator || translator.copyReviewInstalled) return;
    const translate = translator.translate.bind(translator);
    translator.translate = (keyList, options, lastKey) => {
      if (
        options !== undefined &&
        (options === null || typeof options !== 'object')
      ) {
        return translate(keyList, options, lastKey);
      }
      let details;
      try {
        details = translate(
          keyList,
          { ...options, returnDetails: true },
          lastKey,
        );
      } catch {
        return translate(keyList, options, lastKey);
      }
      if (!details || typeof details !== 'object' || !details.usedNS) {
        return translate(keyList, options, lastKey);
      }
      const key = `${details.usedNS}:${details.exactUsedKey ?? details.usedKey}`;
      const marked =
        typeof details.res === 'string'
          ? details.res + encode(key)
          : details.res;
      return options?.returnDetails ? { ...details, res: marked } : marked;
    };
    translator.copyReviewInstalled = true;
  };

  /** Attributes a reader meets: shown, read out or offered as a tooltip. */
  const SHOWN_ATTRIBUTES = new Set([
    'aria-label',
    'aria-description',
    'aria-roledescription',
    'aria-valuetext',
    'aria-placeholder',
    'title',
    'placeholder',
    'alt',
    'value',
    'label',
  ]);

  const INTERACTIVE = [
    ['button,[role=button],input[type=button],input[type=submit]', 'button'],
    ['a[href],[role=link]', 'link'],
    [
      '[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]',
      'menuitem',
    ],
    ['[role=tab]', 'tab'],
    ['[role=option],option', 'option'],
    ['[role=switch],[role=checkbox],input[type=checkbox]', 'switch'],
    ['[role=radio],input[type=radio]', 'radio'],
    ['select', 'select'],
    ['input,textarea,[role=textbox],[role=searchbox]', 'field'],
    ['summary', 'summary'],
  ];
  const STRUCTURAL = [
    ['h1,h2,h3,h4,h5,h6,[role=heading]', 'heading'],
    ['label', 'label'],
    ['legend', 'legend'],
    ['th,[role=columnheader]', 'columnheader'],
    ['[role=tooltip]', 'tooltip'],
    ['[role=alert],[role=status]', 'status'],
    ['li,[role=listitem],dt,dd', 'listitem'],
    ['figcaption,caption', 'caption'],
    ['text', 'graphic'],
    ['p', 'paragraph'],
  ];
  const REGIONS = [
    ['[role=dialog],[role=alertdialog],dialog', 'dialog'],
    ['[role=menu],[role=listbox]', 'menu'],
    ['[role=tooltip]', 'tooltip'],
    ['[data-shell-status-bar]', 'statusbar'],
    ['[data-shell-inspector]', 'inspector'],
    ['[data-shell-toolbar]', 'toolbar'],
    ['header,[role=banner]', 'header'],
    ['footer,[role=contentinfo]', 'footer'],
    ['nav', 'nav'],
    ['main', 'main'],
  ];

  const nearest = (element, table) => {
    let best = null;
    for (const [selector, kind] of table) {
      const hit = element.closest(selector);
      if (hit && (!best || best.node.contains(hit))) best = { node: hit, kind };
    }
    return best;
  };

  const labelOf = (element) => {
    const own = element.getAttribute('aria-label');
    if (own) return strip(own).trim();
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map(
          (id) => element.ownerDocument.getElementById(id)?.textContent ?? '',
        )
        .join(' ');
      if (text.trim()) return strip(text).replace(/\s+/g, ' ').trim();
    }
    const heading = element.querySelector('h1,h2,h3,[role=heading]');
    return heading
      ? strip(heading.textContent).replace(/\s+/g, ' ').trim()
      : '';
  };

  const describe = (element) => {
    const interactive = nearest(element, INTERACTIVE);
    const structural = nearest(element, STRUCTURAL);
    let role = interactive?.kind ?? structural?.kind ?? 'text';
    let inside = null;
    if (
      interactive &&
      structural &&
      interactive.node !== structural.node &&
      interactive.node.contains(structural.node) &&
      ['heading', 'paragraph', 'listitem', 'label'].includes(structural.kind)
    ) {
      role = structural.kind;
      inside = interactive.kind;
    }
    const regionHit = nearest(element, REGIONS);
    let region = regionHit?.kind ?? null;
    let regionLabel = regionHit ? labelOf(regionHit.node) : '';
    if (element.closest('[data-copy-review-toast]')) region = 'toast';
    if (element.ownerDocument !== document) {
      region = 'sheet';
      regionLabel = '';
    }
    return { role, inside, region, regionLabel: regionLabel.slice(0, 80) };
  };

  const toBox = (rect) => ({
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  });

  const intersect = (a, b) => {
    const box = {
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    };
    return box.right - box.left >= 1 && box.bottom - box.top >= 1 ? box : null;
  };

  const union = (rects) => {
    let box = null;
    for (const rect of rects) {
      if (rect.width < 0.5 || rect.height < 0.5) continue;
      box = box
        ? {
            left: Math.min(box.left, rect.left),
            top: Math.min(box.top, rect.top),
            right: Math.max(box.right, rect.right),
            bottom: Math.max(box.bottom, rect.bottom),
          }
        : toBox(rect);
    }
    return box;
  };

  /** The part of `box` (in the element's own viewport) nothing clips away. */
  const clip = (element, box) => {
    const view = element.ownerDocument.defaultView;
    let visible = intersect(box, {
      left: 0,
      top: 0,
      right: view.innerWidth,
      bottom: view.innerHeight,
    });
    for (
      let node = element.parentElement;
      node && visible;
      node = node.parentElement
    ) {
      const style = view.getComputedStyle(node);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        visible = intersect(visible, toBox(node.getBoundingClientRect()));
      }
      if (style.position === 'fixed') break;
    }
    return visible;
  };

  const frames = () => {
    const list = [
      { doc: document, frame: null, dx: 0, dy: 0, scale: 1, view: null },
    ];
    for (const frame of document.querySelectorAll('iframe')) {
      let doc;
      try {
        doc = frame.contentDocument;
      } catch {
        doc = null;
      }
      if (!doc?.documentElement) continue;
      const box = frame.getBoundingClientRect();
      const scale = frame.offsetWidth ? box.width / frame.offsetWidth : 1;
      list.push({
        doc,
        frame,
        dx: box.left + frame.clientLeft * scale,
        dy: box.top + frame.clientTop * scale,
        scale,
        view: clip(frame, toBox(box)),
      });
    }
    return list;
  };

  const toScreen = (box, frame) =>
    frame.frame
      ? {
          left: frame.dx + box.left * frame.scale,
          top: frame.dy + box.top * frame.scale,
          right: frame.dx + box.right * frame.scale,
          bottom: frame.dy + box.bottom * frame.scale,
        }
      : box;

  const isCovered = (element, box, frame) => {
    if (frame.frame) return false;
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit) return false;
    return !(hit === element || element.contains(hit) || hit.contains(element));
  };

  const round = (box) =>
    box && [
      Math.round(box.left),
      Math.round(box.top),
      Math.round(box.right - box.left),
      Math.round(box.bottom - box.top),
    ];

  const collect = () => {
    const occurrences = [];
    const record = (found, kind, element, box, frame) => {
      const screenBox = box && toScreen(box, frame);
      const srOnly = Boolean(element.closest('.sr-only'));
      let shown = null;
      let anchor = element;
      if (srOnly) {
        anchor = element.closest('.sr-only').parentElement ?? element;
        const anchorBox = toBox(anchor.getBoundingClientRect());
        shown = clip(anchor, anchorBox);
      } else if (
        box &&
        element.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        })
      ) {
        shown = clip(element, box);
      }
      let visible = shown && toScreen(shown, frame);
      if (visible && frame.view) visible = intersect(visible, frame.view);
      const covered = visible ? isCovered(anchor, shown, frame) : false;
      const info = describe(element);
      for (const key of found) {
        occurrences.push({
          key,
          kind,
          ...info,
          srOnly,
          rect: round(screenBox),
          visible: round(visible),
          covered,
        });
      }
    };

    for (const frame of frames()) {
      const root = frame.doc.body ?? frame.doc.documentElement;
      const walker = frame.doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.data.includes(MARK)) continue;
        const found = decode(node.data);
        const element = node.parentElement;
        if (!found.length || !element) continue;
        const range = frame.doc.createRange();
        range.selectNodeContents(node);
        const box =
          union(range.getClientRects()) ??
          toBox(element.getBoundingClientRect());
        record(found, 'text', element, box, frame);
      }
      for (const element of root.querySelectorAll('*')) {
        for (const attribute of element.attributes) {
          if (!SHOWN_ATTRIBUTES.has(attribute.name)) continue;
          if (!attribute.value.includes(MARK)) continue;
          const found = decode(attribute.value);
          if (!found.length) continue;
          record(
            found,
            attribute.name,
            element,
            toBox(element.getBoundingClientRect()),
            frame,
          );
        }
        // A field's text is a property, which React does not always mirror
        // into the attribute.
        const isField =
          element.tagName === 'INPUT' || element.tagName === 'TEXTAREA';
        if (
          isField &&
          element.value.includes(MARK) &&
          element.getAttribute('value') !== element.value
        ) {
          record(
            decode(element.value),
            'value',
            element,
            toBox(element.getBoundingClientRect()),
            frame,
          );
        }
      }
    }
    for (const key of decode(document.title)) {
      occurrences.push({
        key,
        kind: 'documentTitle',
        role: 'title',
        rect: null,
        visible: null,
      });
    }
    return {
      occurrences,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  };

  /** Elements whose own text or attributes carry the mark of `key`. */
  const find = (root, key) => {
    const id = ids.get(key);
    if (id === undefined) return [];
    const mark = encode(key);
    const hits = new Set();
    const doc = root.ownerDocument ?? root;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.data.includes(mark) && node.parentElement)
        hits.add(node.parentElement);
    }
    const elements = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const element of elements) {
      for (const attribute of element.attributes) {
        if (attribute.value.includes(mark)) hits.add(element);
      }
    }
    return [...hits];
  };

  window.__copyReview = { install, collect, find, strip, decode };
}

/**
 * A Playwright selector engine: `key=generator:shell.layers.plan` finds the
 * elements whose own text or attributes carry that key's mark — the button
 * that says "Sitzplan", not the words, which an editor may change.
 */
export function copyReviewSelectorEngine() {
  return {
    query(root, key) {
      return window.__copyReview?.find(root, key)[0] ?? null;
    },
    queryAll(root, key) {
      return window.__copyReview?.find(root, key) ?? [];
    },
  };
}
