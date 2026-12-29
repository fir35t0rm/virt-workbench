/**
 * MAKES REAL BACKUPS, through the built app, and leaves them on the storage. Only with the owner's
 * agreement, because they take up space. It uses the mode "Snapshot", so no guest is stopped, unless
 * other modes are named: "suspend" pauses the guest, and "stop" shuts it down and starts it again.
 * With "Snapshot", it first starts a backup of a VM and stops it partway. It checks that every
 * earlier backup is still there, and never deletes or restores one.
 *
 *   npm run test:live:backups -- lab nas 101 102     the server, the storage and every guest
 *   npm run test:live:backups -- lab nas 101 suspend stop
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { BACKUP_MODES, type BackupMode } from '../../src/shared/backups.ts';
import type { Result } from '../../src/shared/types.ts';
import { connect } from './connect.ts';
import { pickServer, readServers, SERVERS_FILE, TESTING_FOLDER } from './servers.ts';

const NOTES = 'Virt Workbench test';
const BACKUP_WAIT_MS = 60 * 60 * 1000;

const [name, storage, ...rest] = process.argv.slice(2);
const isMode = (word: string): word is BackupMode => (BACKUP_MODES as readonly string[]).includes(word);
const ids = rest.filter((word) => !isMode(word));
const named = rest.filter(isMode);
const modes: BackupMode[] = named.length > 0 ? named : ['snapshot'];
if (!name || !storage || ids.length === 0 || !ids.every((id) => /^\d+$/.test(id))) {
  throw new Error('Name the server, the storage and the guests, such as: lab nas 101 102');
}
// Another file can be given to rehearse against the mock host.
const server = pickServer(readServers(process.env.TEST_SERVERS_FILE ?? SERVERS_FILE), name);

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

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
  // A backup outlasts the usual time without input. Nobody is at the keyboard here.
  await page.evaluate(async () => {
    const preferences = await window.api.preferences();
    await window.api.setPreferences({ ...preferences, idleMinutes: 240 });
  });
  for (const [id, mode] of ids.flatMap((id) => modes.map((mode) => [id, mode] as const))) {
    try {
      await tryGuest(page, address, Number(id), mode);
    } catch (error) {
      failures++;
      console.log(`  ${id}, ${mode}: FAILED. ${(error as Error).message.split('\n')[0]}`);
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

async function tryGuest(page: Page, address: string, vmid: number, mode: BackupMode): Promise<void> {
  const at = [address, vmid] as const;
  const log = (text: string) => console.log(`  ${vmid}, ${mode}: ${text}`);
  const guest = async () => {
    const found = take(await page.evaluate((a) => window.api.listGuests(a), address)).find((item) => item.vmid === vmid);
    if (!found) throw new Error('It is not listed.');
    return found;
  };
  const list = async () => take(await page.evaluate(([a, v]) => window.api.backups(a, v), at));
  const dialog = page.getByRole('dialog', { name: /^Backups of/ });
  const picture = (part: string) =>
    page.screenshot({ path: path.join(TESTING_FOLDER, 'test-results', `${name}-${vmid}-${mode}-${part}.png`) });

  const start = await guest();
  if (mode !== 'snapshot' && start.status !== 'running') throw new Error('Nothing was done. This mode only means something while the guest runs.');
  const before = await list();
  log(`${start.status}. Earlier backups: ${before.backups.length}. Storages: ${before.storages.map((item) => item.id).join(', ') || 'none'}. Left out: ${before.leftOut.join(', ') || 'nothing'}`);
  if (!start.canBackup || !before.storages.some((item) => item.id === storage) || before.unread.includes(storage!)) {
    throw new Error('Nothing was done. The account or the storage is not ready.');
  }

  await page.locator(`[data-server="${address}"] [data-vmid="${vmid}"]`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Backups', exact: true }).click();
  const alert = dialog.getByRole('alert');
  async function begin(): Promise<number> {
    await dialog.getByRole('button', { name: 'Back up now', exact: true }).first().click();
    await dialog.locator('[name=backupStorage]').selectOption(storage!);
    await dialog.locator('[name=backupMode]').selectOption(mode);
    await dialog.locator('[name=backupNotes]').fill(NOTES);
    const since = Date.now();
    await dialog.locator('form').getByRole('button', { name: 'Back up now' }).click();
    if (mode === 'stop') await page.getByRole('dialog', { name: /^Stop and back up/ }).getByRole('button', { name: 'Back up' }).click();
    return since;
  }

  if (start.type === 'qemu' && mode === 'snapshot') {
    await begin();
    await dialog.locator('.log').getByText('INFO:').first().waitFor({ timeout: 120_000 });
    await dialog.getByRole('button', { name: 'Stop this backup' }).click();
    await alert.waitFor({ timeout: 120_000 });
    log(`stopped partway. The app says: ${await alert.textContent()}`);
    const { backups } = await list();
    if (backups.length !== before.backups.length) throw new Error('The stopped backup left something in the list.');
  }

  const since = await begin();
  const finished = dialog.getByText('The backup is finished.');
  /** What the sidebar showed along the way. */
  const seen = new Set<string>();
  const watch = setInterval(() => {
    void page
      .locator(`[data-vmid="${vmid}"] .muted`)
      .textContent()
      .then((text) => seen.add((text ?? '').split('· ')[1] ?? ''))
      .catch(() => {});
  }, 1000);
  try {
    await finished.or(alert).first().waitFor({ timeout: BACKUP_WAIT_MS });
  } finally {
    clearInterval(watch);
  }
  const lines = (await dialog.locator('.log').innerText()).split('\n');
  // What the server says it did to the guest, and for how long.
  for (const line of lines.filter((text) => /backup mode|suspend|resum|stopping|starting|down|online/i.test(text)).slice(0, 12)) log(line);
  await picture('finished');
  if (await alert.isVisible()) throw new Error(`${await alert.textContent()} Last line: ${lines.at(-1)}`);
  log(`backed up in ${Math.round((Date.now() - since) / 1000)} s, with ${lines.length} lines of log. The sidebar showed: ${[...seen].filter((text) => text.includes('…')).slice(0, 6).join(', ')}`);

  const after = await list();
  const isOld = (volume: string) => before.backups.some((item) => item.volume === volume);
  const added = after.backups.filter((item) => !isOld(item.volume));
  const kept = before.backups.every((item) => after.backups.some((other) => other.volume === item.volume));
  for (const item of added) log(`new: ${item.volume}, ${(item.size / 1024 ** 3).toFixed(2)} GiB, notes "${item.notes}"`);
  log(`every earlier backup is still there: ${kept}. The guest is ${(await guest()).status}.`);
  await dialog.locator('[data-backup]').first().click();
  await picture('list');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.waitFor({ state: 'detached' });
  if (!kept) throw new Error('An earlier backup is gone.');
  if (added.length !== 1 || added[0]!.notes !== NOTES || added[0]!.size === 0) throw new Error('The new backup is not as expected.');
  if ((await guest()).status !== start.status) throw new Error('The state of the guest is different.');
}
