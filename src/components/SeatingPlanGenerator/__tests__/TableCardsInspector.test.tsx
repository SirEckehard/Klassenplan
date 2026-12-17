// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import TableCardsInspector from '../TableCardsInspector';
import type { TableCardSheet } from '@/hooks/export/useTableCardSheet';
import {
  DEFAULT_TABLE_CARD_SETTINGS,
  type CardPhotoCoverage,
  type TableCardSettings,
} from '@/utils/ui/tableCards';

afterEach(() => {
  cleanup();
});

const sheetWith = (settings: Partial<TableCardSettings> = {}) =>
  ({
    settings: { ...DEFAULT_TABLE_CARD_SETTINGS, ...settings },
    update: vi.fn(),
    files: {
      font: null,
      image: null,
      loadFont: vi.fn(),
      loadImage: vi.fn(),
      removeFont: vi.fn(),
      removeImage: vi.fn(),
    },
    font: 'andika',
    canOrderByTables: false,
    input: null,
  }) as unknown as TableCardSheet;

const renderInspector = (
  photoCoverage: CardPhotoCoverage,
  settings: Partial<TableCardSettings> = {},
) =>
  render(
    <TableCardsInspector
      sheet={sheetWith(settings)}
      pageCount={1}
      photoCoverage={photoCoverage}
    />,
  );

const motifs = () => screen.getByRole('group', { name: /^(Motive|Motifs)$/ });
const animals = () =>
  within(motifs()).getByRole('button', { name: /Tiere|Animals/ });

describe('TableCardsInspector photos and motifs', () => {
  it('offers no photos for a class without any', () => {
    renderInspector('none', { showPhoto: true });
    expect(
      screen.queryByRole('switch', { name: /^(Fotos|Photos)$/ }),
    ).not.toBeInTheDocument();
    expect(animals()).toBeEnabled();
    expect(screen.queryByText(/Kinder mit Foto/)).not.toBeInTheDocument();
  });

  it('says that the motif reaches only the children without a photo', () => {
    renderInspector('some', { showPhoto: true });
    expect(
      screen.getByRole('switch', { name: /^(Fotos|Photos)$/ }),
    ).toBeChecked();
    expect(animals()).toBeEnabled();
    expect(
      screen.getByText(/Kinder mit Foto bekommen ihr Foto/),
    ).toBeInTheDocument();
  });

  it('mutes the motifs while every child shows a photo', () => {
    renderInspector('all', { showPhoto: true, motifs: 'own' });
    expect(motifs()).toHaveAttribute('aria-disabled', 'true');
    expect(
      within(motifs()).getByRole('button', { name: /Eigenes Bild|Own/ }),
    ).toBeDisabled();
    expect(screen.getByText(/Alle Kinder haben ein Foto/)).toBeInTheDocument();
    // The own picture's file rows reach nobody either.
    expect(
      screen.queryByRole('button', { name: /Bild laden|Load image/ }),
    ).not.toBeInTheDocument();
  });

  it('leaves the motifs as they are while photos are off', () => {
    renderInspector('all', { showPhoto: false });
    expect(animals()).toBeEnabled();
    expect(screen.queryByText(/Alle Kinder haben/)).not.toBeInTheDocument();
  });

  it('greys the photos out to colour in, and says why', () => {
    renderInspector('all', { showPhoto: true, colouring: true });
    const photos = screen.getByRole('switch', { name: /^(Fotos|Photos)$/ });
    expect(photos).toBeDisabled();
    expect(photos).not.toBeChecked();
    expect(
      screen.getByText(/Zum Ausmalen stehen Motive statt Fotos/),
    ).toBeInTheDocument();
    expect(animals()).toBeEnabled();
  });
});

describe('TableCardsInspector paper', () => {
  it('greys the paper out on white to colour in, and says why', () => {
    renderInspector('none', { tone: 'mint', colouring: true });
    const paper = screen.getByRole('group', { name: /^(Papier|Paper)$/ });
    expect(paper).toHaveAttribute('aria-disabled', 'true');
    expect(
      within(paper).getByRole('button', { name: /Weiß|White/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByText(/Zum Ausmalen sind die Karten weiß/),
    ).toBeInTheDocument();
  });

  it('offers every paper while the cards are in colour', () => {
    renderInspector('none', { tone: 'mint' });
    const paper = screen.getByRole('group', { name: /^(Papier|Paper)$/ });
    expect(paper).not.toHaveAttribute('aria-disabled');
    expect(
      within(paper).getByRole('button', { name: /Minze|Mint/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
});
