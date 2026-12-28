/**
 * REVERTS REAL GUESTS, through the built app. Use guests made for testing, and only with their
 * owner's agreement: whatever happens in a guest between a snapshot and reverting to it is lost.
 *
 * It takes a snapshot, switches "start at boot", reverts, and checks that the setting went back.
 * For a VM it does this with and without the memory. It starts a guest that is off, and shuts it
 * down again. It deletes only the snapshots it made, and never changes notes, because Proxmox VE
 * does not bring those back.
 *
 *   npm run test:live:snapshots -- lab 101 102     the server and every guest must be named
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import type { EditableSettings } from '../../src/shared/edit.ts';
import type { Result } from '../../src/shared/types.ts';
import { connect } from './connect.ts';
import { pickServer, readServers, SERVERS_FILE, TESTING_FOLDER } from './servers.ts';

/** Names of the snapshots made here start with this. */
const PREFIX = 'vw-test-';
/** Time for a guest to start up, so that it can shut down cleanly. */
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 50_000);
const TASK_WAIT_MS = 300_000;

const [name, ...ids] = process.argv.slice(2);
if (!name || ids.length === 0 || !ids.every((id) => /^\d+$/.test(id))) {
  throw new Error('Name the server and the guests, such as: lab 101 102');
}
// Another file can be given to rehearse against the mock host.
const server = pickServer(readServers(process.env.TEST_SERVERS_FILE ?? SERVERS_FILE), name);

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
/** The digest differs after each change. */
const values = ({ digest: _digest, ...rest }: EditableSettings) => JSON.stringify(rest);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-live-'));
const app = await _electron.launch({
  executablePath: electronPath as unknown as string,
  args: ['.', `--user-data-dir=${profile}`],
  timeout: 20_000,
});
let failures = 0;
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => console.log(`[page error] ${error.message}`));
  console.log(name);
  const address = await connect(page, server);
  for (const id of ids) {
    try {
      await tryGuest(page, address, Number(id));
    } catch (error) {
      failures++;
      console.log(`  ${id}: FAILED. ${(error as Error).message.split('\n')[0]}`);
    }
  }
} catch (error) {
  failures++;
  console.log(`  ${(error as Error).message.split('\n')[0]}`);
} finally {
  await app.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failures === 0 ? 'PASS' : `NOT PASSED: ${failures} problems.`);
if (failures > 0) process.exitCode = 1;

async function tryGuest(page: Page, address: string, vmid: number): Promise<void> {
  const at = [address, vmid] as const;
  const log = (text: string) => console.log(`  ${vmid}: ${text}`);
  const guest = async () => {
    const found = take(await page.evaluate((a) => window.api.listGuests(a), address)).find((item) => item.vmid === vmid);
    if (!found) throw new Error('It is not listed.');
    return found;
  };
  const read = async () => take(await page.evaluate(([a, v]) => window.api.editableSettings(a, v), at));
  const list = async () => take(await page.evaluate(([a, v]) => window.api.snapshots(a, v), at));

  const row = page.locator(`[data-server="${address}"] [data-vmid="${vmid}"]`);
  const connected = page.locator(`[id="panel-${address}/${vmid}"] [data-state=connected]`);
  const dialog = page.getByRole('dialog', { name: /^Snapshots of/ });
  const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

  /** Waits until the host has finished. A failure shows in the window. */
  async function finish(since: number, what: string): Promise<void> {
    await row.getByText('…').waitFor({ timeout: 5000 }).catch(() => {});
    await row.getByText(/· (running|stopped)/).waitFor({ timeout: TASK_WAIT_MS });
    await page.waitForTimeout(800);
    const alert = dialog.getByRole('alert');
    if (await alert.isVisible()) throw new Error(`${what}: ${await alert.textContent()}`);
    log(`${what} in ${seconds(since)}`);
  }
  async function open(): Promise<void> {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Snapshots', exact: true }).click();
    await dialog.locator('[data-snapshot=""]').waitFor();
  }
  async function close(): Promise<void> {
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.waitFor({ state: 'detached' });
  }
  async function power(label: 'Start' | 'Shut down', until: string): Promise<void> {
    const since = Date.now();
    await row.click();
    await page.getByRole('toolbar').getByRole('button', { name: label, exact: true }).click();
    if (label !== 'Start') await page.getByRole('dialog').getByRole('button', { name: label }).click();
    await row.getByText(`· ${until}`).waitFor({ timeout: TASK_WAIT_MS });
    const banner = page.locator('.banner[role=alert]');
    if (await banner.isVisible()) throw new Error((await banner.locator('span').textContent()) ?? label);
    log(`${until} after ${seconds(since)}`);
  }

  const start = await guest();
  const before = await read();
  const { problem, snapshots } = await list();
  const ready = start.canSnapshot && start.canRevert && start.canPower && start.canEdit.includes('options');
  if (!ready || problem) throw new Error(`Nothing was done. ${problem || 'The account lacks a privilege for this.'}`);
  if (snapshots.some((item) => item.name.startsWith(PREFIX))) {
    throw new Error(`Nothing was done. It still has snapshots called ${PREFIX}… from an earlier test.`);
  }
  log(`${start.status}, with ${snapshots.length} snapshots of its own`);

  async function takeAndRevert(part: string, memory: boolean): Promise<void> {
    await open();
    await dialog.getByRole('button', { name: 'Take snapshot' }).click();
    await dialog.locator('[name=snapshotName]').fill(PREFIX + part);
    const memoryToo = dialog.locator('[name=memoryToo]');
    if ((await memoryToo.count()) > 0) await memoryToo.setChecked(memory);
    let since = Date.now();
    await dialog.locator('form').getByRole('button', { name: 'Take snapshot' }).click();
    await finish(since, `took "${part}"`);
    const made = (await list()).snapshots.find((item) => item.name === PREFIX + part);
    if (!made?.complete || made.hasMemory !== memory) throw new Error('The snapshot is not as expected.');

    const { digest } = await read();
    const change = { startAtBoot: !before.startAtBoot };
    take(await page.evaluate(([a, v, d, c]) => window.api.changeSettings(a, v, d, c), [...at, digest, change] as const));
    if ((await read()).startAtBoot === before.startAtBoot) throw new Error('The setting was not changed.');

    await dialog.locator(`[data-snapshot="${PREFIX}${part}"]`).click();
    const startAfter = dialog.locator('[name=startAfter]');
    if ((await startAfter.count()) > 0) await startAfter.check();
    await dialog.getByRole('button', { name: 'Revert to this' }).click();
    since = Date.now();
    const question = page.getByRole('dialog', { name: new RegExp(`^Revert ${vmid} .* to "${PREFIX}${part}"`) });
    await question.getByRole('button', { name: 'Revert' }).click();
    await finish(since, `reverted to "${part}"`);
    await page.screenshot({ path: path.join(TESTING_FOLDER, 'test-results', `${name}-${vmid}-snapshot-${part}.png`) });
    await close();
    if (values(await read()) !== values(before)) throw new Error('The settings did not go back.');
    if ((await guest()).status !== 'running') throw new Error('It is not running after reverting.');
    await connected.waitFor({ state: 'attached', timeout: 60_000 });
    log('  its settings went back, it is running, and its console connected again by itself');
  }

  let problemFound: unknown;
  try {
    if (start.status !== 'running') {
      await power('Start', 'running');
      await page.waitForTimeout(SETTLE_MS);
    } else await row.click();
    await connected.waitFor({ state: 'attached', timeout: 60_000 });
    if (start.type === 'qemu') await takeAndRevert('memory', true);
    await takeAndRevert('disks', false);
  } catch (error) {
    problemFound = error;
    log(`PROBLEM. ${(error as Error).message.split('\n')[0]}`);
  }
  // Whatever happened, take away the snapshots made here, and no others.
  if (await dialog.isVisible()) await close();
  const mine = (await list()).snapshots.filter((item) => item.name.startsWith(PREFIX));
  if (mine.length > 0) await open();
  for (const snapshot of mine) {
    await dialog.locator(`[data-snapshot="${snapshot.name}"]`).click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    const since = Date.now();
    const question = page.getByRole('dialog', { name: new RegExp(`^Delete the snapshot "${snapshot.name}" of ${vmid} `) });
    await question.getByRole('button', { name: 'Delete' }).click();
    await finish(since, `deleted "${snapshot.name}"`);
  }
  if (mine.length > 0) await close();
  if (start.status !== 'running' && (await guest()).status === 'running') {
    await page.waitForTimeout(SETTLE_MS);
    await power('Shut down', 'stopped');
  }
  const same = values(await read()) === values(before);
  const left = (await list()).snapshots.length;
  log(`settings and notes as before: ${same}. Snapshots: ${left}. It is ${(await guest()).status}.`);
  if (problemFound) throw problemFound;
  if (!same || left !== snapshots.length) throw new Error('It is not as it was before.');
}
