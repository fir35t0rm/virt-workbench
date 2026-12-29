import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { ConsoleChannel } from './consoleChannel.ts';
import type { CopyResult, Viewer, ViewerEvents } from './viewer.ts';

/** Shows a container's text console with xterm.js. */
export function openTerminal(
  container: HTMLElement,
  id: string,
  preview: boolean,
  events: ViewerEvents,
): Viewer {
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

  const copy = async (): Promise<CopyResult> => {
    const text = terminal.getSelection();
    if (!text) return 'nothing';
    return (await window.api.writeClipboard(id, text)) ? 'copied' : 'refused';
  };

  // Ctrl+C and Ctrl+V belong to the container, so copy and paste also need Shift.
  terminal.attachCustomKeyEventHandler((event) => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey) return true;
    if (event.code === 'KeyV') return false; // The browser then pastes as usual.
    if (event.code !== 'KeyC') return true;
    if (event.type === 'keydown') void copy();
    event.preventDefault();
    return false;
  });

  // A preview shrinks the picture of the terminal. Fitting it instead would change the number of
  // columns, and so rearrange what programs in the container have drawn.
  let small = false;
  const resize = () => {
    const element = terminal.element;
    if (!element) return;
    if (small) {
      const { offsetWidth, offsetHeight } = element;
      const factor = Math.min(1, container.clientWidth / offsetWidth, container.clientHeight / offsetHeight);
      element.style.transform = `scale(${factor})`;
    } else {
      fit.fit();
    }
  };
  const show = (on: boolean) => {
    if (on === small) return;
    small = on;
    terminal.options.disableStdin = on;
    const { element } = terminal;
    // The size it was drawn at, which the smaller tab must not change.
    const drawn = element?.querySelector<HTMLElement>('.xterm-screen');
    if (element) {
      const edges = 2 * parseFloat(getComputedStyle(element).paddingLeft);
      element.style.width = on && drawn ? `${drawn.offsetWidth + edges}px` : '';
      element.style.height = on && drawn ? `${drawn.offsetHeight + edges}px` : '';
      element.style.transform = '';
    }
    resize();
  };

  const observer = new ResizeObserver(resize);
  observer.observe(container);

  let open = true;
  const dispose = () => {
    open = false;
    observer.disconnect();
    terminal.dispose();
  };
  channel.onopen = () => {
    if (!small) fit.fit();
    // The container starts at 80 by 24 whatever the size here, so always say.
    window.api.resizeConsole(id, terminal.cols, terminal.rows);
    show(preview);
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
    setPreview: show,
    copy,
    paste: (text) => terminal.paste(text),
  };
}
