import RFB from '@novnc/novnc';
import type { ConsoleClipboard } from '../shared/types.ts';
import type { CopyResult } from './viewer.ts';

/** QEMU drops texts over 1 MiB without a word, so the app stops earlier and says so. */
const MOST_BYTES = 512 * 1024;
/** Text copied in the VM just before the user left its console can arrive this much later. */
const LATE_MS = 1000;
const RETRY_MS = 250;
/** How long to wait for the VM's text after pressing the keys that copy it. */
const COPY_MS = 2000;

export interface ClipboardLink {
  share(on: boolean): void;
  /** Copies what is selected in the VM. The console must have the focus. */
  copy(): Promise<CopyResult>;
  close(): void;
}

/** Parts of noVNC that it does not describe. Its version is fixed, and the UI tests would notice a change. */
interface Internals {
  /** Which kinds of data the host takes, once it has said so. 1 is text. */
  _clipboardServerCapabilitiesFormats: Record<number, boolean | undefined>;
}
interface Messages {
  clientCutText(socket: unknown, data: Uint8Array, extended: boolean): void;
  extendedClipboardProvide(socket: unknown, formats: number[], texts: string[]): void;
}

/**
 * Sends copied text as it is. noVNC itself would end each line as Windows does and add a zero at the
 * end, as the protocol says, but QEMU passes both on to the VM.
 */
async function provide(socket: unknown, text: string): Promise<void> {
  const bytes = new TextEncoder().encode(text);
  const plain = new Uint8Array(4 + bytes.length);
  new DataView(plain.buffer).setUint32(0, bytes.length);
  plain.set(bytes, 4);
  const packed = new Blob([plain]).stream().pipeThrough(new CompressionStream('deflate'));
  const body = new Uint8Array(await new Response(packed).arrayBuffer());
  const data = new Uint8Array(4 + body.length);
  data.set([0x10, 0, 0, 1]); // "Here is the data", and it is text.
  data.set(body, 4);
  messages.clientCutText(socket, data, true);
}
const { messages } = RFB as unknown as { messages: Messages };
messages.extendedClipboardProvide = (socket, _formats, [text = '']) => void provide(socket, text);

/**
 * Shares copied text between this PC and a VM as VMware Workstation Pro does: the VM gets it when the
 * user goes to its console, and this PC gets what is copied while the user is there.
 */
export function linkClipboard(
  rfb: RFB,
  container: HTMLElement,
  id: string,
  { shared, windows }: ConsoleClipboard,
  onTooLong: (tooLong: boolean) => void,
): ClipboardLink {
  let on = shared;
  let open = true;
  /** The text that both sides have. */
  let known: string | null = null;
  /** The last text that came from the VM. */
  let received: string | null = null;
  let leftAt = -Infinity;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let onCopied: ((result: CopyResult) => void) | undefined;
  const inUse = () => on && open && document.hasFocus() && container.contains(document.activeElement);

  async function offer(): Promise<void> {
    clearTimeout(retry);
    if (!inUse()) return;
    if (!(rfb as unknown as Internals)._clipboardServerCapabilitiesFormats[1]) {
      // The host has not said yet that it takes text.
      retry = setTimeout(offer, RETRY_MS);
      return;
    }
    const text = await window.api.readClipboard(id);
    if (!inUse() || text === null || text === known) return;
    known = text;
    const lines = windows ? text.replaceAll('\n', '\r\n') : text;
    const tooLong = new TextEncoder().encode(lines).length > MOST_BYTES;
    onTooLong(tooLong);
    if (!tooLong) rfb.clipboardPasteFrom(lines);
  }

  const enter = () => void offer();
  const leave = () => {
    leftAt = performance.now();
  };
  container.addEventListener('focusin', enter);
  container.addEventListener('focusout', leave);
  window.addEventListener('focus', enter);

  rfb.addEventListener('clipboard', ({ detail: { text } }) => {
    if (!on || !text || (!inUse() && performance.now() - leftAt > LATE_MS)) return;
    known = received = text;
    onTooLong(false);
    void window.api.writeClipboard(id, text).then((written) => onCopied?.(written ? 'copied' : 'refused'));
  });

  return {
    share: (wanted) => {
      if (wanted === on) return;
      on = wanted;
      known = null;
      onTooLong(false);
      if (on) void offer();
      // The VM may not have asked for the last text yet, and now it must not get it.
      else rfb.clipboardPasteFrom('');
    },
    copy: async () => {
      // First, so that this PC's text can't replace the copied one.
      await offer();
      const copied = new Promise<CopyResult>((resolve) => {
        onCopied = resolve;
        setTimeout(() => resolve('nothing'), COPY_MS);
      });
      // Ctrl+C would stop the program that runs in a terminal. This copies in most places too.
      rfb.sendKey(0xffe3, 'ControlLeft', true);
      rfb.sendKey(0xff63, 'Insert');
      rfb.sendKey(0xffe3, 'ControlLeft', false);
      const result = await copied;
      if (result !== 'nothing' || received === null) return result;
      // The program with the focus may have copied nothing because its text came here earlier.
      return (await window.api.readClipboard(id)) === received.replaceAll('\r\n', '\n') ? 'already' : result;
    },
    close: () => {
      open = false;
      clearTimeout(retry);
      container.removeEventListener('focusin', enter);
      container.removeEventListener('focusout', leave);
      window.removeEventListener('focus', enter);
    },
  };
}
