/** The sky of Night Flight: every owl flies up its own lane, from the treetops to the moon. */
import { L } from '../i18n.ts';
import { BotFace, feathersOf, type Mood } from '../play/faces.tsx';
import { FLIGHT } from '../../core/race.ts';
import './race.css';

export interface Flyer {
  id: string;
  name: string;
  /** which owl (portrait) */
  owl: string;
  /** from 0 (the treetops) to 1 (the moon) */
  at: number;
  mood?: Mood;
  /** the user's own lane, with a star for every solved puzzle */
  you?: boolean;
  /** a flight of the past */
  ghost?: boolean;
  /** stopped after a mistake */
  resting?: boolean;
}

const WINGS = {
  left: 'M42 15C31 1 13-1 1 5c5 3 8 5 9 9-4 0-6 1-8 3 6 2 9 4 11 8-3 0-4 1-5 4 11 4 26 2 34-5Z',
  right: 'M1 15C12 1 30-1 42 5c-5 3-8 5-9 9 4 0 6 1 8 3-6 2-9 4-11 8 3 0 4 1 5 4-11 4-26 2-34-5Z',
};
const TREES = 'M0 60V34l9-13 8 12 7-9 9 14 10-20 11 19 8-10 9 13 10-17 9 15 7-11 11 16 9-22 11 21 8-12 8 13 10-18 10 18 7-10 9 13 10-20 11 20 8-12 9 13 9-17 10 16 8-10 9 12 9-15 9 14 9-12 10 16 9-10V60Z';
/** stars of the background: x, y (%), size (px) */
const STARS = [[6, 12, 2], [14, 34, 1.5], [21, 8, 1.5], [27, 52, 2], [33, 22, 1.5], [39, 68, 1.5], [44, 38, 2], [58, 16, 1.5], [63, 46, 1.5], [69, 28, 2], [74, 62, 1.5], [80, 10, 2], [86, 42, 1.5], [91, 24, 1.5], [95, 58, 2], [10, 66, 1.5], [52, 58, 1.5], [18, 22, 1.5], [88, 72, 1.5]];

function Owl({ f, flying }: { f: Flyer; flying: boolean }) {
  const color = feathersOf(f.owl);
  return (
    <span className={`flyer${flying && !f.resting && f.at < 1 ? ' is-flying' : ''}${f.resting ? ' is-resting' : ''}${f.ghost ? ' is-ghost' : ''}`}>
      {(['left', 'right'] as const).map((side) => (
        <svg key={side} className={`flyer-wing is-${side}`} viewBox="0 0 43 32" aria-hidden>
          <path d={WINGS[side]} fill={color} stroke="#1a1230" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      ))}
      <span className="flyer-face">
        <BotFace bot={{ id: f.owl }} mood={f.resting ? 'worried' : f.at >= 1 ? 'proud' : f.mood} />
      </span>
    </span>
  );
}

/** `message`: big text over the sky (the countdown). */
export function Sky({ flyers, flying, message }: { flyers: Flyer[]; flying: boolean; message?: string }) {
  return (
    <div className={`sky${flyers.length > 5 ? ' is-crowded' : ''}`} role="group" aria-label={L('Η πτήση', 'The flight')}>
      {STARS.map(([x, y, r], i) => (
        <i key={i} className="sky-star" style={{ left: `${x}%`, top: `${y}%`, width: r, height: r, animationDelay: `${(i % 5) * 0.7}s` }} aria-hidden />
      ))}
      <svg className="sky-moon" viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r="46" fill="#fbf0c4" />
        <g fill="#e6d59b">
          <circle cx="34" cy="36" r="8" />
          <circle cx="64" cy="30" r="5" />
          <circle cx="60" cy="62" r="11" />
          <circle cx="30" cy="66" r="5" />
          <circle cx="78" cy="50" r="4" />
        </g>
      </svg>
      <div className="sky-lanes">
        {flyers.map((f) => (
          <div key={f.id} className={`sky-lane${f.you ? ' is-you' : ''}`}>
            {f.you &&
              Array.from({ length: FLIGHT }, (_, i) => (
                <svg key={i} className={`sky-goal${f.at >= (i + 1) / FLIGHT - 1e-6 ? ' is-on' : ''}`} style={{ bottom: `${((i + 1) / FLIGHT) * 100}%` }} viewBox="0 0 24 24" aria-hidden>
                  <path d="m12 2 3 6.6 7.1.8-5.3 4.8 1.5 7.1L12 17.7l-6.3 3.6 1.5-7.1L1.9 9.4 9 8.6Z" />
                </svg>
              ))}
            <span className="sky-owl" style={{ bottom: `${f.at * 100}%` }}>
              <Owl f={f} flying={flying} />
              {f.name && <span className="sky-name">{f.name}</span>}
            </span>
          </div>
        ))}
      </div>
      <svg className="sky-trees" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden>
        <path d={TREES} />
      </svg>
      {message && (
        <div className="sky-count" aria-live="assertive">
          <span key={message}>{message}</span>
        </div>
      )}
    </div>
  );
}
