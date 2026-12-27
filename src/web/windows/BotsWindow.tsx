/**
 * "Bots" in the "Play" tab: the owls on a path (from a chick up to the full-strength engine) and other opponents, options
 * (color, clock, hints), and the bot game inline in the tab; post-game analysis, rematch, or next opponent.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, ArrowRight, Check, EyeOff, FlipVertical2, Mic, RotateCcw, Settings as SettingsIcon, SlidersHorizontal, Swords, Trophy } from 'lucide-react';
import { Tag } from '../components/ui/Chip.tsx';
import { Segmented } from '../components/ui/Segmented.tsx';
import { Switch } from '../components/ui/Switch.tsx';
import { api, onServerEvent } from '../api.ts';
import type { MoveEarsStatus } from '../../core/assistant/types.ts';
import { L } from '../i18n.ts';
import { newTabId, useApp } from '../store.ts';
import { useAssistantStore } from '../assistant/store.ts';
import { setUiLater } from '../tactics/store.ts';
import { addOutcome, type BotRecord, type BotSpec } from '../../core/play/bots.ts';
import { LEELA_BOT, OWLS, customBot, maiaBot, nextRival, owl } from '../../core/play/owls.ts';
import { useLc0 } from '../play/lc0.ts';
import { useMaia2 } from '../play/maia2.ts';
import { Lc0Install } from '../components/Lc0Install.tsx';
import { Maia2Install } from '../components/Maia2Install.tsx';
import { NO_HINTS, type BlindfoldMode, type PlayHints, type PlaySettings } from '../play/session.ts';
import { unlockSpeech } from '../speech.ts';
import { SpeechVoiceSelect } from './voiceMoves.tsx';
import { VoiceCalibrationDialog } from './VoiceCalibration.tsx';
import { BotAvatar, PlayGame, count, eloTag, t2 } from '../play/PlayGame.tsx';
import type { Mood } from '../play/faces.tsx';
import '../tactics/tactics.css';
import '../play/play.css';

/** Time controls for bullet / blitz / rapid / classical (minutes + increment seconds). */
const TIME_CONTROLS = ['1+0', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0'];

/** Elo bounds when not reported by the engine (Stockfish: 1320-3190). */
const ELO_RANGE = { min: 1320, max: 3190 };

/** Settings and results persisted by the tab (in `ui.bots`). */
interface Remembered {
  bot?: string;
  color?: 'white' | 'black' | 'random';
  tc?: string;
  hints?: PlayHints;
  blindfold?: BlindfoldMode;
  speakMoves?: boolean;
  confirmOwnMove?: boolean;
  humanPlay?: boolean;
  customElo?: number;
  customMode?: 'elo' | 'level';
  customLevel?: number;
  stats?: Record<string, BotRecord>;
}

function remembered(): Remembered {
  return (((useApp.getState().settings?.ui as Record<string, unknown> | undefined)?.bots ?? {}) as Remembered) || {};
}

/** The engine at the user's own strength. The number of positions that goes with a strength is Stockfish's: any other engine gets time. */
const engineBot = (strength: { elo?: number; skill?: number }, engine = ''): BotSpec => ({ ...customBot(strength), ...(/stockfish/i.test(engine) ? {} : { movetime: 800 }) });

export function BotsWindow({ active, blindfoldPreset = false }: { active: boolean; blindfoldPreset?: boolean }) {
  const [game, setGame] = useState<{ s: PlaySettings; startFen?: string; seq: number } | null>(null);
  const seq = useRef(0);
  const settings = useApp((st) => st.settings);
  const lc0 = useLc0();
  const pendingBotGame = useAssistantStore((st) => st.pendingBotGame);
  const setPendingBotGame = useAssistantStore((st) => st.setPendingBotGame);
  const start = (s: PlaySettings, startFen?: string) => setGame({ s, startFen, seq: ++seq.current });

  // Launch bot games triggered by Ruru Assistant (only in the main Play -> Bots tab)
  useEffect(() => {
    if (blindfoldPreset || !pendingBotGame) return;
    const engines = (settings?.engines ?? []).filter((e) => !e.human);
    if (!engines.length) return;
    const req = pendingBotGame;
    setPendingBotGame(null);
    const engineId = settings?.defaultEngine && engines.some((e) => e.id === settings.defaultEngine) ? settings.defaultEngine : engines[0].id;
    const maiaMatch = /^maia-(\d+)$/.exec(req.botId);
    const maiaLevels = (lc0?.maia ?? []).map((m) => m.elo);
    let bot: BotSpec;
    if (req.botId === 'custom') {
      bot = engineBot({ elo: Math.max(1320, Math.min(3190, req.elo ?? 1600)) }, engines.find((e) => e.id === engineId)?.name);
    } else if (req.botId === 'leela' && lc0?.leela) {
      bot = LEELA_BOT;
    } else if (maiaMatch && maiaLevels.includes(Number(maiaMatch[1]))) {
      bot = maiaBot(Number(maiaMatch[1]));
    } else {
      bot = OWLS.find((b) => b.id === req.botId) ?? owl('club');
    }
    const rawColor = req.color ?? 'white';
    const finalColor: 'white' | 'black' = rawColor === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : rawColor;
    const clock = req.tc && req.tc.includes('+') ? { base: Number(req.tc.split('+')[0]) * 60, inc: Number(req.tc.split('+')[1]) } : null;
    const mappedBlind: BlindfoldMode | undefined =
      req.blindfold === 'empty'
        ? 'board'
        : req.blindfold === 'none'
          ? 'full'
          : req.blindfold === 'off'
            ? 'off'
            : undefined;
    start(
      {
        color: finalColor,
        bot,
        engineId: bot.id === 'custom' ? engineId : bot.kind === 'leela' ? (lc0?.leela ?? '') : '',
        clock,
        hints: NO_HINTS,
        humanPlay: req.humanPlay ?? remembered().humanPlay !== false,
        ...(mappedBlind ? { blindfold: mappedBlind } : {}),
      },
      req.fen,
    );
  }, [pendingBotGame, settings, lc0, setPendingBotGame]);

  return (
    <div className="tx bots">
      {game ? (
        <BotGame key={game.seq} s={game.s} startFen={game.startFen} active={active} onLobby={() => setGame(null)} onStart={(next) => start(next, game.startFen)} />
      ) : (
        <Lobby blindfoldPreset={blindfoldPreset} onStart={(next) => start(next)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// opponent selection

/** Height of one stop of the path (px), and where the middle of the face is in it. */
const STOP = 148;
const FACE = 46;

/** The owls on a winding path, from the chick to the engine without limits; any of them can be played at any time. */
function OwlPath({ stats, chosen, onPick, onPlay }: { stats: Record<string, BotRecord>; chosen: string; onPick: (id: string) => void; onPlay: (b: BotSpec) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  useLayoutEffect(() => {
    const el = box.current!;
    // (no width while the page is hidden: keep what it was)
    const ro = new ResizeObserver(() => el.clientWidth && setCols(Math.max(2, Math.min(4, Math.floor(el.clientWidth / 140)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const next = nextRival(stats);
  // one row to the right, the next one back to the left
  const at = (i: number) => {
    const row = Math.floor(i / cols);
    return { row, col: row % 2 ? cols - 1 - (i % cols) : i % cols };
  };
  const line = (to: number) =>
    OWLS.slice(0, to + 1)
      .map((_, i) => {
        const { row, col } = at(i);
        const [x, y] = [col * 100 + 50, row * STOP + FACE];
        if (i === 0 || i % cols) return `${i ? 'L' : 'M'}${x} ${y}`;
        const out = x + (col ? 47 : -47);
        return `C${out} ${y - STOP} ${out} ${y} ${x} ${y}`;
      })
      .join('');
  const rows = Math.ceil(OWLS.length / cols);
  return (
    <div className="owl-path" ref={box} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: STOP }}>
      <svg className="owl-road" viewBox={`0 0 ${cols * 100} ${rows * STOP}`} preserveAspectRatio="none" aria-hidden>
        <path d={line(OWLS.length - 1)} />
        <path className="is-done" d={line(next ? OWLS.indexOf(next) : OWLS.length - 1)} />
      </svg>
      {OWLS.map((b, i) => {
        const r = stats[b.id];
        const beaten = (r?.w ?? 0) > 0;
        const { row, col } = at(i);
        return (
          <button
            key={b.id}
            type="button"
            className={`owl-stop${b.id === chosen ? ' is-sel' : ''}${beaten ? ' is-beaten' : ''}${b === next ? ' is-next' : ''}`}
            style={{ gridRow: row + 1, gridColumn: col + 1 }}
            aria-pressed={b.id === chosen}
            title={t2(b.blurb)}
            onClick={() => onPick(b.id)}
            onDoubleClick={() => onPlay(b)}
          >
            <span className="owl-stop-face">
              <BotAvatar bot={b} mood={beaten ? 'happy' : r ? 'proud' : 'calm'} />
              {beaten && (
                <span className="owl-stop-won" role="img" aria-label={L('Τον έχεις νικήσει', 'Beaten')}>
                  <Check size={13} strokeWidth={3.2} aria-hidden />
                </span>
              )}
              {b === next && <span className="owl-stop-next">{L('Επόμενος', 'Next')}</span>}
            </span>
            <span className="owl-stop-name">{t2(b.name)}</span>
            <span className="owl-stop-elo tnum">{eloTag(b)}</span>
          </button>
        );
      })}
    </div>
  );
}

function Lobby({ blindfoldPreset = false, onStart }: { blindfoldPreset?: boolean; onStart: (s: PlaySettings) => void }) {
  const settings = useApp((s) => s.settings);
  const openTab = useApp((s) => s.openTab);
  const mem = ((settings?.ui as Record<string, unknown> | undefined)?.bots ?? {}) as Remembered;
  const speechVoice = typeof (settings?.ui as Record<string, unknown> | undefined)?.voiceSpeechVoice === 'string'
    ? ((settings?.ui as Record<string, unknown>).voiceSpeechVoice as string)
    : '';
  const stats = mem.stats ?? {};
  const engines = (settings?.engines ?? []).filter((e) => !e.human);
  // the last opponent again, but once an owl is beaten the next one
  const [botId, setBotId] = useState(() => (mem.bot && !(OWLS.some((b) => b.id === mem.bot) && stats[mem.bot]?.w) ? mem.bot : (nextRival(stats)?.id ?? 'full')));
  const [engineId, setEngineId] = useState(settings?.defaultEngine && engines.some((e) => e.id === settings.defaultEngine) ? settings.defaultEngine : (engines[0]?.id ?? ''));
  const [color, setColor] = useState<'white' | 'black' | 'random'>(mem.color ?? 'white');
  const [tc, setTc] = useState(mem.tc ?? '');
  const [hints, setHints] = useState<PlayHints>(mem.hints ?? NO_HINTS);
  const [blindfold, setBlindfold] = useState<BlindfoldMode>(() =>
    blindfoldPreset ? (mem.blindfold && mem.blindfold !== 'off' ? mem.blindfold : 'board') : (mem.blindfold ?? 'off'),
  );
  const [speakMoves, setSpeakMoves] = useState<boolean>(() =>
    blindfoldPreset
      ? true
      : mem.blindfold && mem.blindfold !== 'off'
        ? mem.speakMoves !== false
        : (mem.speakMoves ?? (settings?.ui as Record<string, unknown> | undefined)?.voiceSpeakOpponent === true),
  );
  const [confirmOwnMove, setConfirmOwnMove] = useState<boolean>(mem.confirmOwnMove === true);
  const [ears, setEars] = useState<MoveEarsStatus | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  useEffect(() => {
    if (!blindfoldPreset) return;
    const refresh = () => {
      void api
        .get<MoveEarsStatus>('/api/assistant/moves')
        .then(setEars)
        .catch(() => {});
    };
    refresh();
    return onServerEvent('scanPack', refresh);
  }, [blindfoldPreset]);
  const [humanPlay, setHumanPlay] = useState<boolean>(mem.humanPlay !== false);
  const [customMode, setCustomMode] = useState<'elo' | 'level'>(mem.customMode ?? 'elo');
  const [customElo, setCustomElo] = useState(mem.customElo ?? 1600);
  const [customLevel, setCustomLevel] = useState(mem.customLevel ?? 8);
  /** engine UCI_Elo bounds (null: Elo not supported; undefined: no response yet) */
  const [eloRange, setEloRange] = useState<{ min: number; max: number } | null | undefined>(undefined);

  useEffect(() => {
    if (!engineId || botId !== 'custom') return;
    let alive = true;
    api
      .get<{ options?: Array<{ name: string; min?: number; max?: number }> }>(`/api/engines/${encodeURIComponent(engineId)}/options`)
      .then((r) => {
        if (!alive) return;
        const o = r.options?.find((x) => x.name === 'UCI_Elo');
        const limit = r.options?.some((x) => x.name === 'UCI_LimitStrength');
        setEloRange(o && limit ? { min: o.min ?? ELO_RANGE.min, max: o.max ?? ELO_RANGE.max } : null);
      })
      .catch(() => alive && setEloRange(ELO_RANGE));
    return () => {
      alive = false;
    };
  }, [engineId, botId]);

  const range = eloRange ?? ELO_RANGE;
  const eloValue = Math.max(range.min, Math.min(range.max, customElo));
  const useElo = customMode === 'elo' && eloRange !== null;
  const custom = engineBot(useElo ? { elo: eloValue } : { skill: customLevel }, engines.find((e) => e.id === engineId)?.name);
  const lc0 = useLc0();
  const maia2 = useMaia2();
  const prevMaia2Installed = useRef<boolean | null>(null);
  useEffect(() => {
    if (maia2 === null) return;
    if (prevMaia2Installed.current === false && maia2.installed) {
      setHumanPlay(true);
      setUiLater({ bots: { ...remembered(), humanPlay: true } });
    }
    prevMaia2Installed.current = maia2.installed;
  }, [maia2?.installed]);

  const toggleHumanPlay = (on: boolean) => {
    setHumanPlay(on);
    setUiLater({ bots: { ...remembered(), humanPlay: on } });
  };
  const maiaLevels = (lc0?.maia ?? []).map((m) => m.elo).sort((a, b) => a - b);
  const hasLeela = Boolean(lc0?.leela);
  const maiaElo = /^maia-(\d+)$/.exec(botId)?.[1];
  const chosen =
    botId === 'custom'
      ? custom
      : botId === 'leela' && hasLeela
        ? LEELA_BOT
        : maiaElo && maiaLevels.includes(Number(maiaElo))
          ? maiaBot(Number(maiaElo))
          : (OWLS.find((b) => b.id === botId) ?? OWLS[0]);
  const clock = tc ? { base: Number(tc.split('+')[0]) * 60, inc: Number(tc.split('+')[1]) } : null;
  const beaten = OWLS.filter((b) => (stats[b.id]?.w ?? 0) > 0).length;
  const noEngine = !engines.length;

  const start = (bot = chosen) => {
    if (noEngine) return;
    unlockSpeech();
    const finalColor = color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : color;
    const finalHints = blindfold !== 'off' ? NO_HINTS : hints;
    const finalSpeak = blindfold !== 'off' ? speakMoves !== false : speakMoves;
    setUiLater({ bots: { ...remembered(), bot: bot.id, color, tc, hints, blindfold, speakMoves: finalSpeak, confirmOwnMove, humanPlay, customElo, customMode, customLevel } satisfies Remembered });
    onStart({ color: finalColor, bot, engineId: bot.id === 'custom' ? engineId : bot.kind === 'leela' ? (lc0?.leela ?? '') : '', clock, hints: finalHints, blindfold, speakMoves: finalSpeak, confirmOwnMove, humanPlay });
  };

  const rec = stats[chosen.id];
  const recText = (r: BotRecord) =>
    [count(r.w, ['νίκη', 'νίκες'], ['win', 'wins']), count(r.d, ['ισοπαλία', 'ισοπαλίες'], ['draw', 'draws']), count(r.l, ['ήττα', 'ήττες'], ['loss', 'losses'])].join(' · ');
  const other = (b: BotSpec, name: string, text: string) => (
    <button type="button" className={`bot-card${chosen.id === b.id ? ' is-sel' : ''}`} aria-pressed={chosen.id === b.id} onClick={() => setBotId(b.id)} onDoubleClick={() => start(b)}>
      <BotAvatar bot={b} />
      <span className="bot-txt">
        <span className="bot-name">{name}</span>
        <span className="bot-blurb">{text}</span>
      </span>
    </button>
  );

  return (
    <div className="bots-lobby owl-lobby">
      <div className="bots-list">
        <header className="owl-head">
          <h1 className="kb-title" data-guide={blindfoldPreset ? undefined : 'bots'}>
            {blindfoldPreset ? (
              <>
                <EyeOff className="ic" aria-hidden style={{ verticalAlign: '-3px', marginRight: 8 }} />
                {L('Τυφλό Σκάκι', 'Blindfold Chess')}
              </>
            ) : (
              L('Νίκησε τις κουκουβάγιες', 'Beat the owls')
            )}
          </h1>
          <span className="owl-score tnum" title={L('Κουκουβάγιες που νίκησες', 'Owls you have beaten')}>
            <Trophy className="ic ic-sm" aria-hidden />
            {beaten}/{OWLS.length}
          </span>
        </header>
        <OwlPath stats={stats} chosen={chosen.id} onPick={setBotId} onPlay={start} />
        <Maia2Install variant="tx" compact enabled={humanPlay} onToggle={toggleHumanPlay} />
        <h2 className="bots-sub">{L('Κι άλλοι αντίπαλοι', 'More opponents')}</h2>
        <div className="bot-grid">
          {hasLeela && other(LEELA_BOT, t2(LEELA_BOT.name), t2(LEELA_BOT.blurb))}
          {maiaLevels.length > 0 && (
            <div className={`bot-card maia-card${chosen.kind === 'maia' ? ' is-sel' : ''}`}>
              <BotAvatar bot={maiaBot(maiaLevels[0])} />
              <span className="bot-txt">
                <span className="bot-name">{L('Maia: σαν άνθρωπος', 'Maia: like a human')}</span>
                <span className="maia-chips" role="group" aria-label={L('Elo της Maia', 'Maia rating')}>
                  {maiaLevels.map((elo) => (
                    <button key={elo} type="button" className={`chip tnum${chosen.id === `maia-${elo}` ? ' is-on' : ''}`} aria-pressed={chosen.id === `maia-${elo}`} onClick={() => setBotId(`maia-${elo}`)}>
                      {elo}
                    </button>
                  ))}
                </span>
              </span>
            </div>
          )}
          {other(custom, t2(custom.name), t2(custom.blurb))}
        </div>
        {!(hasLeela || maiaLevels.length) && <Lc0Install variant="tx" compact />}
      </div>

      <aside className="bots-setup" aria-label={L('Ρυθμίσεις της παρτίδας', 'Game settings')}>
        <Opponent bot={chosen} />
        {chosen.id !== 'custom' && <div className="bot-say">{t2(chosen.says.hi)}</div>}

        {chosen.id === 'custom' && (
          <div className="play-custom">
            {engines.length > 1 && (
              <label className="field">
                <span className="field-label">{L('Μηχανή', 'Engine')}</span>
                <select className="select" value={engineId} onChange={(e) => setEngineId(e.target.value)}>
                  {engines.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Segmented
              label={L('Δύναμη', 'Strength')}
              value={useElo ? 'elo' : 'level'}
              onChange={(v) => setCustomMode(v)}
              options={[
                { value: 'elo', label: 'Elo', title: eloRange === null ? L('Η μηχανή δεν υποστηρίζει Elo', 'The engine does not support Elo') : undefined },
                { value: 'level', label: L('Επίπεδο 0–20', 'Level 0–20') },
              ]}
            />
            {useElo ? (
              <label className="field">
                <span className="field-label tnum">Elo: {eloValue}</span>
                <input type="range" min={range.min} max={range.max} step={10} value={eloValue} onChange={(e) => setCustomElo(Number(e.target.value))} />
              </label>
            ) : (
              <label className="field">
                <span className="field-label tnum">
                  {L('Επίπεδο', 'Level')}: {customLevel}/20
                </span>
                <input type="range" min={0} max={20} value={customLevel} onChange={(e) => setCustomLevel(Number(e.target.value))} />
              </label>
            )}
          </div>
        )}

        <div className="play-opt">
          <span className="field-label">{L('Παίζω με', 'I play')}</span>
          <Segmented
            label={L('Παίζω με', 'I play')}
            value={color}
            onChange={setColor}
            options={[
              { value: 'white', label: L('Λευκά', 'White') },
              { value: 'black', label: L('Μαύρα', 'Black') },
              { value: 'random', label: L('Τυχαία', 'Random') },
            ]}
          />
        </div>
        <label className="play-opt">
          <span className="field-label">{L('Ρολόι', 'Clock')}</span>
          <select className="select" value={tc} onChange={(e) => setTc(e.target.value)}>
            <option value="">{L('Χωρίς ρολόι', 'No clock')}</option>
            {TIME_CONTROLS.map((t) => {
              const m = Number(t.split('+')[0]);
              return (
                <option key={t} value={t}>
                  {t.replace('+', ' + ')} {m < 3 ? '(bullet)' : m < 10 ? '(blitz)' : '(rapid)'}
                </option>
              );
            })}
          </select>
        </label>
        <div className="play-opt">
          <span className="field-label">{L('Στα τυφλά (Blindfold)', 'Blindfold')}</span>
          <Segmented<BlindfoldMode>
            label={L('Στα τυφλά (Blindfold)', 'Blindfold')}
            value={blindfold}
            onChange={(v) => {
              unlockSpeech();
              if (blindfold === 'off' && v !== 'off') setSpeakMoves(true);
              setBlindfold(v);
            }}
            options={
              blindfoldPreset
                ? [
                    { value: 'board', label: L('Άδεια σκακιέρα', 'No pieces') },
                    { value: 'full', label: L('Χωρίς σκακιέρα', 'No board') },
                  ]
                : [
                    { value: 'off', label: L('Όχι', 'Off') },
                    { value: 'board', label: L('Άδεια σκακιέρα', 'No pieces') },
                    { value: 'full', label: L('Χωρίς σκακιέρα', 'No board') },
                  ]
            }
          />
          <Switch
            checked={speakMoves}
            onChange={(v) => {
              if (v) unlockSpeech();
              setSpeakMoves(v);
            }}
            label={L('Εκφώνηση κίνησης αντιπάλου', 'Speak opponent’s move')}
          />
          {speakMoves && <SpeechVoiceSelect compact value={speechVoice} onChange={(v) => setUiLater({ voiceSpeechVoice: v })} />}
          {blindfold !== 'off' && speakMoves && (
            <Switch
              checked={confirmOwnMove}
              onChange={(v) => {
                if (v) unlockSpeech();
                setConfirmOwnMove(v);
              }}
              label={L('Επιβεβαίωση της δικής μου κίνησης', 'Confirm my own move aloud')}
            />
          )}
          {blindfoldPreset && ears?.ready && (
            <div className="blind-voice-ready">
              <span className="faint small">
                <Mic className="ic ic-sm" aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />
                {L('Φωνητικές κινήσεις έτοιμες (Alt+M)', 'Spoken moves ready (Alt+M)')}
              </span>
              {!ears.learned && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCalibrating(true)}>
                  <SlidersHorizontal className="ic ic-sm" aria-hidden />
                  {L('Ρύθμιση φωνής (15″)', 'Calibrate voice (15s)')}
                </button>
              )}
              {calibrating && (
                <VoiceCalibrationDialog
                  onDone={() => {
                    void api
                      .get<MoveEarsStatus>('/api/assistant/moves')
                      .then(setEars)
                      .catch(() => {});
                  }}
                  onClose={() => setCalibrating(false)}
                />
              )}
            </div>
          )}
        </div>
        {blindfold === 'off' && (
          <details className="play-opt" open={hints.best || hints.threat || hints.evalBar}>
            <summary className="field-label">{L('Βοήθειες', 'Hints')}</summary>
            <div className="play-hints">
              <Switch checked={hints.best} onChange={(v) => setHints({ ...hints, best: v })} label={L('Βέλος καλύτερης κίνησης', 'Best-move arrow')} />
              <Switch checked={hints.threat} onChange={(v) => setHints({ ...hints, threat: v })} label={L('Απειλή του αντιπάλου', 'Opponent’s threat')} />
              <Switch checked={hints.evalBar} onChange={(v) => setHints({ ...hints, evalBar: v })} label={L('Μπάρα αξιολόγησης', 'Evaluation bar')} />
            </div>
          </details>
        )}

        {noEngine ? (
          <div className="play-note">
            <span>{L('Για να παίξεις χρειάζεται μια μηχανή (π.χ. Stockfish).', 'You need an engine (e.g. Stockfish) to play.')}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openTab({ id: 'settings', kind: 'settings', title: 'Settings' })}>
              <SettingsIcon className="ic ic-sm" aria-hidden />
              {L('Ρυθμίσεις → Μηχανές', 'Settings → Engines')}
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary bots-start" onClick={() => start()}>
            <Swords className="ic" aria-hidden />
            {L('Παίξε', 'Play')}
          </button>
        )}
        {rec && <div className="faint small tnum">{recText(rec)}</div>}
      </aside>
    </div>
  );
}

/** Who the opponent is: face, name, rating and a few words. */
function Opponent({ bot, mood }: { bot: BotSpec; mood?: Mood }) {
  return (
    <div className="bots-chosen">
      <BotAvatar bot={bot} large mood={mood} />
      <div className="bot-txt">
        <div className="bots-chosen-name">
          {t2(bot.name)}
          {bot.id !== 'custom' && <Tag>{eloTag(bot)}</Tag>}
        </div>
        <div className="muted small">{t2(bot.blurb)}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// the game

function BotGame({ s, startFen, active, onLobby, onStart }: { s: PlaySettings; startFen?: string; active: boolean; onLobby: () => void; onStart: (s: PlaySettings) => void }) {
  const openTab = useApp((st) => st.openTab);
  const bot = s.bot;
  const i = OWLS.findIndex((b) => b.id === bot.id);
  const nextBot = i >= 0 ? OWLS[i + 1] : undefined;
  const player = L('Παίκτης', 'Player');
  const title = s.color === 'white' ? `${player} – ${t2(bot.name)}` : `${t2(bot.name)} – ${player}`;
  return (
    <PlayGame
      s={s}
      startFen={startFen}
      active={active}
      event={L('Παιχνίδι με bot', 'Bot game')}
      backLabel={L('Όλοι οι αντίπαλοι', 'All opponents')}
      onBack={onLobby}
      speech
      head={(mood) => <Opponent bot={bot} mood={mood} />}
      onFinish={(r) => {
        const mem = remembered();
        const stats = { ...(mem.stats ?? {}) };
        stats[bot.id] = addOutcome(stats[bot.id], r.outcome);
        setUiLater({ bots: { ...mem, stats } });
      }}
      endActions={(r, pgn) => (
        <>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openTab({ id: newTabId('game'), kind: 'game', title, pgn })}>
            <Activity className="ic ic-sm" aria-hidden />
            {L('Ανάλυση της παρτίδας', 'Analyse the game')}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onStart({ ...s })}>
            <RotateCcw className="ic ic-sm" aria-hidden />
            {L('Ξανά', 'Play again')}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onStart({ ...s, color: s.color === 'white' ? 'black' : 'white' })}>
            <FlipVertical2 className="ic ic-sm" aria-hidden />
            {L('Με τα άλλα χρώματα', 'Swap colours')}
          </button>
          {r.outcome === 'win' && nextBot && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onStart({ ...s, bot: nextBot, engineId: '' })}>
              <ArrowRight className="ic ic-sm" aria-hidden />
              {L(`Επόμενος: ${t2(nextBot.name)}`, `Next: ${t2(nextBot.name)}`)}
            </button>
          )}
        </>
      )}
    />
  );
}
