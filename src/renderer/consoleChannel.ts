import type { ConsoleEvent } from '../shared/types.ts';

/** Open channels by console id. One listener serves them all, however many tabs are open. */
const channels = new Map<string, ConsoleChannel>();
window.api.onConsoleEvent((event) => channels.get(event.id)?.receive(event));

/**
 * Looks like a WebSocket to noVNC, but passes the data through the main
 * process, which holds the session ticket and checks the host certificate.
 */
export class ConsoleChannel {
  binaryType = 'arraybuffer';
  protocol = 'binary';
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  readonly #id: string;

  constructor(id: string) {
    this.#id = id;
    channels.set(id, this);
  }

  receive(event: ConsoleEvent): void {
    if (event.type === 'open') {
      this.readyState = WebSocket.OPEN;
      this.onopen?.();
    } else if (event.type === 'data') {
      this.onmessage?.({ data: event.data });
    } else {
      this.#finish(event.code, event.reason);
    }
  }

  /** Call once noVNC has attached its handlers, so no data is missed. */
  connect(): void {
    window.api.connectConsole(this.#id);
  }

  send(data: Uint8Array): void {
    // noVNC reuses its send buffer, so pass on a copy of just this message.
    if (this.readyState === WebSocket.OPEN) window.api.sendConsole(this.#id, data.slice());
  }

  close(): void {
    if (this.readyState === WebSocket.CLOSING || this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSING;
    window.api.closeConsole(this.#id);
    // A real WebSocket reports the close later, and noVNC relies on that order.
    setTimeout(() => this.#finish(1000, ''), 0);
  }

  #finish(code: number, reason: string): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    channels.delete(this.#id);
    this.onclose?.({ code, reason });
  }
}
