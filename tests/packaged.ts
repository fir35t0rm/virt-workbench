/**
 * Checks a packaged program against the mock host: sign in, open a VM and a
 * container, and look inside the package for files that must not be there.
 *
 *   npm run dist        (on Linux: npm run dist:linux)
 *   node tests/packaged.ts
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { readServers, SERVERS_FILE } from './live/servers.ts';
import { PASSWORD, startMockHost } from './mockHost.ts';
import { signIn } from './ui/startApp.ts';

const windows = process.platform === 'win32';
const built = path.resolve('release', windows ? 'win-unpacked' : 'linux-unpacked');
const programName = windows ? 'Virt Workbench.exe' : 'virt-workbench';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'packaged test-'));

// The package lists its files by name at the start, so a plain search finds them.
const contents = fs.readFileSync(path.join(built, 'resources', 'app.asar')).toString('latin1');
for (const name of ['test-servers', 'tests', 'mockHost', 'node_modules/react', 'node_modules/marked']) {
  assert.equal(contents.includes(`"${name}`), false, `${name} is in the package.`);
}
const haveServers = fs.existsSync(SERVERS_FILE);
if (haveServers) {
  for (const { name, password, hosts } of readServers()) {
    for (const secret of [password, ...hosts]) {
      assert.equal(contents.includes(secret), false, `The package holds details of ${name}.`);
    }
  }
}
console.log(
  haveServers
    ? 'Package holds no test files, passwords or server addresses.'
    : 'Package holds no test files. There is no test-servers.yaml, so passwords were not searched for.',
);

for (const name of ['THIRD-PARTY-NOTICES.txt', 'LICENSE.virt-workbench.txt', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) {
  assert.ok(fs.statSync(path.join(built, name)).size > 0, `${name} is missing.`);
}
console.log('Package has the licence notices.');

// Run a copy from a folder with a space in its name, as an installed program may be.
const folder = path.join(work, 'Virt Workbench');
fs.cpSync(built, folder, { recursive: true });

// It must stop, and say why, if it is started with the sandbox off.
const unsafe = spawn(
  path.join(folder, programName),
  ['--no-sandbox', `--user-data-dir=${path.join(work, 'unsafe')}`],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const unsafeEnded = new Promise((resolve) => unsafe.on('exit', resolve));
try {
  await new Promise<void>((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('It did not stop without the sandbox.')), 20_000);
    unsafe.stderr.on('data', (data) => {
      output += String(data);
      if (!output.includes('cannot start safely')) return;
      clearTimeout(timer);
      resolve();
    });
  });
  console.log('Program refuses to start without the sandbox.');
} finally {
  // Its message stays open until someone closes it.
  unsafe.kill();
  await unsafeEnded;
}

const port = await new Promise<number>((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = probe.address() as AddressInfo;
    probe.close(() => resolve(free));
  });
});
const mock = await startMockHost();
// Started in the way that the Windows portable version starts it, which says where its .exe is.
// The small drive letter once made the app refuse its own page.
const program = spawn(
  path.join(folder, programName).replace(/^[A-Z]:/, (drive) => drive.toLowerCase()),
  [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(work, 'profile')}`],
  { stdio: 'ignore', env: { ...process.env, PORTABLE_EXECUTABLE_DIR: work } },
);
const ended = new Promise((resolve) => program.on('exit', resolve));

let browser: Browser | undefined;
try {
  const deadline = Date.now() + 20_000;
  while (!browser) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
    if (!browser && Date.now() > deadline) throw new Error('The program did not start.');
    if (!browser) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const context = browser.contexts()[0]!;
  const page = context.pages()[0] ?? (await context.waitForEvent('page'));
  page.setDefaultTimeout(10_000);
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));

  await page.getByRole('heading', { name: 'Virt Workbench' }).waitFor();
  await page.getByRole('button', { name: 'Connect to a server' }).click();
  await signIn(page, mock);
  await page.locator('[data-vmid="101"]').click();
  await page.locator('[data-panel="101"] [data-state=connected]').waitFor();
  await page.locator('[data-vmid="201"]').click();
  await page.locator('[data-panel="201"]').getByText('dns-01 login:').waitFor();
  assert.deepEqual(problems, []);
  console.log('Program starts, signs in, and opens a VM and a container.');
  const saved = fs.readFileSync(path.join(work, 'Virt-Workbench-Portable-Data', 'hosts.json'), 'utf8');
  assert.ok(saved.includes(String(mock.target.port)) && !saved.includes(PASSWORD));
  console.log('Portable version keeps its settings beside it.');
  console.log('PASS');
} finally {
  await browser?.close().catch(() => {});
  program.kill();
  await ended;
  mock.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
