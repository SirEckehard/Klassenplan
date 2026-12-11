// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Eike Schäfer
/**
 * The classroom tools are used standing up, in front of a class, so the thing
 * they promise has to be on screen in one step: a name, a seat, a set of
 * groups, who does which duty. These tests hold each of them to that first
 * screen.
 */
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import Groups from '../Groups';
import Duties from '../Duties';
import WhoIsNext from '../WhoIsNext';
import SeatFinder from '../SeatFinder';
import { setupLocalStorageMock } from '@/__tests__/utils';
import { resetAbsences, toggleAbsent } from '@/stores/absenceStore';

const seatingState = vi.hoisted(() => ({
  current: {
    currentSeating: [] as unknown[],
    classroomScene: { tables: [] as unknown[], totalStudents: 0, features: [] },
    students: [] as unknown[],
    circleLayout: null as unknown,
    seatingMode: 'table' as 'table' | 'circle',
    activeClass: { id: 'class-1', name: '7b' },
  },
}));

vi.mock('@/contexts/SeatingPlanContext', () => ({
  useSeatingPlanState: () => seatingState.current,
  // The settings in the page's head offer to wipe all data.
  useSeatingPlanActions: () => ({ clearAllData: vi.fn() }),
}));
// The duties are stored per class; here in a map that each test starts empty.
const dutyMemory = vi.hoisted(() => new Map<string, unknown>());
// Reads that fail before the next one succeeds, as storage does now and then.
const dutyReadFailures = vi.hoisted(() => ({ left: 0 }));
vi.mock('@/repositories/dutyStore', () => ({
  emptyClassDuties: () => ({ duties: [], current: null, rounds: [] }),
  loadClassDuties: async (classId: string) => {
    if (dutyReadFailures.left > 0) {
      dutyReadFailures.left -= 1;
      return null;
    }
    return dutyMemory.get(classId) ?? { duties: [], current: null, rounds: [] };
  },
  saveClassDuties: async (classId: string, duties: unknown) => {
    dutyMemory.set(classId, duties);
    return true;
  },
}));
// The toasts are seen through their calls; no provider renders them here.
const showToast = vi.hoisted(() => vi.fn());
vi.mock('@/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils')>()),
  showToast,
}));
const exportDutyRosterToPdf = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/services/export/pdfExportFunctions', () => ({
  exportDutyRosterToPdf,
}));
vi.mock('@/components/scene/PresentationScene', () => ({
  default: ({ spotlight }: { spotlight?: unknown }) => (
    <div data-testid="presentation-scene" data-spotlit={String(!!spotlight)} />
  ),
}));
vi.mock('@/components/circle/SimpleCircleView', () => ({
  default: ({ spotlightStudentId }: { spotlightStudentId?: string | null }) => (
    <div data-testid="circle-view" data-spotlight={spotlightStudentId ?? ''} />
  ),
}));

const ada = { id: 'ada', name: 'Ada Lovelace' };
const ben = { id: 'ben', name: 'Ben Berg' };
const cem = { id: 'cem', name: 'Cem Cakir' };

const withPlan = () => {
  seatingState.current = {
    currentSeating: [
      [ada, ben],
      [cem, null],
    ],
    classroomScene: {
      tables: [
        { x: 100, y: 100, width: 55, height: 130, seatCount: 2, rotation: 0 },
        { x: 300, y: 300, width: 55, height: 130, seatCount: 2, rotation: 0 },
      ],
      totalStudents: 3,
      features: [],
    },
    students: [ada, ben, cem],
    circleLayout: null,
    seatingMode: 'table',
    activeClass: { id: 'class-1', name: '7b' },
  };
};

// The room set up anew under the plan: one table now, the seating still for
// the two before it (`hasPlanForScene` is false until the plan layer mixes).
const withStalePlan = () => {
  withPlan();
  seatingState.current = {
    ...seatingState.current,
    classroomScene: {
      ...seatingState.current.classroomScene,
      tables: seatingState.current.classroomScene.tables.slice(0, 1),
    },
  };
};

const renderPage = (page: React.ReactNode) =>
  render(<MemoryRouter>{page}</MemoryRouter>);

beforeEach(() => {
  setupLocalStorageMock();
  dutyMemory.clear();
  dutyReadFailures.left = 0;
  seatingState.current = {
    currentSeating: [],
    classroomScene: { tables: [], totalStudents: 0, features: [] },
    students: [],
    circleLayout: null,
    seatingMode: 'table',
    activeClass: { id: 'class-1', name: '7b' },
  };
});

describe('Gruppen bilden', () => {
  it('says what it needs when there is no class', () => {
    renderPage(<Groups />);

    expect(
      screen.getByText(/Keine Klasse zum Aufteilen|No class to split/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Gruppen ziehen|Draw groups/ }),
    ).not.toBeInTheDocument();
  });

  it('draws every student into a group', () => {
    seatingState.current = {
      ...seatingState.current,
      students: [ada, ben, cem],
    };

    renderPage(<Groups />);
    fireEvent.click(
      screen.getByRole('button', { name: /Gruppen ziehen|Draw groups/ }),
    );

    const groups = screen.getAllByRole('list');
    for (const student of [ada, ben, cem]) {
      expect(
        groups.some((list) => within(list).queryByText(student.name)),
      ).toBe(true);
    }
  });
});

describe('Wer kommt dran?', () => {
  it('draws from the class list even without a plan', () => {
    seatingState.current = { ...seatingState.current, students: [ada] };

    renderPage(<WhoIsNext />);
    fireEvent.click(screen.getByRole('button', { name: /Ziehen|Draw/ }));

    expect(screen.getByRole('status')).toHaveTextContent('Ada Lovelace');
  });

  it('names the seat when there is a plan', () => {
    withPlan();

    renderPage(<WhoIsNext />);
    fireEvent.click(screen.getByRole('button', { name: /Ziehen|Draw/ }));

    // Whoever was drawn, their table is part of the answer.
    expect(screen.getByRole('status')).toHaveTextContent(/Tisch \d|Table \d/);
  });

  // The plan with the drawn seat lit, as "Wo sitzt wer?" shows a found one —
  // there before the first draw, so the draw does not push it in.
  it('shows the plan from the start and lights the drawn seat', () => {
    withPlan();

    renderPage(<WhoIsNext />);
    const scene = screen.getByTestId('presentation-scene');
    expect(scene).toHaveAttribute('data-spotlit', 'false');
    fireEvent.click(screen.getByRole('button', { name: /Ziehen|Draw/ }));

    expect(screen.getByTestId('presentation-scene')).toHaveAttribute(
      'data-spotlit',
      'true',
    );
  });

  it('draws from the class list while the plan is for tables that are gone', () => {
    withStalePlan();

    renderPage(<WhoIsNext />);
    fireEvent.click(screen.getByRole('button', { name: /Ziehen|Draw/ }));

    expect(screen.getByRole('status')).toHaveTextContent(
      /Ada Lovelace|Ben Berg|Cem Cakir/,
    );
    expect(screen.getByRole('status')).not.toHaveTextContent(/Tisch|Table/);
    expect(screen.queryByTestId('presentation-scene')).not.toBeInTheDocument();
  });

  // In the circle there is no table to name: the answer is who sits on
  // either side, and everybody in the circle is drawn, a table seat or not.
  it('names the neighbours in the circle while the class sits in one', () => {
    withPlan();
    seatingState.current = {
      ...seatingState.current,
      seatingMode: 'circle',
      circleLayout: {
        students: [ada, ben, cem].map((student, index) => ({
          student,
          position: index,
        })),
      },
    };

    renderPage(<WhoIsNext />);
    fireEvent.click(screen.getByRole('button', { name: /Ziehen|Draw/ }));

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/im Sitzkreis|in the circle/);
    expect(status).toHaveTextContent(/zwischen .+ und |between .+ and /);
    expect(status).not.toHaveTextContent(/Tisch \d|Table \d/);
    // The circle is drawn with the drawn student's place lit, not the tables.
    // The line names the neighbours too, so the drawn name is the one it
    // starts with.
    const drawn = [ada, ben, cem].find((student) =>
      status.textContent?.startsWith(student.name),
    );
    expect(screen.getByTestId('circle-view')).toHaveAttribute(
      'data-spotlight',
      drawn?.id,
    );
    expect(screen.queryByTestId('presentation-scene')).not.toBeInTheDocument();
  });
});

describe('Wo sitzt wer?', () => {
  it('asks for a plan before it can answer', () => {
    seatingState.current = { ...seatingState.current, students: [ada] };

    renderPage(<SeatFinder />);

    expect(
      screen.getByText(/Noch kein Sitzplan|No seating plan yet/),
    ).toBeInTheDocument();
  });

  it('asks for a plan while the plan is for tables that are gone', () => {
    withStalePlan();

    renderPage(<SeatFinder />);

    expect(
      screen.getByText(/Noch kein Sitzplan|No seating plan yet/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('answers as soon as one name is left', () => {
    withPlan();

    renderPage(<SeatFinder />);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'ada' },
    });

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText(/Tisch 1|Table 1/)).toBeInTheDocument();
    // The plan comes along, so the sentence can be checked against the room.
    expect(screen.getByTestId('presentation-scene')).toBeInTheDocument();
  });

  it('finds a name whatever its accents, as the class list does', () => {
    withPlan();

    renderPage(<SeatFinder />);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Çakir' },
    });

    expect(screen.getByText('Cem Cakir')).toBeInTheDocument();
    expect(screen.getByText(/Tisch|Table/)).toBeInTheDocument();
  });

  it('says so when nobody matches', () => {
    withPlan();

    renderPage(<SeatFinder />);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Zzz' },
    });

    expect(
      screen.getByText(/Niemand in diesem Plan|Nobody in this plan/),
    ).toBeInTheDocument();
  });
});

describe('Dienste verteilen', () => {
  it('says what it needs when there is no class', async () => {
    renderPage(<Duties />);

    expect(
      screen.getByText(/Keine Klasse für Dienste|No class for duties/),
    ).toBeInTheDocument();
    // The duties load after mounting; they settle inside act.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it('hands out a suggested duty and keeps it for the class', async () => {
    seatingState.current = {
      ...seatingState.current,
      students: [ada, ben, cem],
    };

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Tafeldienst|Board duty/ }),
    );
    // Before the round: what it will do.
    expect(
      screen.getByText(
        /1 von 3 Schülern bekommt einen Dienst|1 of 3 students gets a duty/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: /^(Dienste verteilen|Hand out duties)$/,
      }),
    );

    const card = screen
      .getAllByRole('listitem')
      .find((item) => /Tafeldienst|Board duty/.test(item.textContent ?? ''));
    expect(card).toBeDefined();
    expect(
      [ada, ben, cem].filter((student) =>
        within(card!).queryByText(student.name),
      ),
    ).toHaveLength(1);
    await vi.waitFor(() =>
      expect(dutyMemory.get('class-1')).toMatchObject({
        duties: [{ name: expect.stringMatching(/Tafeldienst|Board duty/) }],
        current: { assignments: expect.any(Object) },
      }),
    );
  });

  it('offers no change while the duties cannot be read, and reads them again', async () => {
    seatingState.current = { ...seatingState.current, students: [ada, ben] };
    const stored = {
      duties: [{ id: 'board', name: 'Tafeldienst', count: 1 }],
      current: null,
      rounds: [],
    };
    dutyMemory.set('class-1', stored);
    dutyReadFailures.left = 1;

    renderPage(<Duties />);

    expect(
      await screen.findByText(/Dienste nicht geladen|Duties not loaded/),
    ).toBeInTheDocument();
    // No suggestion to add, nothing to hand out: a change on an empty list
    // would replace the stored duties.
    expect(
      screen.queryByRole('button', { name: /Tafeldienst|Board duty/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /^(Dienste verteilen|Hand out duties)$/,
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Erneut versuchen|Try again/ }),
    );

    expect(await screen.findByDisplayValue('Tafeldienst')).toBeInTheDocument();
    expect(dutyMemory.get('class-1')).toBe(stored);
  });

  it('keeps the other suggestions on offer once one is added', async () => {
    seatingState.current = { ...seatingState.current, students: [ada, ben] };
    dutyMemory.set('class-1', {
      duties: [{ id: 'board', name: 'tafeldienst ', count: 1 }],
      current: null,
      rounds: [],
    });

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', { name: /^(Fegedienst|Sweeping)$/ }),
    );

    await vi.waitFor(() =>
      expect(dutyMemory.get('class-1')).toMatchObject({
        duties: [{ id: 'board' }, { name: expect.any(String) }],
      }),
    );
    // A duty already listed, in any case, is no longer offered.
    for (const listed of [
      /^(Tafeldienst|Board duty)$/,
      /^(Fegedienst|Sweeping)$/,
    ]) {
      expect(
        screen.queryByRole('button', { name: listed }),
      ).not.toBeInTheDocument();
    }
    expect(
      screen.getByRole('button', { name: /^(Mülldienst|Bin duty)$/ }),
    ).toBeInTheDocument();
  });

  it('stands someone else in for a student who cannot do it', async () => {
    seatingState.current = {
      ...seatingState.current,
      students: [ada, ben],
    };
    dutyMemory.set('class-1', {
      duties: [{ id: 'board', name: 'Tafeldienst', count: 1 }],
      current: {
        at: '2026-10-11T08:00:00.000Z',
        assignments: { board: ['ada'] },
      },
      rounds: [],
    });

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Ada Lovelace durch jemand anderen ersetzen|Replace Ada Lovelace/,
      }),
    );

    expect(screen.getByText(ben.name)).toBeInTheDocument();
    expect(screen.queryByText(ada.name)).not.toBeInTheDocument();
  });

  it('draws the round again without counting it, or counts it and goes on', async () => {
    seatingState.current = { ...seatingState.current, students: [ada, ben] };
    const current = {
      at: '2026-10-11T08:00:00.000Z',
      assignments: { board: ['ada'] },
    };
    dutyMemory.set('class-1', {
      duties: [{ id: 'board', name: 'Tafeldienst', count: 1 }],
      current,
      rounds: [],
    });

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Neu würfeln|Draw again/ }),
    );
    await vi.waitFor(() =>
      expect(dutyMemory.get('class-1')).toMatchObject({ rounds: [] }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Nächste Runde|Next round/ }),
    );
    await vi.waitFor(() =>
      expect(
        (dutyMemory.get('class-1') as { rounds: unknown[] }).rounds,
      ).toHaveLength(1),
    );
  });

  it('takes a removed duty back, its round included', async () => {
    seatingState.current = { ...seatingState.current, students: [ada, ben] };
    const stored = {
      duties: [{ id: 'board', name: 'Tafeldienst', count: 1 }],
      current: {
        at: '2026-10-11T08:00:00.000Z',
        assignments: { board: ['ada'] },
      },
      rounds: [],
    };
    dutyMemory.set('class-1', stored);

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Tafeldienst entfernen|Remove Tafeldienst/,
      }),
    );

    await vi.waitFor(() =>
      expect(dutyMemory.get('class-1')).toMatchObject({ duties: [] }),
    );
    const [, message, options] = showToast.mock.calls.at(-1)!;
    expect(message).toMatch(/Tafeldienst/);
    act(() => options.action.onClick());

    await vi.waitFor(() => expect(dutyMemory.get('class-1')).toEqual(stored));
    expect(screen.getByText(ada.name)).toBeInTheDocument();
  });
});

// Decision 0045: who is missing today, marked in the projection, gets no duty
// either; the rotation brings them first in a later round by itself.
describe('Dienste verteilen with students missing today', () => {
  afterEach(() => resetAbsences());

  it('hands the duty to who is there and says how many are missing', async () => {
    seatingState.current = { ...seatingState.current, students: [ada, ben] };
    dutyMemory.set('class-1', {
      duties: [{ id: 'board', name: 'Tafeldienst', count: 2 }],
      current: null,
      rounds: [],
    });
    act(() => toggleAbsent('class-1', 'ada'));

    renderPage(<Duties />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^(Dienste verteilen|Hand out duties)$/,
      }),
    );

    await vi.waitFor(() =>
      expect(dutyMemory.get('class-1')).toMatchObject({
        current: { assignments: { board: ['ben'] } },
      }),
    );
    expect(
      screen.getByText(/1 fehlt heute|1 missing today/),
    ).toBeInTheDocument();
  });
});

describe('Dienste verteilen: the rota as a PDF', () => {
  it('hands the round to the PDF export', async () => {
    seatingState.current = {
      ...seatingState.current,
      students: [ada, ben],
    };
    dutyMemory.set('class-1', {
      duties: [{ id: 'bins', name: 'Mülldienst', count: 2 }],
      current: {
        at: '2026-10-11T08:00:00.000Z',
        assignments: { bins: ['ben'] },
      },
      rounds: [],
    });

    renderPage(<Duties />);
    fireEvent.click(await screen.findByRole('button', { name: /^PDF$/ }));

    await vi.waitFor(() =>
      expect(exportDutyRosterToPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          at: '2026-10-11T08:00:00.000Z',
          rows: [{ name: 'Mülldienst', holders: [ben.name], open: 1 }],
        }),
        expect.stringMatching(/_7b$/),
      ),
    );
  });
});

describe('the way back from a tool', () => {
  const renderAt = (entries: string[]) =>
    render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path="/gruppen" element={<Groups />} />
          <Route path="/present" element={<p>Projektion</p>} />
          <Route path="/generator" element={<p>Arbeitsbereich</p>} />
        </Routes>
      </MemoryRouter>,
    );
  const back = () => screen.getByRole('button', { name: /^(Zurück|Back)$/ });

  // "Gruppen bilden" is also a button of the projection's bar.
  it('returns to the projection it was opened from', () => {
    renderAt(['/generator', '/present', '/gruppen']);

    fireEvent.click(back());

    expect(screen.getByText('Projektion')).toBeInTheDocument();
  });

  it('goes to the workspace when it was opened straight from a link', () => {
    renderAt(['/gruppen']);

    fireEvent.click(back());

    expect(screen.getByText('Arbeitsbereich')).toBeInTheDocument();
  });
});
