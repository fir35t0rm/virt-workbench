import type { Guest } from '../shared/types.ts';

export const SORTS = { id: 'By ID', name: 'By name', status: 'By status', type: 'By type' };
export type Sort = keyof typeof SORTS;

type Sorted = Pick<Guest, 'vmid' | 'name' | 'status' | 'type'>;

/** Running guests first and stopped ones last, with any others, such as paused, between them. */
const place = (status: string) => (status === 'running' ? 0 : status === 'stopped' ? 2 : 1);

const COMPARE: Record<Sort, (a: Sorted, b: Sorted) => number> = {
  id: () => 0,
  // "web-2" goes before "web-10".
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  status: (a, b) => place(a.status) - place(b.status) || a.status.localeCompare(b.status),
  // Virtual machines first.
  type: (a, b) => Number(a.type === 'lxc') - Number(b.type === 'lxc'),
};

/** Guests that are alike go by ID. */
export function sortGuests<T extends Sorted>(guests: T[], by: Sort): T[] {
  return guests.toSorted((a, b) => COMPARE[by](a, b) || a.vmid - b.vmid);
}

const STORED = 'guestSort';

export function storedSort(): Sort {
  const stored = localStorage.getItem(STORED) ?? '';
  return Object.hasOwn(SORTS, stored) ? (stored as Sort) : 'id';
}

export const storeSort = (sort: Sort) => localStorage.setItem(STORED, sort);
