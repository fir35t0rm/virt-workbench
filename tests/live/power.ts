/**
 * STARTS REAL GUESTS, through the built app, then shuts them down again. Only with their owner's
 * agreement. It opens each console and looks at the dimmed view, but never types or clicks in it.
 * It takes only guests that are off, one at a time, and never uses Stop, which cuts the power.
 *
 *   npm run test:live:power -- lab 101 102     the server and every guest must be named
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { connect } from './connect.ts';
import { pickServer, readServers, SERVERS_FILE, TESTING_FOLDER } from './servers.ts';

/** How long a console must stay connected. */
const WATCH_MS = 6000;
/** The host gives a guest one minute to shut down. */
const POWER_WAIT_MS = 100_000;

const [name, ...ids] = process.argv.slice(2);
if (!name || ids.length === 0 || !ids.every((id) => /^\d+$/.test(id))) {
  throw new Error('Name the server and the guests, such as: lab 101 102');
}
// Another file can be given to rehearse against the mock host.
const server = pickServer(readServers(process.env.TEST_SERVERS_FILE ?? SERVERS_FILE), name);
const output = path.join(TESTING_FOLDER, 'test-results');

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

  const guests = await list(page, address);
  const others = guests.filter((item) => item.canPower && !ids.includes(String(item.vmid)));
  console.log(`  The account sees: ${guests.map((item) => item.vmid).join(', ')}. Others it could start or stop: ${others.map((item) => item.vmid).join(', ') || 'none'}`);
  // Nothing starts unless every guest named is ready.
  for (const id of ids) {
    const guest = guests.find((item) => item.vmid === Number(id));
    const problem = !guest
      ? 'it is not listed'
      : guest.status !== 'stopped'
        ? `it is ${guest.status}, not stopped`
        : !guest.canPower || !guest.canConsole
          ? 'the account needs VM.PowerMgmt and VM.Console on it'
          : '';
    if (problem) throw new Error(`Nothing was started. ${id}: ${problem}.`);
  }

  for (const id of ids) {
    try {
      await tryGuest(page, address, id);
    } catch (error) {
      failures++;
      console.log(`  ${id}: FAILED. ${(error as Error).message.split('\n')[0]}`);
    }
    const status = await statusOf(page, address, id);
    if (status === 'stopped') continue;
    failures++;
    console.log(`  ${id}: STILL ${status.toUpperCase()}. It was not forced to stop. No more guests are started.`);
    break;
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

async function list(page: Page, address: string) {
  const result = await page.evaluate((server) => window.api.listGuests(server), address);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

async function statusOf(page: Page, address: string, id: string): Promise<string> {
  return (await list(page, address)).find((item) => item.vmid === Number(id))?.status ?? 'missing';
}

async function tryGuest(page: Page, address: string, id: string): Promise<void> {
  const row = page.locator(`[data-server="${address}"] [data-vmid="${id}"]`);
  const panel = page.locator(`[id="panel-${address}/${id}"]`);
  const connected = panel.locator('[data-state=connected]');
  const banner = page.locator('.banner[role=alert]');
  const picture = (part: string) => page.screenshot({
    path: path.join(output, `${name}-${id}-${part}.png`),
    // People keep passwords in notes.
    mask: [page.locator('.notes')],
  });
  const orError = async (wanted: Promise<void>) => {
    await Promise.race([wanted, banner.waitFor({ timeout: POWER_WAIT_MS })]);
    if (await banner.isVisible()) {
      const text = await banner.locator('span').textContent();
      await banner.getByRole('button', { name: 'Dismiss' }).click();
      throw new Error(text ?? 'The action failed.');
    }
  };

  let since = Date.now();
  const seconds = () => ((Date.now() - since) / 1000).toFixed(1);
  await row.click();
  await panel.getByRole('button', { name: 'Start' }).click();
  try {
    await orError(connected.waitFor({ state: 'attached', timeout: POWER_WAIT_MS }));
    console.log(`  ${id}: started, and its console connected after ${seconds()} s.`);

    await page.waitForTimeout(WATCH_MS);
    if ((await connected.count()) === 0) throw new Error('The console did not stay connected.');
    await picture('started');
    const text = (await panel.locator('.xterm-rows').innerText()).trim();
    console.log(`  ${id}: still connected after ${WATCH_MS / 1000} s. The terminal ${text ? 'shows text' : 'is empty until a key is pressed, which this test never does'}.`);

    const toggle = page.getByRole('button', { name: 'Show or hide console view' });
    await toggle.click();
    await panel.locator('[data-setting=memory]').waitFor();
    await picture('dimmed');
    const kept = (await connected.count()) > 0;
    await panel.getByRole('button', { name: 'Show console' }).click();
    if (!kept) throw new Error('The console disconnected in the dimmed view.');
    console.log(`  ${id}: the dimmed view works, and the console stayed connected.`);
  } finally {
    // Whatever happened, a guest that this test started is asked to shut down.
    if ((await statusOf(page, address, id)) === 'running') {
      since = Date.now();
      await page.getByRole('toolbar').getByRole('button', { name: 'Shut down', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Shut down' }).click();
      await orError(row.getByText('stopped').waitFor({ timeout: POWER_WAIT_MS }));
      console.log(`  ${id}: shut down cleanly in ${seconds()} s.`);
    }
  }
}
