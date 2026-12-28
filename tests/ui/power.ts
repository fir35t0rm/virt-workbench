/** Power controls and menus, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const tool = (name: string) => page.getByRole('toolbar').getByRole('button', { name, exact: true });
const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
const powerCalls = () =>
  mock.seen.filter((item) => item.method === 'POST' && item.url.includes('/status/')).length;
const picture = (name: string) => running.picture(name);

before(async () => {
  running = await startApp();
  ({ mock, page } = running);
});

after(() => running?.stop());

test('starts a stopped VM from the toolbar and opens its console', async () => {
  assert.equal(await tool('Start').getAttribute('title'), 'Start: Select a guest first.');
  await guest(104).click();
  assert.equal(await tool('Stop').getAttribute('aria-disabled'), 'true');
  await picture('stopped-guest');
  await tool('Start').click();
  await page.getByText('VM · starting…').waitFor();
  await page.getByRole('region', { name: 'Console of test-vm' }).waitFor();
  assert.match((await guest(104).textContent()) ?? '', /running/);
});

test('a server with one node does not name it', async () => {
  await guest(101).getByText('VM · running', { exact: true }).waitFor();
});

test('right-click offers the actions, and Cancel does nothing', async () => {
  await guest(101).click({ button: 'right' });
  assert.deepEqual(await page.getByRole('menu').getByRole('menuitem').allTextContents(), [
    'Open console', 'Start', 'Shut down', 'Stop', 'Reboot', 'Snapshots', 'Backups', 'Settings',
  ]);
  assert.equal(await menuItem('Start').getAttribute('aria-disabled'), 'true');
  await picture('context-menu');
  const calls = powerCalls();
  await menuItem('Stop').click();
  const dialog = page.getByRole('dialog');
  assert.match((await dialog.textContent()) ?? '', /Stop 101 web-01\?.*127\.0\.0\.1/);
  await picture('confirm-stop');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(powerCalls(), calls);
});

test('the menu works from the keyboard and closes with Escape', async () => {
  await guest(101).focus();
  await page.keyboard.press('Shift+F10');
  await menuItem('Open console').waitFor();
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Settings');
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
});

test('stops a container after confirmation', async () => {
  await guest(201).click({ button: 'right' });
  await menuItem('Stop').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Stop' }).click();
  await guest(201).getByText('CT · stopped').waitFor();
});

test('a rebooting guest never looks stopped or offers Start', async () => {
  await guest(104).click();
  const seen = new Set<string>();
  await tool('Reboot').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reboot' }).click();
  await guest(104).getByText('rebooting…').waitFor();
  await picture('rebooting');
  // The list also refreshes by itself here, so press Refresh to catch a stale status.
  mock.guests.find((item) => item.vmid === 104)!.listed = 'stopped';
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View' }).click();
  await page.getByRole('menuitem', { name: 'Refresh lists' }).click();
  while (await guest(104).getByText('rebooting…').isVisible()) {
    seen.add((await tool('Start').getAttribute('aria-disabled')) ?? '');
    seen.add(String(await page.getByRole('button', { name: 'Start', exact: true }).count()));
    await page.waitForTimeout(50);
  }
  await guest(104).getByText('VM · running').waitFor({ timeout: 1000 });
  // Always greyed out, and only ever the toolbar's own Start button.
  assert.deepEqual([...seen], ['true', '1']);
});

test('shows why an action failed', async () => {
  mock.failNextTask = 'VM quit/powerdown failed - got timeout';
  await guest(101).click({ button: 'right' });
  await menuItem('Shut down').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Shut down' }).click();
  await page.getByText(/Shut down did not work for 101 web-01.*got timeout/).waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();
});

test('greys out actions the account may not use, with the reason', async () => {
  await guest(102).click({ button: 'right' });
  assert.match((await menuItem('Start').getAttribute('title')) ?? '', /VM\.PowerMgmt/);
  const calls = powerCalls();
  // Playwright will not click a greyed-out item unless told to.
  await menuItem('Start').click({ force: true });
  await page.waitForTimeout(300);
  assert.equal(powerCalls(), calls);
  await page.keyboard.press('Escape');
});

test('new, renamed and removed guests appear without pressing Refresh', async () => {
  mock.guests.push({
    vmid: 105, name: 'just-made', node: 'n1', type: 'qemu', status: 'stopped', listed: 'stopped',
  });
  mock.guests = mock.guests.filter((item) => item.vmid !== 201);
  await guest(105).waitFor();
  await guest(201).waitFor({ state: 'detached' });
  assert.deepEqual(running.problems, []);
});
