/**
 * "Human play" pack, an optional download: Maia-2 (CSSLab/maia2, MIT), one network that plays like people of a given
 * rating, together with the ONNX runtime that runs it (onnxruntime-web, MIT). WebAssembly, so one archive serves every
 * system and nothing has to be installed. Built with `scripts/make-maia2-pack.mjs`. Checked with SHA-256, unpacked into
 * `maia2Dir`, tried once, and taken away again if it gives no move.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Router } from './http.ts';
import { HttpError } from './library.ts';
import { sevenZipPath } from './db/importer.ts';
import { fetchScanPack, type PackSource } from './books/scanpack.ts';
import { findMaia2, maia2Dir, type HumanMovePredictor } from './maia2.ts';

export const MAIA2_PACK: PackSource = {
  url: 'https://github.com/RuruChess/ruru-chess/releases/download/v4.3.0/Ruru-Chess-Human-Play-Pack.zip',
  bytes: 43_004_917,
  sha256: 'eff4c867deb7724ac028accaae3f1c803e7beb3b4f03893ab74e38bfe48fd45e',
};

export interface Maia2PackStatus {
  installed: boolean;
  bytes: number;
  state: { status: 'downloading' | 'installing' | 'done' | 'error' | 'cancelled'; got: number; total: number; error?: string } | null;
}

/** Asked once after the download: does the network start and give a move on this computer? */
const TRY_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1 b kq - 0 6';

/** Unpack into `dir`, in place of an earlier copy; the archive is deleted. */
export function unpackMaia2(zip: string, dir: string): void {
  const tmp = `${dir}_new`;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    execFileSync(sevenZipPath(), ['x', '-y', `-o${tmp}`, zip], { stdio: 'ignore', windowsHide: true });
    if (!findMaia2(tmp)) throw new Error('Το πακέτο δεν έχει τα αρχεία της Maia-2');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  } finally {
    fs.rmSync(zip, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** `pack`: only the tests give another one */
export function registerMaia2(r: Router, human: HumanMovePredictor, pack: PackSource = { ...MAIA2_PACK, url: process.env.KNIGHTBASE_MAIA2_URL || MAIA2_PACK.url }): void {
  let state: Maia2PackStatus['state'] = null;
  let abort: AbortController | null = null;
  const busy = () => state?.status === 'downloading' || state?.status === 'installing';
  const status = (): Maia2PackStatus => ({ installed: !busy() && findMaia2() !== null, bytes: pack.bytes, state });
  const emit = () => r.broadcast('maia2', status());

  r.get('/api/maia2', status);
  r.post('/api/maia2/install', () => {
    if (busy()) return status();
    const st: NonNullable<Maia2PackStatus['state']> = { status: 'downloading', got: 0, total: pack.bytes };
    const ac = new AbortController();
    state = st;
    abort = ac;
    let last = 0;
    void (async () => {
      const dir = maia2Dir();
      try {
        const zip = await fetchScanPack(pack, path.dirname(dir), (got) => {
          st.got = got;
          if (Date.now() - last > 300) {
            last = Date.now();
            emit();
          }
        }, ac.signal);
        st.status = 'installing';
        emit();
        human.close();
        unpackMaia2(zip, dir);
        try {
          if (!(await human.maia2(TRY_FEN, 1500, 1500))?.moves.length) throw new Error('καμία κίνηση');
        } catch (e) {
          human.close();
          fs.rmSync(dir, { recursive: true, force: true });
          throw new Error(`Η Maia-2 δεν ξεκινά σε αυτόν τον υπολογιστή (${(e as Error).message})`, { cause: e });
        }
        st.status = 'done';
      } catch (e) {
        st.status = ac.signal.aborted ? 'cancelled' : 'error';
        st.error = (e as Error).message;
      }
      abort = null;
      emit();
    })();
    emit();
    return status();
  });
  r.post('/api/maia2/cancel', () => {
    abort?.abort();
    return { ok: true };
  });
  r.del('/api/maia2', () => {
    if (busy()) throw new HttpError(409, 'Γίνεται ήδη η λήψη');
    human.close();
    // only the folder of the app, never one given from outside
    if (!process.env.KNIGHTBASE_MAIA2_DIR) fs.rmSync(maia2Dir(), { recursive: true, force: true });
    state = null;
    emit();
    return status();
  });

  /** The moves people of this rating play here, with their probabilities (none in the first moves of a game): {fen, elo, rival? (rating of the opponent)}. */
  r.post('/api/maia2/moves', async (req) => {
    const elo = Number(req.body?.elo) || 1500;
    const res = await human.maia2(String(req.body?.fen ?? ''), elo, Number(req.body?.rival) || elo);
    if (!res) throw new HttpError(404, 'Η Maia-2 δεν είναι εγκατεστημένη');
    return res;
  });
}
