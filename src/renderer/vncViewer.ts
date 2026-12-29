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
    link?.close();
    events.onClose(
      closeReason ||
        (event.detail.clean ? 'The host closed the console.' : 'The connection was lost.'),
    );
  });
  channel.connect();

  return {
    focus: () => rfb.focus(),
    close: () => {
      link?.close();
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
