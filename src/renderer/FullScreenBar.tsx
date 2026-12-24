import { useEffect, useState, type ReactNode } from 'react';

const INTRO_MS = 3000;

interface Props {
  /** The open tabs. */
  children: ReactNode;
  /** Undefined when no console is connected in this tab. */
  onCtrlAltDel: (() => void) | undefined;
  onExit: () => void;
}

/** Shows itself for a moment, then waits at the top edge until pointed at. */
export function FullScreenBar({ children, onCtrlAltDel, onExit }: Props) {
  const [intro, setIntro] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), INTRO_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      className={intro ? 'full-screen-bar shown' : 'full-screen-bar'}
      role="region"
      aria-label="Full screen controls"
    >
      {children}
      <button type="button" title="Ctrl+Alt+Ins" disabled={!onCtrlAltDel} onClick={onCtrlAltDel}>
        Send Ctrl+Alt+Del
      </button>
      <button type="button" className="primary" title="Ctrl+Alt+Enter" onClick={onExit}>
        Exit full screen
      </button>
      {intro && <span className="muted">or press Ctrl+Alt+Enter</span>}
    </div>
  );
}
