import fs from 'node:fs';
import path from 'node:path';

/**
 * Where the Windows portable version keeps its settings: a folder beside the program, so that they
 * move with it. Null if nothing can be saved there, such as on a read-only drive.
 */
export function portableDataFolder(programFolder: string, appName: string): string | null {
  const folder = path.join(programFolder, `${appName.replaceAll(' ', '-')}-Portable-Data`);
  try {
    fs.mkdirSync(folder, { recursive: true });
    // Windows can only tell whether a folder takes files by trying it.
    fs.rmdirSync(fs.mkdtempSync(path.join(folder, 'check-')));
    return folder;
  } catch {
    return null;
  }
}
