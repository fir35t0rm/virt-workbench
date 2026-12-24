/** Reply of GET /access/permissions: path, then privilege, then 1 if it applies below the path. */
export type PermissionMap = Record<string, Record<string, number>>;

/**
 * Works out whether the user holds a privilege on a path. The closest listed
 * path decides. This only controls what the screens offer: the host still
 * checks every request.
 */
export function hasPrivilege(map: PermissionMap, path: string, privilege: string): boolean {
  let current = path;
  while (true) {
    const entry = map[current];
    if (entry) {
      const value = entry[privilege];
      return current === path ? value !== undefined : value === 1;
    }
    if (current === '/') return false;
    current = current.slice(0, current.lastIndexOf('/')) || '/';
  }
}
