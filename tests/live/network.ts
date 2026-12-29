/**
 * CHANGES THE NETWORK SETTINGS OF REAL GUESTS, through the built app, then puts them back. Use guests
 * made for testing, and only with their owner's agreement. A VM's first network adapter gets another
 * VLAN, so the VM is cut off for a moment. A container gets another host name, DNS server and search
 * domain. It never starts, stops or restarts anything.
 *
 *   npm run test:live:network -- lab 101 201     the server and every guest must be named
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import type { EditableSettings, SettingsChange } from '../../src/shared/edit.ts';
import type { Result } from '../../src/shared/types.ts';
import { connect } from './connect.ts';
import { pickServer, readServers, SERVERS_FILE, TESTING_FOLDER } from './servers.ts';

/** Not likely to be in use, so that the VM does not turn up on a real network. */
const VLAN = 3999;
/** Set aside for documentation, so nothing answers there. */
const DNS = '192.0.2.53';
const SEARCH = 'test.example';

const [name, ...ids] = process.argv.slice(2);
if (!name || ids.length === 0 || !ids.every((id) => /^\d+$/.test(id))) {
  throw new Error('Name the server and the guests, such as: lab 101 201');
}
// Another file can be given to rehearse against the mock host.
const server = pickServer(readServers(process.env.TEST_SERVERS_FILE ?? SERVERS_FILE), name);

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** What this test changes, in words. */
function describe({ type, name: host, dnsServers, searchDomains, adapters }: EditableSettings): string {
  if (type === 'lxc') return `host name ${host}, DNS ${dnsServers || 'as the server'}, search ${searchDomains || 'as the server'}`;
  return `${adapters[0]?.bridge}, VLAN ${adapters[0]?.vlan ?? 'none'}`;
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
  const read = async () => take(await page.evaluate(([a, v]) => window.api.editableSettings(a, v), at));
  const waiting = async () => {
    const all = take(await page.evaluate(([a, v]) => window.api.guestSettings(a, v), at));
    return [...all.devices, ...all.options].filter((item) => item.pending !== undefined).map((item) => `${item.label}: ${item.value}, then ${item.pending}`);
  };
  const find = async () => {
    const found = take(await page.evaluate((a) => window.api.listGuests(a), address)).find((item) => item.vmid === vmid);
    if (!found) throw new Error('It is not listed.');
    return found;
  };

  const guest = await find();
  const container = guest.type === 'lxc';
  const before = await read();
  const adapter = before.adapters[0];
  if (!guest.canEdit.includes('network')) throw new Error('Nothing was done. The account may not change its network.');
  if ((await waiting()).length > 0) throw new Error('Nothing was done, because changes already wait for a restart.');
  if (!container && !adapter) throw new Error('Nothing was done, because it has no network adapter.');
  log(`${guest.status}. Before: ${describe(before)}`);

  const dialog = page.getByRole('dialog');
  const save = async (values: Record<string, string>, picture: string) => {
    await page.locator(`[data-server="${address}"] [data-vmid="${vmid}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await dialog.locator(`[data-section="${container ? 'dns' : adapter!.id}"]`).click();
    for (const [field, value] of Object.entries(values)) await dialog.locator(`[name="${field}"]`).fill(value);
    await page.screenshot({ path: path.join(TESTING_FOLDER, 'test-results', `${name}-${vmid}-network-${picture}.png`) });
    await dialog.getByRole('button', { name: 'Save' }).click();
    const alert = dialog.getByRole('alert');
    await dialog.waitFor({ state: 'detached' }).catch(() => {});
    if (await alert.isVisible()) throw new Error(`Save failed: ${await alert.textContent()}`);
  };

  const wanted: Record<string, string> = container
    ? { name: `${before.name}-test`, dnsServers: DNS, searchDomains: SEARCH }
    : { vlan: String(VLAN) };
  const old: Record<string, string> = container
    ? { name: before.name, dnsServers: before.dnsServers!, searchDomains: before.searchDomains! }
    : { vlan: String(adapter!.vlan ?? '') };
  try {
    await save(wanted, 'changed');
    const during = await read();
    log(`changed: ${describe(during)}`);
    const right = container
      ? during.name === wanted.name && during.dnsServers === DNS && during.searchDomains === SEARCH
      : during.adapters[0]!.vlan === VLAN && during.adapters[0]!.bridge === adapter!.bridge;
    if (!right) throw new Error('The settings are not as they were entered.');
    log(`waiting for a restart: ${(await waiting()).join('. ') || 'nothing, so it counts already'}`);
    await save(old, 'back');
  } finally {
    let after = await read();
    const same = () => JSON.stringify({ ...after, digest: '' }) === JSON.stringify({ ...before, digest: '' });
    if (!same()) {
      // Without the window, in case that is what failed.
      const change: SettingsChange = container
        ? { name: before.name, dnsServers: before.dnsServers!, searchDomains: before.searchDomains! }
        : { adapters: { [adapter!.id]: { vlan: adapter!.vlan } } };
      const saved = await page.evaluate(
        ([a, v, digest, back]) => window.api.changeSettings(a, v, digest, back),
        [address, vmid, after.digest, change] as const,
      );
      if (!saved.ok) log(`COULD NOT PUT IT BACK: ${saved.error}`);
      after = await read();
    }
    const left = await waiting();
    if (!same() || left.length > 0) {
      failures++;
      log(`NOT PUT BACK. Now: ${describe(after)}. Waiting: ${left.join('. ') || 'nothing'}`);
    } else log(`put back: every setting is as it was, and nothing waits for a restart.`);
  }
  const { status } = await find();
  if (status !== guest.status) throw new Error(`It was ${guest.status}, and is ${status} now.`);
}
