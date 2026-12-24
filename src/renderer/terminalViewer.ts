import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { ConsoleChannel } from './consoleChannel.ts';
import type { Viewer, ViewerEvents } from './viewer.ts';

/** Shows a container's text console with xterm.js. */
export function openTerminal(container: HTMLElement, id: string, events: ViewerEvents): Viewer {
  const channel = new ConsoleChannel(id);
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: '"Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace',
    fontSize: 14,
    scrollback: 5000,
    // Programs in the container can print links. Never open what they point to.
    linkHandler: { activate: () => {} },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(container);

  const encoder = new TextEncoder();
  terminal.onData((text) => channel.send(encoder.encode(text)));
  terminal.onBinary((text) => channel.send(Uint8Array.from(text, (char) => char.charCodeAt(0))));
  terminal.onResize(({ cols, rows }) => window.api.resizeConsole(id, cols, rows));

  // Ctrl+C and Ctrl+V belong to the container, so copy and paste also need Shift.
  terminal.attachCustomKeyEventHandler((event) => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey) return true;
    if (event.code === 'KeyV') return false; // The browser then pastes as usual.
    if (event.code !== 'KeyC') return true;
    if (event.type === 'keydown' && terminal.hasSelection()) document.execCommand('copy');
    event.preventDefault();
    return false;
  });

  const observer = new ResizeObserver(() => fit.fit());
  observer.observe(container);

  let open = true;
  const dispose = () => {
    open = false;
    observer.disconnect();
    terminal.dispose();
  };
  channel.onopen = () => {
    fit.fit();
    // The container starts at 80 by 24 whatever the size here, so always say.
    window.api.resizeConsole(id, terminal.cols, terminal.rows);
    events.onConnect();
  };
  channel.onmessage = ({ data }) => terminal.write(new Uint8Array(data));
  channel.onclose = ({ reason }) => {
    if (!open) return;
    dispose();
    events.onClose(reason || 'The host closed the console.');
  };
  channel.connect();

  return {
    focus: () => terminal.focus(),
    close: () => {
      if (!open) return;
      dispose();
      channel.close();
    },
    setScale: () => {},
  };
}
