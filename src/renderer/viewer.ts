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
}

export interface ViewerEvents {
  onConnect(): void;
  onClose(reason: string): void;
}
