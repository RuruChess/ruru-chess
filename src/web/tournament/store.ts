/**
 * Private tournaments in the "Play" tab: the list, the classes and the page shown (home, "New tournament", one
 * tournament). Everything comes from the local server (src/server/tournaments.ts), which announces each change.
 */
import { create } from 'zustand';
import { api, ApiError, onServerEvent, onServerOpen } from '../api.ts';
import type { ClassEntry, TournamentDoc, TournamentListItem } from '../../core/tournament/doc.ts';

export type TourPage = { page: 'home' } | { page: 'new' } | { page: 'open'; id: string };

export interface ClassList {
  rev: number;
  classes: ClassEntry[];
}

export type OpenDoc = TournamentDoc & { id: string; fromBak: boolean };

interface TourState {
  page: TourPage;
  /** null until loaded */
  list: TournamentListItem[] | null;
  /** 'broken': the classes file and its copy do not read */
  classes: ClassList | 'broken' | null;
}

export const useTour = create<TourState>(() => ({ page: { page: 'home' }, list: null, classes: null }));

export const goTo = (page: TourPage) => useTour.setState({ page });

export async function loadList(): Promise<void> {
  const r = await api.get<{ tournaments: TournamentListItem[] }>('/api/tournaments');
  useTour.setState({ list: r.tournaments });
}

export async function loadClasses(): Promise<void> {
  try {
    useTour.setState({ classes: await api.get<ClassList>('/api/classes') });
  } catch (e) {
    if (e instanceof ApiError && e.message === 'BROKEN') useTour.setState({ classes: 'broken' });
    else throw e;
  }
}

let watching = false;
/** Loads the list and the classes, and keeps them current while the app runs. */
export function watchTournaments(): void {
  if (watching) return;
  watching = true;
  const reload = () => {
    void loadList().catch(() => undefined);
    void loadClasses().catch(() => undefined);
  };
  onServerEvent('tournaments', () => void loadList().catch(() => undefined));
  onServerEvent('classes', () => void loadClasses().catch(() => undefined));
  onServerOpen(reload);
  reload();
}

/** Adds (no id), changes or deletes a class on the revision the window has; REV when another window changed it. */
export async function saveClass(rev: number, id: string | null, entry: { name: string; kids: string[] } | null): Promise<ClassList> {
  const out =
    entry === null
      ? await api.del<ClassList>(`/api/classes/${id}`, { rev })
      : id === null
        ? await api.post<ClassList>('/api/classes', { rev, ...entry })
        : await api.put<ClassList>(`/api/classes/${id}`, { rev, ...entry });
  useTour.setState({ classes: out });
  return out;
}
