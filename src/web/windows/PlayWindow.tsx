/**
 * "Play" tab: Friend (a game with a person, via link or Friends), Bots, Tournaments (private, on real boards) and
 * Minigames, in the navigation row of "Improve" (same classes, so the board fits below it the same way). Each category
 * mounts the first time it is shown and then stays mounted, so a game in one keeps going while another is open.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bot, Gamepad2, Trophy, Users } from 'lucide-react';
import { L } from '../i18n.ts';
import { useApp } from '../store.ts';
import { setUiLater } from '../tactics/store.ts';
import { PLAY_CATS, playCatOf, type PlayCat } from '../uiPrefs.ts';
import { gameInProgress } from '../social/social.ts';
import { BotsWindow } from './BotsWindow.tsx';
import { FriendWindow, hasSavedRoom } from './FriendWindow.tsx';
import { MinigamesWindow } from './MinigamesWindow.tsx';
import { TournamentCrumb, TournamentsWindow } from '../tournament/TournamentsWindow.tsx';
import '../tactics/improve.css';

const ICONS = { match: Users, bots: Bot, tournaments: Trophy, minigames: Gamepad2 };
const NAMES: Record<PlayCat, () => string> = {
  match: () => L('Φίλος', 'Friend'),
  bots: () => L('Bots', 'Bots'),
  tournaments: () => L('Τουρνουά', 'Tournaments'),
  minigames: () => L('Minigames', 'Minigames'),
};

export function PlayWindow({ active }: { active: boolean }) {
  const saved = useApp((s) => playCatOf(s.settings?.ui as Record<string, unknown> | undefined));
  const chosen = useApp((s) => s.playCat);
  const visited = useRef(new Set<PlayCat>());
  const wasActive = useRef(false);
  /** place in the row for the breadcrumb of an open minigame */
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  let cat = chosen ?? saved;
  // a match in progress always opens Friend, whatever was shown last (before Friend has ever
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
          {PLAY_CATS.map((c) => {
            const Icon = ICONS[c];
            return (
              <button key={c} type="button" role="tab" aria-selected={c === cat} aria-label={NAMES[c]()} onClick={() => c !== cat && useApp.setState({ playCat: c })}>
                <Icon aria-hidden />
                <span className="imp-lbl">{NAMES[c]()}</span>
              </button>
            );
          })}
        </div>
        {cat === 'tournaments' && <TournamentCrumb />}
        {cat === 'minigames' && <div className="imp-slot" ref={setSlot} />}
      </nav>
      <div className="improve-body">
        {PLAY_CATS.filter((c) => visited.current.has(c)).map((c) => (
          <div key={c} className={`improve-page${c === cat ? ' on' : ''}`} role="tabpanel" aria-label={NAMES[c]()}>
            {c === 'match' && <FriendWindow active={active && c === cat} />}
            {c === 'bots' && <BotsWindow active={active && c === cat} />}
            {c === 'tournaments' && <TournamentsWindow />}
            {c === 'minigames' && <MinigamesWindow active={active && c === cat} slot={slot} />}
          </div>
        ))}
      </div>
    </div>
  );
}
