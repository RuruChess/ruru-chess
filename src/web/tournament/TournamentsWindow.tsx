/**
 * "Tournaments" category of the "Play" tab: private tournaments on real boards, kept on this computer. Home (list and
 * classes), "New tournament" and one tournament. The breadcrumb sits in the category bar (TournamentCrumb).
 */
import { useEffect, useState } from 'react';
import { ChevronRight, History, TriangleAlert } from 'lucide-react';
import { progress } from '../../core/tournament/progress.ts';
import { api, onServerEvent } from '../api.ts';
import { L } from '../i18n.ts';
import { Home } from './Home.tsx';
import { NewTournament } from './NewTournament.tsx';
import { goTo, useTour, watchTournaments, type OpenDoc } from './store.ts';
import { clockText, errorText, formatName, playersText, progressText } from './texts.ts';
import './tournament.css';

/** One tournament: its header. The rounds, standings and players come with the next pages. */
function TournamentPage({ id }: { id: string }) {
  const [doc, setDoc] = useState<OpenDoc | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = () =>
      api.get<OpenDoc>(`/api/tournaments/${id}`).then(
        (d) => live && (setDoc(d), setError('')),
        (e: unknown) => live && setError(errorText(e)),
      );
    void load();
    const off = onServerEvent('tournaments', (m: { id: string }) => m.id === id && void load());
    return () => {
      live = false;
      off();
    };
  }, [id]);
  if (error || !doc) {
    return (
      <div className="kb-page tour-page">
        {error && (
          <div className="kb-callout danger">
            <TriangleAlert size={16} aria-hidden />
            <span>{error}</span>
          </div>
        )}
      </div>
    );
  }
  const s = doc.state;
  const p = progress(s);
  const names = new Map(s.players.map((x) => [x.id, x.name]));
  const listed = p.kind === 'done' ? { kind: 'done' as const, first: p.first.map((x) => names.get(x) ?? '') } : p;
  return (
    <div className="kb-page tour-page wide">
      <header className="tour-head tight">
        <div>
          <h1 className="kb-title">{s.name}</h1>
          <div className="tour-hpills">
            <span className="kb-pill plain">{formatName(s.format)}</span>
            <span className="kb-pill plain">{playersText(s.players.length)}</span>
            <span className="kb-pill plain">{clockText(doc.meta.clock)}</span>
            <span className={`kb-pill${listed.kind === 'done' ? ' ok' : ''}`}>{progressText(s.format, listed)}</span>
          </div>
        </div>
      </header>
      {doc.fromBak && (
        <div className="kb-callout warn">
          <History size={16} aria-hidden />
          <span>{L('Άνοιξε από αντίγραφο ασφαλείας. Έλεγξε το τελευταίο αποτέλεσμα που πέρασες.', 'Opened from a backup copy. Check the last result you entered.')}</span>
        </div>
      )}
    </div>
  );
}

export function TournamentsWindow() {
  const page = useTour((s) => s.page);
  useEffect(() => watchTournaments(), []);
  return (
    <div className="kb-wrap tour">
      {page.page === 'home' && <Home />}
      {page.page === 'new' && <NewTournament />}
      {page.page === 'open' && <TournamentPage key={page.id} id={page.id} />}
    </div>
  );
}

/** "Tournaments > New tournament" or "Tournaments > name", in the category bar. */
export function TournamentCrumb() {
  const page = useTour((s) => s.page);
  const list = useTour((s) => s.list);
  if (page.page === 'home') return null;
  const item = page.page === 'open' ? list?.find((t) => t.id === page.id) : undefined;
  const here = page.page === 'new' ? L('Νέο τουρνουά', 'New tournament') : item && !item.broken ? item.name : '';
  return (
    <nav className="tour-crumb" aria-label={L('Διαδρομή', 'Breadcrumb')}>
      <span className="tour-vr" aria-hidden />
      <button type="button" className="kb-link" onClick={() => goTo({ page: 'home' })}>
        {L('Τουρνουά', 'Tournaments')}
      </button>
      <ChevronRight size={14} aria-hidden />
      <b>{here}</b>
    </nav>
  );
}
