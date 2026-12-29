import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Guest } from '../shared/types.ts';
import { guestKey } from './guestActions.ts';
import { openTerminal } from './terminalViewer.ts';
import type { CopyResult, Viewer, ViewerEvents } from './viewer.ts';
import { openVnc } from './vncViewer.ts';

const FROM_CONTAINER: Partial<Record<CopyResult, string>> = {
  copied: 'Copied from the container',
  nothing: 'Nothing is selected in the container',
};
const COPIED: Record<CopyResult, string> = {
  copied: 'Copied from the VM',
  already: 'Nothing new to copy. The VM\'s last text is already on your clipboard',
  nothing: 'The VM sent no text. Select some in it, then try again',
  refused: 'This computer\'s clipboard didn\'t take the text. Try again',
};

type State = 'connecting' | 'connected' | 'closed';

/** What the menus can do with a connected console. */
export interface ConsoleHandle {
  /** Missing for containers, which have no use for it. */
  sendCtrlAltDel?: () => void;
  /** Missing for containers, and for VMs that are not set up for it. */
  clipboard?: { shared: boolean; share: (on: boolean) => void };
  /** Copies what is selected in the guest. Missing for VMs that do not share the clipboard. */
  copy?: () => void;
  /** Puts the text on this PC's clipboard in the guest. Missing while it is being typed. */
  paste?: () => void;
}

interface Props {
  guest: Guest;
  /** Set while a power action runs, such as "rebooting…". */
  progress: string | undefined;
  /** Whether this console's tab is the one on screen. */
  active: boolean;
  /** Goes up when the user goes to the active tab to use it. */
  enterCount: number;
  /** Fit the guest's screen to the tab, or show it at its real size with scroll bars. */
  scale: boolean;
  /** Show a dimmed picture that ignores the keyboard and mouse, beside the guest's settings. */
  preview: boolean;
  /** Whether Ctrl+Shift+C and Ctrl+Shift+V copy and paste in a VM, or go to it. */
  copyKeys: boolean;
  /** Goes back to using the console. */
  onShowConsole: () => void;
  /** Called with a handle on connecting, and without one when that ends. Must not change. */
  onHandle: (key: string, handle: ConsoleHandle | undefined) => void;
}

/** A guest's console: noVNC for a virtual machine, xterm.js for a container. */
export function ConsoleView({
  guest,
  progress,
  active,
  enterCount,
  scale,
  preview,
  copyKeys,
  onShowConsole,
  onHandle,
}: Props) {
  const screen = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [state, setState] = useState<State>('connecting');
  const [reason, setReason] = useState('');
  const [attempt, setAttempt] = useState(0);
  /** The console's id, and whether it shares the clipboard. Null if it can't. */
  const [clipboard, setClipboard] = useState<{ id: string; shared: boolean } | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [consoleId, setConsoleId] = useState('');
  /** How much of a text has been typed in the VM, in percent. Null when nothing is being pasted. */
  const [typed, setTyped] = useState<number | null>(null);
  const typing = typed !== null;
  const paste = useRef<AbortController | null>(null);
  /** What came of copying from the VM. Shown for a moment. */
  const [copied, setCopied] = useState('');
  /** Whether to take the keyboard on connecting. Never true for a tab in the background. */
  const wantsFocus = useRef(false);
  const { server, vmid } = guest;
  const key = guestKey(guest);
  const isTerminal = guest.type === 'lxc';

  useEffect(() => {
    if (!active || preview) wantsFocus.current = false;
  }, [active, preview]);

  useEffect(() => {
    if (!active || preview) return;
    wantsFocus.current = true;
    viewer.current?.focus();
    // Only when the user goes to a tab, not when `active` changes by itself.
  }, [enterCount]);

  // Not sooner, because the screen is hidden while the console is closed, and can't take the keyboard.
  useEffect(() => {
    if (state === 'connected' && wantsFocus.current) viewer.current?.focus();
  }, [state]);

  const latestScale = useRef(scale);
  latestScale.current = scale;
  useEffect(() => viewer.current?.setScale(scale), [scale]);

  const latestPreview = useRef(preview);
  latestPreview.current = preview;
  // Before the browser lays out the page, so that a terminal can keep the size it had.
  useLayoutEffect(() => viewer.current?.setPreview(preview), [preview]);

  async function pasteText() {
    const text = await window.api.pasteText(consoleId);
    const target = viewer.current;
    if (text !== null) target?.paste?.(text);
    if (text === null || !target?.typeText) return target?.focus();
    const stop = new AbortController();
    paste.current = stop;
    setTyped(0);
    await target.typeText(text, (percent) => !stop.signal.aborted && setTyped(percent), stop.signal);
    if (paste.current === stop) setTyped(null);
  }

  // The user's own keys would mix with the typed ones, so the screen takes none until this ends.
  const wasTyping = useRef(false);
  useEffect(() => {
    if (wasTyping.current && !typing && active && !preview) viewer.current?.focus();
    wasTyping.current = typing;
  }, [typing]);
  // Otherwise the rest of the text would be lost without a word.
  useEffect(() => {
    if (preview || state !== 'connected') paste.current?.abort();
  }, [preview, state]);

  async function copy() {
    viewer.current?.focus();
    setCopied('');
    const result = await viewer.current?.copy?.();
    if (result) setCopied((isTerminal && FROM_CONTAINER[result]) || COPIED[result]);
  }
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

  function onCopyKey(which: 'copy' | 'paste') {
    if (which === 'paste') void pasteText();
    else if (clipboard?.shared) void copy();
    else setCopied('To copy from this VM, set up Share clipboard. See Help > Quick guide');
  }
  const latestKeys = useRef({ copyKeys, onCopyKey });
  latestKeys.current = { copyKeys, onCopyKey };

  function sendCtrlAltDel() {
    paste.current?.abort();
    viewer.current?.sendCtrlAltDel?.();
    viewer.current?.focus();
  }

  async function share(id: string, on: boolean) {
    const shared = await window.api.shareClipboard(id, on);
    // Another console may have taken its place while the user was asked.
    setClipboard((current) => {
      if (current?.id !== id) return current;
      viewer.current?.shareClipboard?.(shared);
      return { id, shared };
    });
    viewer.current?.focus();
  }

  useEffect(() => {
    if (state !== 'connected' || preview) return;
    onHandle(
      key,
      isTerminal
        ? { copy: () => void copy(), paste: () => void pasteText() }
        : {
            sendCtrlAltDel,
            ...(!typing && { paste: () => void pasteText() }),
            ...(clipboard && {
              clipboard: {
                shared: clipboard.shared,
                share: (on) => void share(clipboard.id, on),
              },
              ...(clipboard.shared && { copy: () => void copy() }),
            }),
          },
    );
    return () => onHandle(key, undefined);
  }, [state, preview, key, isTerminal, clipboard, consoleId, typing, onHandle]);

  // The console drops while a guest reboots. Reconnect once the guest is back.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !progress && state === 'closed') setAttempt((n) => n + 1);
    wasBusy.current = progress !== undefined;
  }, [progress]);

  useEffect(() => {
    let mounted = true;
    setState('connecting');
    setReason('');
    setClipboard(null);
    setTooLong(false);
    setTyped(null);
    setCopied('');

    const events: ViewerEvents = {
      onConnect: () => {
        if (mounted) setState('connected');
      },
      onClose: (why) => {
        if (!mounted) return;
        viewer.current = null;
        setReason(why);
        setState('closed');
      },
      takesCopyKeys: () => latestKeys.current.copyKeys,
      onCopyKey: (which) => latestKeys.current.onCopyKey(which),
      onTooLong: (on) => {
        if (mounted) setTooLong(on);
      },
    };

    void (async () => {
      const result = await window.api.openConsole(server, vmid);
      if (!mounted) {
        if (result.ok) window.api.closeConsole(result.value.id);
        return;
      }
      if (!result.ok) {
        events.onClose(result.error);
        return;
      }
      const { id, password, clipboard: support } = result.value;
      setConsoleId(id);
      setClipboard(support && { id, shared: support.shared });
      viewer.current =
        password === null
          ? openTerminal(screen.current!, id, latestPreview.current, events)
          : openVnc(
              screen.current!,
              id,
              password,
              support,
              latestScale.current,
              latestPreview.current,
              events,
            );
    })();

    return () => {
      mounted = false;
      paste.current?.abort();
      viewer.current?.close();
      viewer.current = null;
    };
  }, [server, vmid, attempt]);

  return (
    <section className={preview ? 'console preview' : 'console'} aria-label={`Console of ${guest.name}`}>
      <header>
        <strong>
          {guest.vmid} {guest.name}
        </strong>
        <span className="muted" role="status" data-state={state}>
          {state === 'connecting' ? 'Connecting…' : state === 'connected' ? 'Connected' : 'Closed'}
          {preview && ', view only'}
        </span>
        {state === 'connected' && (typing || copied || clipboard?.shared) && (
          <span className="muted" role="status" aria-live={typing ? 'off' : 'polite'}>
            {typing
              ? `Pasting… ${typed}%`
              : copied || (tooLong ? 'The copied text is too long to share' : 'Clipboard shared')}
          </span>
        )}
        {typing && (
          <button type="button" onClick={() => paste.current?.abort()}>
            Stop pasting
          </button>
        )}
        {preview && (
          <button type="button" className="primary" onClick={onShowConsole}>
            Show console
          </button>
        )}
        {!isTerminal && !preview && (
          <button
            type="button"
            disabled={state !== 'connected'}
            title="Ctrl+Alt+Ins"
            onClick={sendCtrlAltDel}
          >
            Send Ctrl+Alt+Del
          </button>
        )}
      </header>
      {state === 'closed' && (
        <div className="empty">
          <p role="alert">{progress ? `This guest is ${progress}` : reason}</p>
          {!progress && (
            <button type="button" className="primary" onClick={() => setAttempt((n) => n + 1)}>
              Reconnect
            </button>
          )}
        </div>
      )}
      {/* `inert` keeps the keyboard and mouse away from everything inside. */}
      <div className="screen" ref={screen} hidden={state === 'closed'} inert={preview || typing} />
    </section>
  );
}
