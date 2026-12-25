/**
 * Portraits of the opponents: owls drawn here (no images), each with its own colours and its own thing, and a face that
 * changes with the game. Leela, Maia and the engine with the user's settings are owls too.
 */
import type { ReactNode } from 'react';
import type { BotSpec } from '../../core/play/bots.ts';

/** How it feels about the game. */
export type Mood = 'calm' | 'think' | 'happy' | 'worried' | 'surprised' | 'proud' | 'sad';

/** What shows on its face after a move, from its own evaluations (centipawns): a sudden change first, then who is better. */
export function feeling(before: number | null, now: number | null): Mood {
  if (now === null) return 'calm';
  if (before !== null && now - before <= -250) return 'surprised';
  return now >= 250 ? 'happy' : now <= -250 ? 'worried' : 'calm';
}

interface Look {
  bg: string;
  feathers: string;
  /** around the eyes, and the belly */
  face: string;
  eyes: string;
  tufts?: 'long' | 'short' | 'down' | 'flame';
  /** heart-shaped face of a barn owl */
  heart?: boolean;
  /** sleepy eyelids by nature */
  sleepy?: boolean;
  stern?: boolean;
  /** behind the head, and in front of everything */
  back?: ReactNode;
  front?: ReactNode;
}

const INK = '#2b1d14';

/** Adjust color darker (amt < 0) or lighter (amt > 0). */
function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  return `#${((ch(n >> 16) << 16) | (ch((n >> 8) & 255) << 8) | ch(n & 255)).toString(16).padStart(6, '0')}`;
}

const star = (x: number, y: number, r: number, fill: string, key?: string) => (
  <path key={key} d={`M${x} ${y - r}l${r * 0.28} ${r * 0.72} ${r * 0.72} ${r * 0.28}-${r * 0.72} ${r * 0.28}-${r * 0.28} ${r * 0.72}-${r * 0.28}-${r * 0.72}-${r * 0.72}-${r * 0.28} ${r * 0.72}-${r * 0.28}Z`} fill={fill} />
);
const leaf = (x: number, y: number, turn: number) => <ellipse key={`${x}-${y}`} cx={x} cy={y} rx="5.2" ry="2.4" transform={`rotate(${turn} ${x} ${y})`} fill="#e3b341" stroke="#a87b17" strokeWidth="0.7" />;

const LOOKS: Record<string, Look> = {
  chick: {
    bg: '#dff1f7', feathers: '#f1cf6b', face: '#fff3cf', eyes: '#4b3a2b', tufts: 'down',
    front: <path d="M25 29l7 6 6-7 6 7 6-7 6 7 6-7 6 7 7-6C73 11 63 4 50 4S27 11 25 29Z" fill="#fffdf6" stroke="#d6c9ac" strokeWidth="1.6" strokeLinejoin="round" />,
  },
  beginner: {
    bg: '#fbe3ee', feathers: '#b8699a', face: '#fbe6ee', eyes: '#7fc4e8', tufts: 'short',
    front: (
      <g>
        <path d="M35 20 31 5l9 7L50 1l10 11 9-7-4 15Q50 25 35 20Z" fill="#f4c542" stroke="#b0800f" strokeWidth="1.5" strokeLinejoin="round" />
        <circle cx="50" cy="15" r="2.4" fill="#d8415f" />
        <path d="M23 41l-5-3M22 46l-6-1M77 41l5-3M78 46l6-1" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      </g>
    ),
  },
  kid: {
    bg: '#fbe9cf', feathers: '#8d5a33', face: '#f3dcb7', eyes: '#f2a93b', tufts: 'short',
    front: (
      <g>
        <path d="M31 77Q50 88 69 77L74 100H26Z" fill="#fff" stroke="#d9cbb8" strokeWidth="1.2" />
        <path d="M35 80v20M45 83v17M55 83v17M65 80v20M28 88h44M27 95h46" stroke="#e0605a" strokeWidth="2.2" opacity="0.75" />
        <circle cx="41" cy="70" r="1.3" fill="#c98b3f" />
        <circle cx="60" cy="72" r="1.1" fill="#c98b3f" />
      </g>
    ),
  },
  knight: {
    bg: '#e8efd2', feathers: '#7f8c48', face: '#eff0d3', eyes: '#f0b429', tufts: 'long',
    front: (
      <g fill="none" strokeLinecap="round">
        <path d="M28 76Q50 90 72 76" stroke="#6d4a2a" strokeWidth="2" />
        <path d="M44.5 84.5C40 97 47 99 50 99s10-2 5.5-14.5" stroke="#aab2ba" strokeWidth="4.5" />
        <path d="M43.7 90v.1M45.5 95v.1M56.3 90v.1M54.5 95v.1" stroke="#5f676f" strokeWidth="1.7" />
      </g>
    ),
  },
  cafe: {
    bg: '#dfe5ea', feathers: '#77706c', face: '#e6dfd6', eyes: '#f08a24', tufts: 'short', stern: true,
    front: (
      <g>
        <path d="M80 27l13-7-4 11 7 5-15-1Z" fill="#b42f2f" />
        <path d="M18 34Q50 15 82 34L80 25Q50 7 20 25Z" fill="#d94141" />
        <path d="M66 63l9-5M69.5 58.5l3 5" stroke="#f2d3b3" strokeWidth="4" strokeLinecap="round" />
      </g>
    ),
  },
  student: {
    bg: '#dcefe2', feathers: '#5b8a6b', face: '#e9f3e6', eyes: '#c58a3d', tufts: 'short',
    front: (
      <g>
        <g fill="none" stroke="#33404a" strokeWidth="2.4">
          <circle cx="35.5" cy="47" r="14.5" />
          <circle cx="64.5" cy="47" r="14.5" />
          <path d="M48 43q2-1.5 4 0" />
        </g>
        <path d="M29 88q10-6 21 0 11-6 21 0v14H29Z" fill="#fffdf5" stroke="#b9ab8d" strokeWidth="1.3" />
        <path d="M50 88v12M34 92q6-2 11 0M34 96q6-2 11 0M55 92q6-2 11 0M55 96q6-2 11 0" stroke="#b9ab8d" strokeWidth="1.3" fill="none" />
      </g>
    ),
  },
  club: {
    bg: '#d8e3f1', feathers: '#5e7391', face: '#e4ebf3', eyes: '#e9b44c', sleepy: true,
    front: (
      <g>
        <path d="M17 71Q50 88 83 71l3 11Q50 101 14 82Z" fill="#c8553d" />
        <path d="M62 83l12-3 3 20H64Z" fill="#b04732" />
        <path d="M27 76l-2 10M38 80l-1 10M50 81.5V92M62 80l1 10M73 76l2 10" stroke="#e58a6f" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    ),
  },
  attacker: { bg: '#ffe2cc', feathers: '#c4492c', face: '#ffdfbf', eyes: '#ffd23f', tufts: 'flame', stern: true },
  wall: {
    bg: '#e2ded8', feathers: '#8b8580', face: '#ece7df', eyes: '#d9822b', tufts: 'short', stern: true, sleepy: true,
    front: (
      <g>
        <path d="M0 78h100v22H0Z" fill="#b5563c" />
        <path d="M0 78h100M0 89h100M14 78v11M38 78v11M62 78v11M86 78v11M2 89v11M26 89v11M50 89v11M74 89v11M98 89v11" stroke="#e9d5c4" strokeWidth="1.8" />
      </g>
    ),
  },
  solid: {
    bg: '#efe6d3', feathers: '#c79a5b', face: '#fffaf0', eyes: '#3b2a1e', heart: true,
    front: (
      <g fill="#fffefb" stroke="#cfc3ae" strokeWidth="0.9">
        {[[25, 78], [32, 82.5], [40.5, 85.5], [50, 86.5], [59.5, 85.5], [68, 82.5], [75, 78]].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="3.9" />
        ))}
      </g>
    ),
  },
  endgame: {
    bg: '#2c3661', feathers: '#6571b3', face: '#d9dcf2', eyes: '#f3d36b', tufts: 'long', sleepy: true,
    back: <g>{[[12, 24, 3.4], [88, 36, 2.6], [9, 52, 2.4], [91, 14, 3]].map(([x, y, r]) => star(x, y, r, '#f8e7a6', `${x}`))}</g>,
    front: <path d="M55 15a8.5 8.5 0 1 0 5 13 7.3 7.3 0 1 1-5-13Z" fill="#f8dd7c" />,
  },
  expert: {
    bg: '#e4dcf6', feathers: '#7a55b4', face: '#ede3fb', eyes: '#35c2b4', tufts: 'long',
    back: <path d="M8 40q10-14 20 0t20 0M92 68q-8 12-18 2" stroke="#b79be6" strokeWidth="3" fill="none" strokeLinecap="round" />,
    front: (
      <g>
        <path d="M47 18l-5 9 7-2-4 10 12-13-7 1 5-7Z" fill="#35c2b4" stroke="#1d8378" strokeWidth="0.9" strokeLinejoin="round" />
        {star(22, 66, 5, '#35c2b4')}
        {star(78, 66, 5, '#35c2b4')}
      </g>
    ),
  },
  hunter: {
    bg: '#d5ece9', feathers: '#2f6f73', face: '#d8efe9', eyes: '#f4a62a', tufts: 'long', stern: true,
    front: (
      <g>
        {[[50, 26], [41, 21.5], [59, 21.5], [22, 90], [78, 90], [33, 95], [67, 95]].map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <ellipse cx={x} cy={y} rx="3.7" ry="2.6" fill="#c9efe2" />
            <circle cx={x} cy={y} r="1.6" fill="#17393c" />
          </g>
        ))}
        <circle cx="64.5" cy="47" r="14" fill="#dff6ff" fillOpacity="0.25" stroke="#d9a520" strokeWidth="2.6" />
        <path d="M77 54q6 12 2 26" stroke="#d9a520" strokeWidth="1.5" fill="none" strokeDasharray="2.5 1.8" />
      </g>
    ),
  },
  master: {
    bg: '#f3dfd6', feathers: '#6b4a3a', face: '#f0ddc9', eyes: '#8fbf5a', tufts: 'long',
    front: (
      <g>
        <path d="M70 32C66 18 74 5 90 2c2 13-3 25-17 31Z" fill="#fffdf8" stroke="#b9a58c" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M67 41Q74 20 88 5M75 20l-3-7M80 14l-1-7M76 22l9-1M81 14l7-1" stroke="#b9a58c" strokeWidth="1.3" fill="none" strokeLinecap="round" />
        <path d="M10 100C10 82 22 73 34 73q16 13 32 0c12 0 24 9 24 27H64L50 85 36 100Z" fill="#8c2a46" />
        <path d="M34 73q16 13 32 0" stroke="#e8c164" strokeWidth="2" fill="none" />
        <circle cx="50" cy="83" r="3.4" fill="#e8c164" stroke="#a87b17" strokeWidth="0.9" />
      </g>
    ),
  },
  oracle: {
    bg: '#e7ecf3', feathers: '#85776a', face: '#f7f2ea', eyes: '#ffd84a',
    front: (
      <g>
        <g fill="#f7f2ea">
          {[[42, 25], [50, 22], [58, 25], [46, 30], [54, 30], [24, 86], [32, 92], [76, 86], [68, 92]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="1.7" />
          ))}
        </g>
        <path d="M16 43Q18 20 45 11M84 43Q82 20 55 11" stroke="#a87b17" strokeWidth="1.5" fill="none" />
        {[[16, 38, 100], [19, 30, 120], [24.5, 22.5, 135], [32, 16.5, 150], [40.5, 12.5, 165], [84, 38, 80], [81, 30, 60], [75.5, 22.5, 45], [68, 16.5, 30], [59.5, 12.5, 15]].map(([x, y, t]) => leaf(x, y, t))}
      </g>
    ),
  },
  full: {
    bg: '#1f2430', feathers: '#5a3a24', face: '#d8b98a', eyes: '#c7ee3a', stern: true,
    back: (
      <g>
        <circle cx="50" cy="48" r="43" fill="#c7ee3a" opacity="0.16" />
        <circle cx="50" cy="48" r="37" fill="#c7ee3a" opacity="0.2" />
      </g>
    ),
    front: (
      <g>
        <path d="M36 19 33 7l8 5.5L50 3l9 9.5L67 7l-3 12Q50 24 36 19Z" fill="#f4c542" stroke="#a87b17" strokeWidth="1.4" strokeLinejoin="round" />
        <g fill="#e9d3ab">
          {[[27, 84], [35, 90], [73, 84], [65, 90], [31, 95], [69, 95]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="1.9" />
          ))}
        </g>
      </g>
    ),
  },
  leela: {
    bg: '#e6defa', feathers: '#9a82d6', face: '#f1ebff', eyes: '#f25fd0', tufts: 'short',
    front: (
      <g stroke="#fff" strokeWidth="1.3" fill="#fff">
        <path d="M38 27 50 19l12 8M50 19v11M38 27l12 3 12-3" fill="none" />
        {[[38, 27], [50, 19], [62, 27], [50, 30]].map(([x, y]) => (
          <circle key={x + y} cx={x} cy={y} r="2.2" />
        ))}
      </g>
    ),
  },
  maia: {
    bg: '#d6efe8', feathers: '#5fae9c', face: '#e8f6f0', eyes: '#ffb627', tufts: 'short',
    front: (
      <g>
        <path d="M22 30C24 13 36 8 50 8s26 5 28 22Q50 20 22 30Z" fill="#3f6fb5" />
        <path d="M22 30q28-10 56 0l12 3Q82 22 50 21T10 33Z" fill="#2f558c" />
      </g>
    ),
  },
  custom: {
    bg: '#e4e7eb', feathers: '#8a929c', face: '#eceff2', eyes: '#7ccf3a', tufts: 'short',
    front: (
      <g>
        <path d="M50 16v14M43 23h14M45 18l10 10M55 18 45 28" stroke="#4d555f" strokeWidth="3" strokeLinecap="round" />
        <circle cx="50" cy="23" r="4.6" fill="#c9d0d8" stroke="#4d555f" strokeWidth="1.6" />
      </g>
    ),
  },
};

const R = 11.5;
/** Part of the eye covered from above, down to `outer` and `inner` (from the middle, up is negative). */
function lid(cx: number, outer: number, inner: number): string {
  const left = cx < 50;
  const [a, b] = left ? [outer, inner] : [inner, outer];
  const at = (y: number) => Math.sqrt(R * R - y * y) + 0.6;
  return `M${cx - at(a)} ${47 + a}A${R + 0.6} ${R + 0.6} 0 0 1 ${cx + at(b)} ${47 + b}Z`;
}

function Eyes({ look, mood }: { look: Look; mood: Mood }) {
  if (mood === 'happy')
    return <path d="M25 50q10.5-13 21 0M54 50q10.5-13 21 0" stroke={INK} strokeWidth="3.6" strokeLinecap="round" fill="none" />;
  const r = mood === 'surprised' ? R + 1.8 : R;
  const pupil = mood === 'surprised' ? 4.2 : mood === 'worried' ? 5 : 6.6;
  const [dx, dy] = mood === 'think' ? [-1.5, 3.2] : mood === 'worried' ? [2.2, 1.5] : mood === 'sad' ? [0, 2.6] : [0, 0];
  // [outer, inner] edge of the eyelids
  const lids: [number, number] | null =
    mood === 'sad' ? [-1, -7] : mood === 'proud' ? [-2.5, -2.5] : mood === 'think' ? [-6, -5] : mood !== 'calm' ? null : look.sleepy ? [-4, look.stern ? -2.5 : -4] : look.stern ? [-9.5, -5] : null;
  return (
    <g className="owl-eyes">
      {[35.5, 64.5].map((x) => (
        <g key={x}>
          <circle cx={x} cy="47" r={r} fill={look.eyes} stroke={INK} strokeWidth="1.5" />
          <circle cx={x + dx} cy={47 + dy} r={pupil} fill="#19110b" />
          <circle cx={x + dx - 2.4} cy={47 + dy - 2.6} r={pupil / 3} fill="#fff" />
          <circle cx={x + dx + 2} cy={47 + dy + 2.4} r="1" fill="#fff" opacity="0.8" />
          {lids && <path d={lid(x, ...lids)} fill={shade(look.feathers, 0.18)} stroke={INK} strokeWidth="1.3" strokeLinejoin="round" />}
        </g>
      ))}
    </g>
  );
}

/** The colour of an owl's feathers. */
export const feathersOf = (id: string): string => (LOOKS[id] ?? LOOKS.custom).feathers;

/** Opponent portrait (fills its container; the container cuts it round). */
export function BotFace({ bot, mood = 'calm' }: { bot: Pick<BotSpec, 'id' | 'kind'>; mood?: Mood }) {
  const f = LOOKS[bot.kind === 'maia' ? 'maia' : bot.id] ?? LOOKS.custom;
  const dark = shade(f.feathers, -0.28);
  const brow = mood === 'surprised' ? 'M25 29q10-8 19-3' : mood === 'worried' || mood === 'sad' ? 'M23 38q9-9 21-9' : mood === 'happy' ? 'M24 35q10-7 20-3' : f.stern ? 'M20 31q13-1 25 8' : 'M22 35q11-7 23-1';
  const open = mood === 'surprised' || mood === 'happy';
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" className={`owl-face is-${mood}`}>
      <rect width="100" height="100" fill={f.bg} />
      {f.back}
      <path d="M10 100C10 78 26 68 50 68s40 10 40 32Z" fill={f.feathers} />
      <path d="M33 100c0-13 7-20 17-20s17 7 17 20Z" fill={f.face} />
      <path d="M41 89q2.5 2.5 5 0M54 89q2.5 2.5 5 0M47.5 95q2.5 2.5 5 0" stroke={dark} strokeWidth="1.6" fill="none" strokeLinecap="round" opacity="0.6" />
      <g className="owl-head">
        {f.tufts === 'flame' && (
          <>
            <path d="M26 32C16 18 30 14 28 2c10 4 11 12 13 14C41 7 47 4 52-3c1 11 10 12 8 20 4-2 5-6 4-11 9 6 13 16 9 27Z" fill="#ef7d1a" />
            <path d="M35 28c-4-7 3-9 3-16 5 3 5 8 7 9 1-5 5-7 6-11 2 7 6 8 5 13 3-1 4-3 3-6 5 3 6 8 4 12Z" fill="#ffd23f" />
          </>
        )}
        {(f.tufts === 'long' || f.tufts === 'short') && (
          <path
            d={f.tufts === 'long' ? 'M22 33 13 8l28 13ZM78 33 87 8 59 21Z' : 'M23 31l-6-15 22 6ZM77 31l6-15-22 6Z'}
            fill={dark}
            stroke={dark}
            strokeWidth="3"
            strokeLinejoin="round"
          />
        )}
        <path d="M50 17c23 0 35 13 35 31S70 77 50 77 15 66 15 48s12-31 35-31Z" fill={f.feathers} />
        {f.heart ? (
          <path d="M50 35C45 23 22 24 20 44c-1 17 17 28 30 31 13-3 31-14 30-31-2-20-25-21-30-9Z" fill={f.face} stroke={dark} strokeWidth="1.6" />
        ) : (
          <>
            <path d="M43 25l3 3 3-3M51 25l3 3 3-3M47 31l3 3 3-3" stroke={dark} strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
            <path d="M35.5 30C46 30 50 38 50 42c0-4 4-12 14.5-12a17 17 0 0 1 0 34C57 64 54 67 50 70c-4-3-7-6-14.5-6a17 17 0 0 1 0-34Z" fill={f.face} />
          </>
        )}
        <Eyes look={f} mood={mood} />
        <path d={brow} stroke={dark} strokeWidth="4" strokeLinecap="round" fill="none" />
        <path d={brow} stroke={dark} strokeWidth="4" strokeLinecap="round" fill="none" transform="matrix(-1 0 0 1 100 0)" />
        {open && <path d="M45.5 62q4.5 11 9 0Z" fill="#a33b2e" stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />}
        <path d={open ? 'M50 53c4 0 6.5 3 6.5 6.5 0 2-3 4-6.5 4s-6.5-2-6.5-4C43.5 56 46 53 50 53Z' : 'M50 53c4 0 6.5 3 6 6.5-.6 4-3.5 8-6 9.5-2.5-1.5-5.4-5.5-6-9.5-.5-3.5 2-6.5 6-6.5Z'} fill="#f0a52b" stroke="#a5670f" strokeWidth="1.2" />
        {(mood === 'happy' || mood === 'proud') && (
          <g fill="#ef7f74" opacity="0.55">
            <ellipse cx="24" cy="60" rx="4.5" ry="2.6" />
            <ellipse cx="76" cy="60" rx="4.5" ry="2.6" />
          </g>
        )}
      </g>
      {f.front}
      {mood === 'worried' && <path d="M83 26c0 5-4.5 8-4.5 11.5a4.5 4.5 0 0 0 9 0C87.5 34 83 31 83 26Z" fill="#5bbcf2" stroke="#2a83ba" strokeWidth="1" />}
      {mood === 'sad' && <path d="M27 57c0 4-3.5 6.5-3.5 9.5a3.5 3.5 0 0 0 7 0C30.5 63.5 27 61 27 57Z" fill="#5bbcf2" stroke="#2a83ba" strokeWidth="1" />}
    </svg>
  );
}
