import RFB from '@novnc/novnc';
import type { ConsoleClipboard } from '../shared/types.ts';
import { linkClipboard } from './clipboardLink.ts';
import { ConsoleChannel } from './consoleChannel.ts';
import { typeText } from './typeText.ts';
import type { Viewer, ViewerEvents } from './viewer.ts';

/** Shows a virtual machine's screen with noVNC. */
export function openVnc(
  container: HTMLElement,
  id: string,
  password: string,
  clipboard: ConsoleClipboard | null,
  scale: boolean,
  preview: boolean,
  events: ViewerEvents,
): Viewer {
  let closeReason = '';
  let open = true;
  const channel = new ConsoleChannel(id);
  const rfb = new RFB(container, channel as unknown as WebSocket, {
    credentials: { username: '', target: '', password },
  });
  let fit = scale;
  const show = (small: boolean) => {
    rfb.viewOnly = small;
    rfb.scaleViewport = small || fit;
  };
  show(preview);
  rfb.background = 'transparent';
  const link = clipboard && linkClipboard(rfb, container, id, clipboard, events.onTooLong);

  // Runs before noVNC's own handler.
  const onKey = (event: KeyboardEvent) => {
    const key = event.code === 'KeyC' ? 'copy' : event.code === 'KeyV' ? 'paste' : null;
    if (!key || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || !events.takesCopyKeys()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    // The VM has Ctrl and Shift down by now, which would change every key that the app presses.
    (rfb as unknown as { _keyboard: { _allKeysUp(): void } })._keyboard._allKeysUp();
    events.onCopyKey(key);
  };
  container.addEventListener('keydown', onKey, true);
  const letGo = () => {
    link?.close();
    container.removeEventListener('keydown', onKey, true);
  };

  // noVNC has set its own handler by now. Wrap it to keep the reason.
  const handleClose = channel.onclose;
  channel.onclose = (event) => {
    closeReason ||= event.reason;
    handleClose?.(event);
  };
  rfb.addEventListener('securityfailure', (event) => {
    closeReason = event.detail.reason ?? 'The host refused the console ticket.';
  });
  rfb.addEventListener('connect', () => events.onConnect());
  rfb.addEventListener('disconnect', (event) => {
    open = false;
    letGo();
    events.onClose(
      closeReason ||
        (event.detail.clean ? 'The host closed the console.' : 'The connection was lost.'),
    );
  });
  channel.connect();

  return {
    focus: () => rfb.focus(),
    close: () => {
      letGo();
      if (open) rfb.disconnect();
    },
    setScale: (on) => {
      fit = on;
      show(rfb.viewOnly);
    },
    setPreview: show,
    sendCtrlAltDel: () => rfb.sendCtrlAltDel(),
    typeText: (text, onProgress, signal) => typeText(rfb, text, onProgress, signal),
    ...(link && { shareClipboard: link.share, copy: link.copy }),
  };
}
