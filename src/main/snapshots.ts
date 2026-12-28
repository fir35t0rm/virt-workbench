/** Reads the host's list of snapshots, and checks a new one before it is sent. */
import type { NewSnapshot, SnapshotList } from '../shared/snapshots.ts';

/** One entry of GET {guest}/snapshot. The one called "current" is the guest as it is now. */
export interface SnapshotReply {
  name: string;
  description?: string;
  snaptime?: number;
  vmstate?: number | boolean;
  parent?: string;
  /** Set while the host makes or deletes it, and left behind if that fails. */
  snapstate?: string;
  running?: number;
}

const NAME = /^[a-z][a-z0-9_-]{1,39}$/i;
/** Proxmox VE keeps these for itself. */
const RESERVED = ['current', 'pending', 'vzdump'];
const MAX_NOTES = 8192;

export function readSnapshots(reply: SnapshotReply[], possible: boolean): SnapshotList {
  const current = reply.find((item) => item.name === 'current');
  return {
    snapshots: reply
      .filter((item) => item !== current)
      .map((item) => ({
        name: item.name,
        notes: (item.description ?? '').trim(),
        taken: (item.snaptime ?? 0) * 1000,
        hasMemory: Boolean(item.vmstate),
        parent: item.parent ?? null,
        complete: !item.snapstate,
      })),
    currentParent: current?.parent ?? null,
    running: Boolean(current?.running),
    problem: possible
      ? ''
      : "This guest can't have snapshots. The storage of one of its disks may not support them, or it uses a folder of the host.",
  };
}

/** Gives what to send to take a snapshot. */
export function buildSnapshot({ name, notes, withMemory }: NewSnapshot, type: 'qemu' | 'lxc'): Record<string, string> {
  if (!NAME.test(String(name))) {
    throw new Error('The name needs 2 to 40 letters, numbers, hyphens or underscores, and must start with a letter.');
  }
  if (RESERVED.includes(name.toLowerCase())) throw new Error(`Proxmox VE uses the name "${name}" itself. Choose another.`);
  return {
    snapname: name,
    ...checkNotes(notes),
    ...(withMemory === true && type === 'qemu' && { vmstate: '1' }),
  };
}

export function checkNotes(notes: unknown): { description?: string } {
  const text = String(notes ?? '');
  if (text.length > MAX_NOTES) throw new Error(`The notes are too long. The most is ${MAX_NOTES} characters.`);
  return text ? { description: text } : {};
}
