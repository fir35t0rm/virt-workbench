/** Backups of a guest: whole copies on a storage for backups. */

export const BACKUP_MODES = ['snapshot', 'suspend', 'stop'] as const;
export type BackupMode = (typeof BACKUP_MODES)[number];

export interface Backup {
  /** Its name on the storage. */
  volume: string;
  storage: string;
  /** In milliseconds. */
  taken: number;
  /** In bytes. */
  size: number;
  /** Plain text. */
  notes: string;
  /** Can't be deleted until someone takes this off in Proxmox VE. */
  isProtected: boolean;
}

export interface BackupStorage {
  id: string;
  /** In bytes, or null if the host does not say. */
  free: number | null;
}

export interface BackupList {
  backups: Backup[];
  /** Where the account may put backups. */
  storages: BackupStorage[];
  /** Storages that did not answer, so their backups are missing here. */
  unread: string[];
  /** Disks of the guest that a backup leaves out. */
  leftOut: string[];
}

export interface NewBackup {
  storage: string;
  mode: BackupMode;
  notes: string;
  isProtected: boolean;
}

/** Sent while the host works on a backup. */
export interface BackupProgress {
  server: string;
  vmid: number;
  /** New lines of the host's log. */
  lines: string[];
  /** The latest, or null if the host has not said. It says so for virtual machines only. */
  percent: number | null;
}
