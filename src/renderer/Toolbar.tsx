import type { ReactNode } from 'react';
import type { Guest, PowerAction } from '../shared/types.ts';
import { NO_GUEST, POWER_ACTIONS, powerProblem, type PowerActionInfo } from './guestActions.ts';

// Drawn for this project, so no icon licence applies.
const ICONS: Record<PowerAction, ReactNode> = {
  start: <path d="M6 4l10 6-10 6z" fill="currentColor" />,
  shutdown: <path d="M10 3v7M6 5.5a6 6 0 1 0 8 0" />,
  stop: <rect x="5" y="5" width="10" height="10" fill="currentColor" />,
  reboot: <path d="M15.5 10a5.5 5.5 0 1 1-1.8-4.1M14.5 2.5v4h-4" />,
};

interface Props {
  guest: Guest | undefined;
  busy: boolean;
  onAction: (guest: Guest, info: PowerActionInfo) => void;
  /** Whether the active tab shows its console, rather than the guest's settings. */
  consoleShown: boolean;
  /** Why the console cannot be shown or hidden, or an empty string. */
  consoleViewProblem: string;
  onConsoleView: () => void;
  /** Why full screen is unavailable, or an empty string. */
  fullScreenProblem: string;
  onFullScreen: () => void;
  onConnect: () => void;
  onSnapshots: () => void;
  onBackups: () => void;
  /** Names the guest the buttons act on. */
  label: string;
}

/** Acts on the selected guest. */
export function Toolbar({
  guest,
  busy,
  onAction,
  consoleShown,
  consoleViewProblem,
  onConsoleView,
  fullScreenProblem,
  onFullScreen,
  onConnect,
  onSnapshots,
  onBackups,
  label,
}: Props) {
  return (
    <div className="toolbar" role="toolbar" aria-label="Actions">
      <button
        type="button"
        className="icon"
        aria-label="Connect to server"
        title="Connect to server"
        onClick={onConnect}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M3 4h14v5H3zM6 6.5h.01M10 9v7M7 13h6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {POWER_ACTIONS.map((info) => {
        const problem = guest ? powerProblem(guest, info.action, busy) : NO_GUEST;
        return (
          <button
            key={info.action}
            type="button"
            className="icon"
            aria-label={info.label}
            // Not `disabled`, so the reason can still be reached by keyboard.
            aria-disabled={Boolean(problem)}
            title={problem ? `${info.label}: ${problem}` : info.label}
            onClick={() => {
              if (guest && !problem) onAction(guest, info);
            }}
          >
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
              <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                {ICONS[info.action]}
              </g>
            </svg>
          </button>
        );
      })}
      <button
        type="button"
        className="icon"
        aria-label="Snapshots"
        aria-disabled={!guest}
        title={guest ? 'Snapshots' : `Snapshots: ${NO_GUEST}`}
        onClick={() => {
          if (guest) onSnapshots();
        }}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M2.5 6h3.200l1.600-2.300h5.400L14.300 6h3.200v10.500h-15zM10 8a3.100 3.100 0 1 0 0 6.200 3.100 3.100 0 0 0 0-6.200z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        className="icon"
        aria-label="Backups"
        aria-disabled={!guest}
        title={guest ? 'Backups' : `Backups: ${NO_GUEST}`}
        onClick={() => {
          if (guest) onBackups();
        }}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M2.500 3h15v4h-15zM4 7v10h12V7M10 9.500v5M7.800 12.400L10 14.600l2.200-2.200"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        className="icon"
        aria-label="Show or hide console view"
        aria-pressed={consoleShown}
        aria-disabled={Boolean(consoleViewProblem)}
        title={`Show or hide console view${consoleViewProblem ? `: ${consoleViewProblem}` : ''}`}
        onClick={() => {
          if (!consoleViewProblem) onConsoleView();
        }}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M2.5 3.5h15v13h-15zM8 3.5v13M4.8 7h.9M4.8 10h.9M4.8 13h.9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <button
        type="button"
        className="icon"
        aria-label="Full screen"
        aria-disabled={Boolean(fullScreenProblem)}
        title={`Full screen${fullScreenProblem ? `: ${fullScreenProblem}` : ' (Ctrl+Alt+Enter)'}`}
        onClick={() => {
          if (!fullScreenProblem) onFullScreen();
        }}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <path
            d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <span className="muted">{label}</span>
    </div>
  );
}
