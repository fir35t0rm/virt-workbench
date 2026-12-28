import { useEffect, useState } from 'react';
import type { Guest, GuestSettings } from '../shared/types.ts';

const REFRESH_MS = 15_000;

export interface SettingsState {
  /** Null until the first answer. Kept as it was when a later request fails. */
  settings: GuestSettings | null;
  error: string;
}

/**
 * Keeps a guest's settings up to date while `visible`. Reads them again when its status changes,
 * and when `saves` does.
 */
export function useGuestSettings(
  { server, vmid, status }: Guest,
  visible: boolean,
  saves: number,
): SettingsState {
  const [state, setState] = useState<SettingsState>({ settings: null, error: '' });
  useEffect(() => {
    if (!visible) return;
    let current = true;
    let timer: number | undefined;
    const read = async () => {
      const result = await window.api.guestSettings(server, vmid);
      if (!current) return;
      setState((old) =>
        result.ok ? { settings: result.value, error: '' } : { ...old, error: result.error },
      );
      timer = window.setTimeout(() => void read(), REFRESH_MS);
    };
    void read();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [server, vmid, status, visible, saves]);
  return state;
}
