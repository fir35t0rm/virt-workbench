/** Snapshots of a guest: how it was at one moment, to go back to. */

export interface Snapshot {
  name: string;
  /** Plain text that anyone who may take snapshots can write. */
  notes: string;
  /** In milliseconds. With the name, this tells a snapshot from a later one with the same name. */
  taken: number;
  /** Whether it has the memory too, so that a virtual machine carries on running. */
  hasMemory: boolean;
  /** The snapshot it was made after. Null for the first. */
  parent: string | null;
  /** False while the host works on it, or if that failed. */
  complete: boolean;
}

export interface SnapshotList {
  snapshots: Snapshot[];
  /** The snapshot that the guest carried on from. Null if there is none. */
  currentParent: string | null;
  running: boolean;
  /** Why no snapshot can be taken, or an empty string. */
  problem: string;
}

/** Says which snapshot is meant. */
export type SnapshotChoice = Pick<Snapshot, 'name' | 'taken'>;

export interface NewSnapshot {
  name: string;
  notes: string;
  /** Running virtual machines only. */
  withMemory: boolean;
}
