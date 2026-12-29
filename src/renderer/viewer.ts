/**
 * What came of copying in a guest: its text is now on this PC's clipboard, or was there already, or
 * no text came, or this PC's clipboard did not take it.
 */
export type CopyResult = 'copied' | 'already' | 'nothing' | 'refused';

/** One connected console, whatever kind it is. */
export interface Viewer {
  focus(): void;
  close(): void;
  /** Fit the picture to the tab or show it at its real size. Terminals ignore this. */
  setScale(on: boolean): void;
  /** Shows the screen as a small picture that ignores the keyboard and mouse. */
  setPreview(on: boolean): void;
  /** Missing for terminals. */
  sendCtrlAltDel?(): void;
  /** Missing if the guest is not set up to share its clipboard with this kind of console. */
  shareClipboard?(on: boolean): void;
  /** Copies what is selected in the guest. Missing for a VM as above. */
  copy?(): Promise<CopyResult>;
  /** Puts a text in a terminal at once. Missing for VMs. */
  paste?(text: string): void;
  /** Types a text as key presses. Missing for terminals. */
  typeText?(text: string, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void>;
}

export interface ViewerEvents {
  onConnect(): void;
  onClose(reason: string): void;
  /** Whether the app takes Ctrl+Shift+C and Ctrl+Shift+V in a VM's console, or the VM gets them. */
  takesCopyKeys(): boolean;
  onCopyKey(key: 'copy' | 'paste'): void;
  /** Says whether the text on this PC's clipboard is too long for the guest. */
  onTooLong(tooLong: boolean): void;
}
