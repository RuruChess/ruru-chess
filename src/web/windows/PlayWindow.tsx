/**
 * "Play" tab: Match (a game with a friend, via link or Friends), Tournaments (private, on real boards) and Bots, in
 * the navigation row of "Improve" (same classes, so the board fits below it the same way). Each category mounts the
 * first time it is shown and then stays mounted, so a game in one keeps going while the other is open.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Bot, Trophy, Users } from 'lucide-react';
import { L } from '../i18n.ts';
import { useApp } from '../store.ts';
import { setUiLater } from '../tactics/store.ts';
import { playCatOf, type PlayCat } from '../uiPrefs.ts';
import { gameInProgress } from '../social/social.ts';
import { BotsWindow } from './BotsWindow.tsx';
import { FriendWindow, hasSavedRoom } from './FriendWindow.tsx';
import { TournamentCrumb, TournamentsWindow } from '../tournament/TournamentsWindow.tsx';
import '../tactics/improve.css';

const CATS: readonly PlayCat[] = ['match', 'tournaments', 'bots'];
const ICONS = { match: Users, tournaments: Trophy, bots: Bot };
const catName = (c: PlayCat) => (c === 'match' ? L('Ματς', 'Match') : c === 'tournaments' ? L('Τουρνουά', 'Tournaments') : L('Bots', 'Bots'));

export function PlayWindow({ active }: { active: boolean }) {
  const saved = useApp((s) => playCatOf(s.settings?.ui as Record<string, unknown> | undefined));
  const chosen = useApp((s) => s.playCat);
  const visited = useRef(new Set<PlayCat>());
  const wasActive = useRef(false);
  let cat = chosen ?? saved;
  // a match in progress always opens Match, whatever was shown last (before Match has ever
  // mounted, its remembered room is the only sign of one)
  if (active && !wasActive.current && cat !== 'match' && (gameInProgress() || (!visited.current.has('match') && hasSavedRoom()))) cat = 'match';
  visited.current.add(cat);

  useLayoutEffect(() => {
    wasActive.current = active;
    if (cat !== chosen) useApp.setState({ playCat: cat });
  });
  // remember the last category for the next start
  useEffect(() => {
    if (chosen && chosen !== saved) setUiLater({ playCat: chosen });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen]);

  return (
    <div className="improve">
      <nav className="imp-nav" aria-label={L('Παίξε', 'Play')}>
        <div className="kb-sgc imp-sections" role="tablist" aria-label={L('Παίξε', 'Play')}>
          {CATS.map((c) => {
            const Icon = ICONS[c];
            return (
              <button key={c} type="button" role="tab" aria-selected={c === cat} aria-label={catName(c)} onClick={() => c !== cat && useApp.setState({ playCat: c })}>
                <Icon aria-hidden />
                <span className="imp-lbl">{catName(c)}</span>
              </button>
            );
          })}
        </div>
        {cat === 'tournaments' && <TournamentCrumb />}
      </nav>
      <div className="improve-body">
        {CATS.filter((c) => visited.current.has(c)).map((c) => (
          <div key={c} className={`improve-page${c === cat ? ' on' : ''}`} role="tabpanel" aria-label={catName(c)}>
            {c === 'match' ? <FriendWindow active={active && c === cat} /> : c === 'tournaments' ? <TournamentsWindow /> : <BotsWindow active={active && c === cat} />}
          </div>
        ))}
      </div>
    </div>
  );
}
