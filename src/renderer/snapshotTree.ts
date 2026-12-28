import type { Snapshot, SnapshotList } from '../shared/snapshots.ts';

export interface SnapshotRow {
  /** Null for the guest as it is now. */
  snapshot: Snapshot | null;
  /** How far to indent it. Goes up only where the history splits, so a long line stays readable. */
  depth: number;
}

/** Puts snapshots in the order of the guest's history, each after the one it was made from. */
export function snapshotRows({ snapshots, currentParent }: SnapshotList): SnapshotRow[] {
  const names = new Set(snapshots.map((item) => item.name));
  const parentOf = (name: string | null) => (name !== null && names.has(name) ? name : null);
  const seen = new Set<string>();
  const rows: SnapshotRow[] = [];

  function add(parent: string | null, depth: number): void {
    const children = snapshots
      .filter((item) => parentOf(item.parent) === parent && !seen.has(item.name))
      .sort((a, b) => a.taken - b.taken);
    const here = parentOf(currentParent) === parent;
    const inner = children.length + Number(here) > 1 && parent !== null ? depth + 1 : depth;
    for (const child of children) {
      seen.add(child.name);
      rows.push({ snapshot: child, depth: inner });
      add(child.name, inner);
    }
    if (here) rows.push({ snapshot: null, depth: inner });
  }

  add(null, 0);
  // Parents that point at each other would otherwise hide their snapshots.
  for (const item of snapshots) if (!seen.has(item.name)) rows.push({ snapshot: item, depth: 0 });
  if (!rows.some((row) => row.snapshot === null)) rows.push({ snapshot: null, depth: 0 });
  return rows;
}
