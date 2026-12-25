/** "Human play" pack (Maia-2) on the server: status, download, cancel and removal, shared across all windows. */
import { useEffect, useState } from 'react';
import { api, onServerEvent } from '../api.ts';

export interface Maia2Status {
  installed: boolean;
  /** size of the download */
  bytes: number;
  state: { status: 'downloading' | 'installing' | 'done' | 'error' | 'cancelled'; got: number; total: number; error?: string } | null;
}

let cache: Maia2Status | null = null;
let first: Promise<void> | null = null;
const subs = new Set<(s: Maia2Status) => void>();

function publish(s: Maia2Status): void {
  cache = s;
  for (const f of subs) f(s);
}

function ensure(): Promise<void> {
  if (!first) {
    onServerEvent('maia2', publish);
    first = api
      .get<Maia2Status>('/api/maia2')
      .then(publish)
      .catch(() => {
        first = null;
      });
  }
  return first;
}

/** Status of the pack (null until the server responds). */
export function useMaia2(): Maia2Status | null {
  const [s, setS] = useState<Maia2Status | null>(cache);
  useEffect(() => {
    void ensure();
    subs.add(setS);
    if (cache) setS(cache);
    return () => {
      subs.delete(setS);
    };
  }, []);
  return s;
}

/** Is it installed? (for the bots, outside React) */
export async function hasMaia2(): Promise<boolean> {
  if (!cache) await ensure();
  return cache?.installed ?? false;
}

export const installMaia2 = () => api.post<Maia2Status>('/api/maia2/install', {}).then(publish);
export const cancelMaia2 = () => api.post('/api/maia2/cancel', {});
export const removeMaia2 = () => api.del<Maia2Status>('/api/maia2').then(publish);
