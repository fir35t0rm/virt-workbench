import type RFB from '@novnc/novnc';
import { keyFor } from '../shared/typing.ts';

/** QEMU passes on one key event every 10 ms, and drops events when too many wait. */
const EVENT_MS = 14;

/** Types a text in a VM, key by key. Stops early once `signal` says so. */
export async function typeText(
  rfb: RFB,
  text: string,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  // noVNC does not describe this. It is null until the VM says whether its Caps Lock is on.
  const capsLock = (rfb as unknown as { _remoteCapsLock: boolean | null })._remoteCapsLock === true;
  let shifted = false;
  const shift = (down: boolean) => {
    if (down === shifted) return 0;
    rfb.sendKey(0xffe1, 'ShiftLeft', down);
    shifted = down;
    return 1;
  };
  for (let index = 0; index < text.length && !signal.aborted; index++) {
    const key = keyFor(text[index]!);
    if (!key) continue;
    const isLetter = key.code.startsWith('Key');
    const events = shift(key.shift !== (capsLock && isLetter));
    rfb.sendKey(key.keysym, key.code);
    onProgress(Math.floor((100 * (index + 1)) / text.length));
    await new Promise((resolve) => setTimeout(resolve, (events + 2) * EVENT_MS));
  }
  shift(false);
}
