/**
 * Adding names (class, new tournament): one name with Enter, or a pasted list, one name per line. A name already
 * in the list (spaces, case and accents ignored) is not added: the field says so, and a pasted list says in one
 * line which names it left out.
 */
import { useState } from 'react';
import { CircleAlert, Plus } from 'lucide-react';
import { cleanName, nameKey } from '../../core/tournament/names.ts';
import { L, Lv } from '../i18n.ts';

/** Longest name the server takes. */
export const MAX_NAME = 60;

export function NameAdd({ existing, onAdd, placeholder }: { existing: readonly string[]; onAdd: (names: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState('');
  const [paste, setPaste] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const keys = new Set(existing.map(nameKey));
  const name = cleanName(text);
  const dup = name === '' ? undefined : existing.find((x) => nameKey(x) === nameKey(name));

  const addOne = () => {
    if (!name || dup) return;
    onAdd([name]);
    setText('');
    setSkipped([]);
  };
  const addList = () => {
    const seen = new Set(keys);
    const add: string[] = [];
    const left: string[] = [];
    for (const line of (paste ?? '').split(/\r?\n/)) {
      const n = cleanName(line).slice(0, MAX_NAME);
      if (!n) continue;
      if (seen.has(nameKey(n))) left.push(n);
      else {
        seen.add(nameKey(n));
        add.push(n);
      }
    }
    if (add.length) onAdd(add);
    setSkipped(left);
    setPaste(null);
  };

  return (
    <div className="tour-nameadd">
      <div className="tour-inrow">
        <input
          className={`kb-input${dup ? ' bad' : ''}`}
          value={text}
          maxLength={MAX_NAME}
          placeholder={placeholder ?? L('Γράψε ένα όνομα και πάτα Enter', 'Type a name and press Enter')}
          aria-invalid={dup ? true : undefined}
          aria-label={L('Όνομα', 'Name')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addOne();
            }
          }}
        />
        <button type="button" className="kb-btn" disabled={!name || Boolean(dup)} onClick={addOne}>
          <Plus aria-hidden />
          {L('Πρόσθεσε', 'Add')}
        </button>
      </div>
      {dup && (
        <span className="tour-ferr" role="alert">
          <CircleAlert size={14} aria-hidden />
          {Lv('Το «{name}» υπάρχει ήδη. Γράψε κάτι που τα ξεχωρίζει, π.χ. «{name} Κ.».', '“{name}” is already there. Write something that tells them apart, e.g. “{name} K.”.', { name: dup })}
        </span>
      )}
      {paste === null ? (
        <button type="button" className="kb-link tour-paste-link" onClick={() => setPaste('')}>
          {L('Επικόλληση λίστας (ένα όνομα σε κάθε γραμμή)', 'Paste a list (one name per line)')}
        </button>
      ) : (
        <div className="tour-paste">
          <textarea
            className="kb-input"
            rows={6}
            autoFocus
            value={paste}
            aria-label={L('Επικόλληση λίστας (ένα όνομα σε κάθε γραμμή)', 'Paste a list (one name per line)')}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="tour-inrow">
            <button type="button" className="kb-btn" onClick={() => setPaste(null)}>
              {L('Ακύρωση', 'Cancel')}
            </button>
            <button type="button" className="kb-btn primary" disabled={!paste?.trim()} onClick={addList}>
              <Plus aria-hidden />
              {L('Πρόσθεσε τη λίστα', 'Add the list')}
            </button>
          </div>
        </div>
      )}
      {skipped.length > 0 && (
        <span className="tour-ferr warn" role="status">
          <CircleAlert size={14} aria-hidden />
          {Lv('Υπάρχουν ήδη και δεν μπήκαν: {names}', 'Already there, not added: {names}', { names: skipped.join(', ') })}
        </span>
      )}
    </div>
  );
}
