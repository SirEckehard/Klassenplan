// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import { describe, expect, it } from 'vitest';
import commonEn from '../locales/en/common.json';
import generatorEn from '../locales/en/generator.json';
import pagesEn from '../locales/en/pages.json';
import studentsEn from '../locales/en/students.json';
import toastEn from '../locales/en/toast.json';
import seoRoutes from '@/data/seoRoutes.json';

/**
 * English is spelled the American way, as "color" started it: one screen once
 * read "Fulfillment 80 %" in the status bar beside "Fulfilment" in the
 * inspector (review of 2026-12-11, K39).
 *
 * The changelog is left out on purpose: it quotes what earlier versions said.
 */
const bundles = { commonEn, generatorEn, pagesEn, studentsEn, toastEn };

const strings = (value: unknown, path = ''): Array<[string, string]> => {
  if (typeof value === 'string') return [[path, value]];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      strings(child, path ? `${path}.${key}` : key),
    );
  }
  return [];
};

const routeTexts = (Array.isArray(seoRoutes) ? seoRoutes : []).flatMap(
  (route: Record<string, unknown>) =>
    Object.entries(route)
      .filter(([key, value]) => key.endsWith('En') && typeof value === 'string')
      .map(([key, value]) => [`seoRoutes:${String(route.path)}.${key}`, value]),
) as Array<[string, string]>;

const all: Array<[string, string]> = [
  ...Object.entries(bundles).flatMap(([name, bundle]) =>
    strings(bundle).map(
      ([path, text]) => [`${name}:${path}`, text] as [string, string],
    ),
  ),
  ...routeTexts,
];

const BRITISH: Array<[string, RegExp]> = [
  ['"fulfilment"', /\bfulfilment/i],
  ['"neighbour"', /\bneighbour/i],
  ['"centre"', /\b(re)?centre\b/i],
  ['"colour"', /\bcolour/i],
  ['"behaviour"', /\bbehaviour/i],
  ['"favourite"', /\bfavourite/i],
  ['"cancelled"', /\bcancelled\b/i],
  [
    '"-ise" verbs',
    /\b(recogni|organi|reali|personali|customi)s(e|es|ed|ing|ation)\b/i,
  ],
];

describe('English spelling', () => {
  it('reads the SEO routes', () => {
    expect(routeTexts.length).toBeGreaterThan(0);
  });

  it.each(BRITISH)('has no %s', (_, pattern) => {
    expect(
      all.filter(([, text]) => pattern.test(text)).map(([path]) => path),
    ).toEqual([]);
  });
});
