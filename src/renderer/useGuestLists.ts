import { useCallback, useEffect, useRef, useState } from 'react';
import type { Guest } from '../shared/types.ts';

const REFRESH_MS = 5000;

export interface GuestList {
  /** Null until the first answer. Kept as it was when a later request fails. */
  guests: Guest[] | null;
  error: string;
}

/** Keeps the guest list of each server up to date. One slow server does not delay the others. */
export function useGuestLists(servers: string[]) {
  const [lists, setLists] = useState<Record<string, GuestList>>({});
  const turns = useRef<Record<string, { asked: number; shown: number }>>({});
  const current = useRef(servers);
  current.current = servers;

  const refresh = useCallback(async (server: string) => {
    const turn = (turns.current[server] ??= { asked: 0, shown: 0 });
    const request = ++turn.asked;
    const result = await window.api.listGuests(server);
    // Skip this answer if a newer one is already on screen, or the server has gone.
    if (request < turn.shown || !current.current.includes(server)) return;
    turn.shown = request;
    setLists((all) => ({
      ...all,
      [server]: result.ok
        ? { guests: result.value, error: '' }
        : { guests: all[server]?.guests ?? null, error: result.error },
    }));
  }, []);

  // A text key, so that the loops restart only when the set of servers changes.
  const key = servers.join('\n');
  useEffect(() => {
    const names = key ? key.split('\n') : [];
    setLists((all) =>
      Object.fromEntries(Object.entries(all).filter(([server]) => names.includes(server))),
    );
    const stops = names.map((server) => {
      let timer: number | undefined;
      let active = true;
      const loop = async () => {
        await refresh(server);
        if (active) timer = window.setTimeout(() => void loop(), REFRESH_MS);
      };
      void loop();
      return () => {
        active = false;
        window.clearTimeout(timer);
      };
    });
    return () => stops.forEach((stop) => stop());
  }, [key, refresh]);

  return { lists, refresh };
}
