/**
 * Downloads the "Human play" pack (Maia-2): with it the owls play the moves, and make the mistakes, of people of their
 * rating. Used in Settings → Engines and, as one line, under the owls.
 */
import { Download, Trash2, X } from 'lucide-react';
import { L, Lv, fmtNum } from '../i18n.ts';
import { cancelMaia2, installMaia2, removeMaia2, useMaia2 } from '../play/maia2.ts';
import { reportError } from '../store.ts';
import { Switch } from './ui/Switch.tsx';

export function Maia2Install({
  variant = 'settings',
  compact = false,
  enabled = true,
  onToggle,
}: {
  variant?: 'settings' | 'tx';
  compact?: boolean;
  enabled?: boolean;
  onToggle?: (on: boolean) => void;
}) {
  const s = useMaia2();
  if (!s) return null;
  if (compact && s.installed) {
    if (!onToggle) return null;
    return (
      <div className={`lc0-install${variant === 'tx' ? ' is-tx' : ''}`}>
        <Switch checked={enabled} onChange={onToggle} label={L('Ανθρώπινο παίξιμο (Maia-2)', 'Human play (Maia-2)')} />
        <p className="muted small">
          {enabled
            ? L('Ενεργό στα bots του εύρους του. Κλείσε το για καθαρό Stockfish.', 'On for bots in its rating range. Turn off for pure Stockfish.')
            : L('Απενεργοποιημένο. Τα bots παίζουν τώρα μόνο με Stockfish.', 'Off. Bots currently play with Stockfish only.')}
        </p>
      </div>
    );
  }
  const st = s.state;
  const busy = st?.status === 'downloading' || st?.status === 'installing';
  const btn = (kind: 'primary' | 'plain') => (variant === 'tx' ? `btn btn-sm ${kind === 'primary' ? 'btn-secondary' : 'btn-ghost'}` : kind === 'primary' ? 'primary' : '');
  return (
    <div className={`lc0-install${variant === 'tx' ? ' is-tx' : ''}`}>
      <div className="lc0-title">{L('Ανθρώπινο παίξιμο', 'Human play')}</div>
      <p className="muted small">
        {L('Με αυτό το πακέτο οι κουκουβάγιες παίζουν, και κάνουν λάθη, όπως οι άνθρωποι του επιπέδου τους.', 'With this pack the owls play, and make mistakes, like people of their level.')}
        {compact && !s.installed ? ` ${L('Χωρίς αυτό τα bots παίζουν κανονικά με Stockfish. Μόλις κατέβει, ενεργοποιείται αυτόματα.', 'Without it, bots play normally with Stockfish. Once downloaded, it turns on automatically.')}` : ''}
      </p>
      {!compact && <p className="faint small">{L('Το δίκτυο Maia-2 (github.com/CSSLab/maia2, MIT) τρέχει στον υπολογιστή σου, χωρίς σύνδεση.', 'The Maia-2 network (github.com/CSSLab/maia2, MIT) runs on your computer, offline.')}</p>}
      <div className="lc0-row">
        {busy ? (
          <>
            <span className="small tnum">
              {st?.status === 'installing' ? L('Εγκατάσταση…', 'Installing…') : Lv('Λήψη… {p}%', 'Downloading… {p}%', { p: st?.total ? Math.min(100, Math.round((st.got / st.total) * 100)) : 0 })}
            </span>
            <button type="button" className={btn('plain')} onClick={() => void cancelMaia2().catch(reportError)}>
              <X size={14} /> {L('Ακύρωση', 'Cancel')}
            </button>
          </>
        ) : s.installed ? (
          <>
            <span className="small">{L('Εγκατεστημένο', 'Installed')}</span>
            <button type="button" className={btn('plain')} onClick={() => window.confirm(L('Να αφαιρεθεί το πακέτο «Ανθρώπινο παίξιμο»;', 'Remove the “Human play” pack?')) && void removeMaia2().catch(reportError)}>
              <Trash2 size={14} /> {L('Αφαίρεση', 'Remove')}
            </button>
          </>
        ) : (
          <button type="button" className={btn('primary')} onClick={() => void installMaia2().catch(reportError)}>
            <Download size={14} /> {Lv('Λήψη ({mb} MB)', 'Download ({mb} MB)', { mb: fmtNum(Math.round(s.bytes / 1_000_000)) })}
          </button>
        )}
      </div>
      {st?.status === 'error' && <div className="error-text small">{st.error}</div>}
    </div>
  );
}
