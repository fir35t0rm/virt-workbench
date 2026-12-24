/** The small protocol a Proxmox VE host uses around a terminal's text. */

/** Sent now and then, so an idle connection is not dropped on the way. */
export const PING_FRAME = Buffer.from('2');
export const PING_INTERVAL_MS = 30_000;

/** Typed text, with its length in bytes. */
export function inputFrame(data: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(`0:${data.length}:`), data]);
}

export function resizeFrame(columns: number, rows: number): Buffer {
  const size = (value: number) => Math.min(1000, Math.max(1, Math.floor(value) || 1));
  return Buffer.from(`1:${size(columns)}:${size(rows)}:`);
}

/** The host answers the login line with "OK". Returns what follows it, or null if refused. */
export function readLoginReply(data: ArrayBuffer): ArrayBuffer | null {
  const bytes = new Uint8Array(data);
  return bytes[0] === 0x4f && bytes[1] === 0x4b ? data.slice(2) : null;
}
