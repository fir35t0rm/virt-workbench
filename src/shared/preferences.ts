/** Minutes without input before the app signs out. There is no "never", by design. */
export const IDLE_CHOICES = [5, 15, 30, 60, 120, 240];
export const DEFAULT_IDLE_MINUTES = 30;

/** Electron's own names, so they can be passed on as they are. */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export const DEFAULT_THEME: Theme = 'system';

export interface Preferences {
  idleMinutes: number;
  theme: Theme;
  /** Whether Ctrl+Shift+C and Ctrl+Shift+V copy and paste in a VM's console, or go to the VM. */
  vmCopyKeys: boolean;
}
