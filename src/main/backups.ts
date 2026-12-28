/** Checks a new backup before it is sent, and reads the host's replies about backups. */
import { BACKUP_MODES, type Backup, type NewBackup } from '../shared/backups.ts';
import { isOn, labelDevice, parse } from './guestSettings.ts';

export interface StorageReply {
  storage: string;
  type?: string;
  avail?: number;
  active?: number;
}

export interface BackupReply {
  volid: string;
  size?: number;
  ctime?: number;
  notes?: string;
  protected?: number | boolean;
}

/** The longest the host takes. */
const MAX_NOTES = 1024;

export function readBackup(storage: string, reply: BackupReply): Backup {
  return {
    volume: reply.volid,
    storage,
    taken: (reply.ctime ?? 0) * 1000,
    size: reply.size ?? 0,
    notes: (reply.notes ?? '').trim(),
    isProtected: Boolean(reply.protected),
  };
}

/**
 * Names the disks that a backup leaves out. The host includes a virtual machine's disks unless told
 * not to, but a container's extra disks only if told to.
 */
export function disksLeftOut(type: 'qemu' | 'lxc', config: Record<string, unknown>): string[] {
  const pattern = type === 'lxc' ? /^mp\d+$/ : /^(ide|sata|scsi|virtio)\d+$/;
  return Object.keys(config)
    .filter((key) => pattern.test(key))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .flatMap((key) => {
      const line = String(config[key]);
      const { first, options } = parse(line);
      if (options.get('media') === 'cdrom') return [];
      const backup = options.get('backup');
      const source = first || (options.get('volume') ?? '');
      // A folder of the host is never included.
      const included = type === 'lxc' ? isOn(backup) && !source.startsWith('/') : backup === undefined || isOn(backup);
      if (included) return [];
      const folder = options.get('mp');
      return [labelDevice(type, key, line) + (folder ? ` at ${folder}` : '')];
    });
}

/** Gives what to send for a backup. `storage` is the host's own entry for the chosen one. */
export function buildBackup(vmid: number, backup: NewBackup, storage: StorageReply): Record<string, string> {
  if (!BACKUP_MODES.includes(backup.mode)) throw new Error('Choose how to back up.');
  // The host takes one line, with these two written in this way.
  const notes = String(backup.notes ?? '').trim().replaceAll('\\', '\\\\').replace(/\r?\n/g, '\\n');
  if (notes.length > MAX_NOTES) throw new Error(`The notes are too long. The most is ${MAX_NOTES} characters.`);
  return {
    vmid: String(vmid),
    storage: storage.storage,
    mode: backup.mode,
    // Without this, the host deletes older backups that the storage's retention does not cover.
    remove: '0',
    // Proxmox Backup Server has its own.
    ...(storage.type !== 'pbs' && { compress: 'zstd' }),
    ...(notes && { 'notes-template': notes }),
    ...(backup.isProtected === true && { protected: '1' }),
  };
}

/** Finds the latest "INFO:  45% (14.4 GiB of 32.0 GiB)" in the log of a virtual machine's backup. */
export function readPercent(lines: string[]): number | null {
  const found = lines.findLast((line) => /^INFO:\s+\d{1,3}% \(/.test(line));
  return found === undefined ? null : Number(/(\d+)%/.exec(found)![1]);
}
