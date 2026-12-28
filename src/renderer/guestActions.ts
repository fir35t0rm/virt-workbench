import type { Guest, PowerAction } from '../shared/types.ts';

/** Tells guests apart across servers, because VM IDs repeat. */
export function guestKey(guest: Pick<Guest, 'server' | 'vmid'>): string {
  return `${guest.server}/${guest.vmid}`;
}

/** The address without the usual port. */
export function serverName(address: string): string {
  return address.replace(/:8006$/, '');
}

/** A label that fits on a tab: "pve1" for pve1.example.local, or the whole IP address. */
export function shortServerName(address: string): string {
  const name = serverName(address);
  return /^[\d.]+(:\d+)?$|^\[/.test(name) ? name : name.replace(/\.[^:]*/, '');
}

export interface PowerActionInfo {
  action: PowerAction;
  label: string;
  /** Shown beside the guest while the host works on it. */
  progress: string;
  /** What the user must know first. Actions without this run straight away. */
  warning?: string;
}

export const NO_GUEST = 'Select a guest first.';

export const POWER_ACTIONS: PowerActionInfo[] = [
  { action: 'start', label: 'Start', progress: 'starting…' },
  {
    action: 'shutdown',
    label: 'Shut down',
    progress: 'shutting down…',
    warning: 'The guest is asked to close down cleanly. Its services will go offline.',
  },
  {
    action: 'stop',
    label: 'Stop',
    progress: 'stopping…',
    warning:
      'This cuts the power straight away. Unsaved work may be lost and files may be damaged. Use Shut down if the guest still responds.',
  },
  {
    action: 'reboot',
    label: 'Reboot',
    progress: 'rebooting…',
    warning: 'The guest is asked to restart cleanly. Its services will be offline until it is back.',
  },
];

/** Why a power action is not available, or an empty string when it is. */
export function powerProblem(guest: Guest, action: PowerAction, busy: boolean): string {
  if (!guest.canPower) return 'You do not have permission to do this. It needs VM.PowerMgmt.';
  if (busy) return 'Another action is still running on this guest.';
  const running = guest.status === 'running';
  if (action === 'start') return running ? 'This guest is already running.' : '';
  return running ? '' : 'This guest is not running.';
}

/** Why the settings window cannot open, or an empty string when it can. */
export function editProblem(guest: Guest): string {
  if (guest.canEdit.length > 0) return '';
  return 'You do not have permission to do this. It needs a VM.Config privilege, such as VM.Config.Options.';
}

/** Why a console cannot open, or an empty string when it can. */
export function consoleProblem(guest: Guest): string {
  if (!guest.canConsole) {
    return 'You do not have permission to open this console. It needs VM.Console.';
  }
  if (guest.status !== 'running') return 'This guest is not running, so it has no console.';
  return '';
}
