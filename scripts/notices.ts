/**
 * Writes THIRD-PARTY-NOTICES.txt from the installed packages, and the text that the
 * Windows installer shows.
 *
 *   npm run notices
 *
 * It stops if the app ships a component that is not listed here, so that a new
 * one gets its licence checked first. Look inside the package too: some files
 * carry credits that its main licence file leaves out.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
export const NOTICES_FILE = path.join(ROOT, 'THIRD-PARTY-NOTICES.txt');
export const INSTALLER_FILE = path.join(import.meta.dirname, 'installer-licence.txt');

interface Component {
  name: string;
  licence: string;
  source: string;
  /** Files in the package that hold the notices to repeat. */
  files: string[];
  /** Notices found only in comments, by file. The whole comment is repeated. */
  comments?: string[];
  note?: string;
}

const COMPONENTS: Record<string, Component> = {
  '@novnc/novnc': {
    name: 'noVNC',
    licence: 'MPL-2.0',
    source: 'https://github.com/novnc/noVNC',
    files: ['AUTHORS', 'LICENSE.txt', 'docs/LICENSE.MPL-2.0', 'vendor/pako/LICENSE'],
    comments: ['core/crypto/des.js'],
    note:
      'Only the core library is included, without changes. Its source code is available under\n' +
      'the Mozilla Public License 2.0 at the address above, and in the package at\n' +
      'https://registry.npmjs.org/@novnc/novnc/-/novnc-{version}.tgz\n' +
      'It includes pako (MIT) and an encryption routine with its own notices. Both are below.',
  },
  '@xterm/xterm': {
    name: 'xterm.js',
    licence: 'MIT',
    source: 'https://github.com/xtermjs/xterm.js',
    files: ['LICENSE'],
    note:
      'Includes code from Visual Studio Code, Copyright (c) Microsoft Corporation, under the same\n' +
      'MIT License, and is based on a terminal by Fabrice Bellard, Copyright (c) 2011, used with\n' +
      'permission.',
  },
  '@xterm/addon-fit': {
    name: 'xterm.js fit addon',
    licence: 'MIT',
    source: 'https://github.com/xtermjs/xterm.js',
    files: ['LICENSE'],
  },
  marked: { name: 'Marked', licence: 'MIT', source: 'https://github.com/markedjs/marked', files: ['LICENSE'] },
  react: { name: 'React', licence: 'MIT', source: 'https://github.com/react/react', files: ['LICENSE'] },
  'react-dom': { name: 'React DOM', licence: 'MIT', source: 'https://github.com/react/react', files: ['LICENSE'] },
  scheduler: { name: 'React Scheduler', licence: 'MIT', source: 'https://github.com/react/react', files: ['LICENSE'] },
  ws: { name: 'ws', licence: 'MIT', source: 'https://github.com/websockets/ws', files: ['LICENSE'] },
};

const LINE = '='.repeat(80);

/** The parts of the AppImage starter. scripts/appimage.ts makes sure that it is the version checked here. */
const STARTER_PARTS: { name: string; licence: string; source: string; file: string; note?: string }[] = [
  {
    name: 'AppImage type 2 runtime 20251108',
    licence: 'MIT',
    source: 'https://github.com/AppImage/type2-runtime/tree/20251108',
    file: 'type2-runtime.txt',
    note:
      'Copyright (c) 2004-24 Simon Peter. Portions Copyright (c) 2007 Alexander Larsson. Portions from\n' +
      'WjCryptLib_Md5, originally written by Alexander Peslyak and modified by WaterJuice (public domain).',
  },
  {
    name: 'libfuse 3.15.0',
    licence: 'LGPL-2.1',
    source: 'https://github.com/libfuse/libfuse/releases/tag/fuse-3.15.0',
    file: 'libfuse.txt',
    note:
      'Copyright (C) 2001-2007 Miklos Szeredi. The other authors are listed at\n' +
      'https://github.com/libfuse/libfuse/blob/fuse-3.15.0/AUTHORS\n' +
      'The AppImage project changed one file, lib/mount.c. The change, and all that is needed to build\n' +
      'the starter again with another version of libfuse, are in the source of the runtime above.',
  },
  { name: 'squashfuse 0.5.2', licence: 'BSD-2-Clause', source: 'https://github.com/vasi/squashfuse/tree/0.5.2', file: 'squashfuse.txt' },
  { name: 'Zstandard 1.5.6', licence: 'BSD-3-Clause', source: 'https://github.com/facebook/zstd/tree/v1.5.6', file: 'zstd.txt' },
  { name: 'zlib 1.3.1', licence: 'Zlib', source: 'https://github.com/madler/zlib/tree/v1.3.1', file: 'zlib.txt' },
  { name: 'mimalloc', licence: 'MIT', source: 'https://github.com/microsoft/mimalloc', file: 'mimalloc.txt' },
  { name: 'musl 1.2.5', licence: 'MIT', source: 'https://musl.libc.org', file: 'musl.txt' },
];

/** Licences of parts that are not npm packages, kept beside this file. */
function licenceText(file: string): string {
  return fs.readFileSync(path.join(import.meta.dirname, file), 'utf8').replace(/\r\n/g, '\n').trim();
}

export function buildNotices(): string {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { version: string; license?: string; dev?: boolean }>;
  };
  const shipped = Object.entries(lock.packages).filter(([where, entry]) => where && !entry.dev);
  const sections = shipped.map(([where, { version, license }]) => {
    const name = where.replace(/^node_modules\//, '');
    const component = COMPONENTS[name];
    if (!component) throw new Error(`${name} has not been reviewed. Check its licence, then add it to scripts/notices.ts.`);
    if (license !== component.licence) {
      throw new Error(`${name} is now under "${license}", not ${component.licence}. Check it again.`);
    }
    const read = (file: string) => fs.readFileSync(path.join(ROOT, where, file), 'utf8').replace(/\r\n/g, '\n');
    const texts = [
      ...component.files.map((file) => [file, read(file)]),
      ...(component.comments ?? []).map((file) => {
        const comment = /\/\*[^]*?\*\//.exec(read(file))?.[0];
        if (!comment?.includes('Copyright')) throw new Error(`${name}: no notice found in ${file}.`);
        return [file, comment.replace(/^\s*\/?\*+\/? ?/gm, '')];
      }),
    ];
    return [
      LINE,
      `${component.name} ${version}`,
      `Licence: ${component.licence}`,
      `Source: ${component.source}`,
      ...(component.note ? ['', component.note.replace('{version}', version)] : []),
      ...texts.map(([file, text]) => `\n--- ${file} ---\n\n${text!.trim()}`),
      '',
    ].join('\n');
  });
  return [
    'THIRD-PARTY NOTICES FOR VIRT WORKBENCH',
    '',
    'Virt Workbench is Copyright (c) 2026 Harry Cox, under the MIT License. It includes the',
    'components below, which keep their own licences.',
    '',
    'Electron (MIT) and Chromium come with the program. Their notices are in',
    'LICENSE.electron.txt and LICENSES.chromium.html, in the same folder as this file.',
    '',
    ...sections,
    LINE,
    'Elevate (elevate.exe)',
    'Licence: MIT',
    'Source: https://github.com/jpassing/elevate',
    '',
    'Copyright (C) 2007 Johannes Passing, as recorded in the program. The author left the name',
    'blank in the licence text, which is repeated here as published.',
    '',
    'A small helper that electron-builder adds to Windows programs. The app does not use it.',
    '',
    licenceText('elevate-licence.txt'),
    '',
    LINE,
    'App icon: monitor',
    'Licence: MIT',
    'Source: https://github.com/tailwindlabs/heroicons/blob/v2.2.0/optimized/24/solid/computer-desktop.svg',
    '',
    'The app icon (build/icon.png in the source code) was made by Harry Cox from two icons, found',
    'through Iconstack (https://iconstack.io). The monitor is "computer-desktop" (solid) from',
    'Heroicons. Changed: resized, recoloured and joined to the bench.',
    '',
    licenceText('heroicons-licence.txt'),
    '',
    LINE,
    'App icon: bench',
    'Licence: Apache-2.0',
    'Source: https://github.com/Templarian/MaterialDesign/blob/master/svg/bench.svg',
    '',
    'The bench is "bench" from Material Design Icons by Pictogrammers. Changed: made thicker,',
    'resized, recoloured and joined to the monitor.',
    '',
    licenceText('apache-2.0-licence.txt'),
    '',
    LINE,
    'The AppImage starter (Linux only)',
    '',
    'Every AppImage begins with a small program that opens the file and runs the app. It is separate',
    'from Virt Workbench, and is made of the parts below.',
    '',
    ...STARTER_PARTS.flatMap(({ name, licence, source, file, note }) => [
      LINE,
      `AppImage starter: ${name}`,
      `Licence: ${licence}`,
      `Source: ${source}`,
      ...(note ? ['', note] : []),
      '',
      licenceText(path.join('appimage-licences', file)),
      '',
    ]),
  ].join('\n');
}

/**
 * The licence page of the Windows installer. It adds no terms to the MIT License.
 * Paragraphs are single lines, because the page is narrow and wraps them itself.
 */
export function buildInstallerText(): string {
  const list = [
    'Electron (MIT) and Chromium (several licences)',
    ...Object.values(COMPONENTS).map(({ name, licence }) => `${name} (${licence})`),
    'App icon: Heroicons (MIT) and Material Design Icons (Apache-2.0)',
  ];
  return [
    'Virt Workbench is free, open-source software. You may use, change and share it under the MIT License below.',
    '',
    fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n').trim(),
    '',
    '',
    'THIRD-PARTY COMPONENTS',
    '',
    'These parts were made by others and keep their own licences:',
    '',
    ...list.map((item) => `- ${item}`),
    '',
    'The full licences and notices, and where to get the source code of noVNC, are in THIRD-PARTY-NOTICES.txt, LICENSE.electron.txt and LICENSES.chromium.html. You will find them in the folder where the program is installed. The first is also in the app, under Help > About and credits > Full licence notices.',
    '',
    'Virt Workbench is not affiliated with or endorsed by Proxmox Server Solutions GmbH.',
    '',
  ].join('\n');
}

if (import.meta.main) {
  fs.writeFileSync(NOTICES_FILE, buildNotices());
  fs.writeFileSync(INSTALLER_FILE, buildInstallerText().replace(/\n/g, '\r\n'));
  console.log(`Wrote ${path.basename(NOTICES_FILE)} and ${path.basename(INSTALLER_FILE)}.`);
}
