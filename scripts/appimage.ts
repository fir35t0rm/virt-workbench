/**
 * Keeps electron-builder's six extra Linux libraries out of the AppImage. The app does not use
 * them, and two are under the GPL. electron-builder.yml runs these functions.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** The same as "toolsets" in electron-builder.yml. */
const TOOLS = '1.0.3';
/**
 * The program at the start of every AppImage, which opens the file and runs the app. This is
 * release 20251108 of https://github.com/AppImage/type2-runtime. Its parts are credited in
 * scripts/notices.ts, so check them again before changing this.
 */
const STARTER = '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d';

interface Tools {
  mksquashfs: string;
  runtime: string;
  runtimeLibraries: string;
}
interface Build {
  targetPresentableName: string;
  arch: number;
}

let copy = '';

/** Runs before each file is made. Points electron-builder at a copy of its tools without the libraries. */
export async function artifactBuildStarted({ targetPresentableName, arch }: Build): Promise<void> {
  if (targetPresentableName !== 'AppImage') return;
  const { getAppImageTools } = createRequire(import.meta.url)('app-builder-lib/out/toolsets/linux.js') as {
    getAppImageTools(version: string, arch: number): Promise<Tools>;
  };
  const tools = await getAppImageTools(TOOLS, arch);
  const starter = createHash('sha256').update(fs.readFileSync(tools.runtime)).digest('hex');
  if (starter !== STARTER) {
    throw new Error('The AppImage starter has changed. Check its parts and licences, then update scripts/appimage.ts and scripts/notices.ts.');
  }
  const folder = path.dirname(tools.mksquashfs);
  copy = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-tools-'));
  fs.cpSync(folder, copy, { recursive: true, verbatimSymlinks: true });
  const libraries = path.join(copy, path.relative(folder, tools.runtimeLibraries));
  fs.rmSync(libraries, { recursive: true });
  fs.mkdirSync(libraries);
  process.env.APPIMAGE_TOOLS_PATH = copy;
}

/** Runs at the end. Opens each finished AppImage to make sure that no library was added. */
export function afterAllArtifactBuild({ artifactPaths }: { artifactPaths: string[] }): string[] {
  if (copy) fs.rmSync(copy, { recursive: true, force: true });
  for (const file of artifactPaths.filter((item) => item.endsWith('.AppImage'))) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-check-'));
    try {
      execFileSync(path.resolve(file), ['--appimage-extract'], { cwd: work, stdio: 'ignore' });
      const added = path.join(work, 'squashfs-root', 'usr', 'lib');
      const found = fs.existsSync(added) ? fs.readdirSync(added) : [];
      if (found.length > 0) throw new Error(`The AppImage has libraries that are not credited: ${found.join(', ')}`);
      console.log('  • AppImage checked: it has no added libraries');
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  return [];
}
