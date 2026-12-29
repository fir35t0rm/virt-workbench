/** Menu bar and full screen, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { PASSWORD, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string };
let running: RunningApp;
let mock: MockHost;
let page: Page;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const bar = (name: string) => page.getByRole('menubar').getByRole('menuitem', { name, exact: true });
const item = (name: string) =>
  page.getByRole('menu').locator('button', { hasText: new RegExp(`^${name.replace(/\+/g, '\\+')}`) });
const connected = (vmid: number) =>
  page.locator(`[data-panel="${vmid}"] [data-state=connected]`).waitFor({ state: 'attached' });
const fullBar = () => page.getByRole('region', { name: 'Full screen controls' });
/** Typed letters only, without Ctrl, Alt and Delete. */
const letters = () => mock.keys.filter((key) => /^\d+:[a-z]$/.test(key));

async function eventually(check: () => void | Promise<void>): Promise<void> {
  const deadline = Date.now() + 5000;
  while (true) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

const windowIsFull = (expected: boolean) =>
  eventually(async () => assert.equal(await running.isFullScreen(), expected));

before(async () => {
  running = await startApp((host) => {
    const second = host.guests.find((entry) => entry.vmid === 104)!;
    second.status = second.listed = 'running';
  });
  ({ mock, page } = running);
});

after(() => running?.stop());

test('menus explain what is unavailable before a guest is open', async () => {
  await bar('Guest').click();
  assert.equal(await item('Start').getAttribute('title'), 'Select a guest first.');
  // Moving along the bar switches menus, as in other desktop apps.
  await bar('View').hover();
  assert.equal(await item('Full screen').getAttribute('title'), 'Open a guest in a tab first.');
  await bar('Tabs').hover();
  assert.equal(await item('Close all tabs').getAttribute('aria-disabled'), 'true');
  await bar('Tabs').click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await running.pressCtrlAlt('Enter');
  await page.waitForTimeout(300);
  assert.equal(await running.isFullScreen(), false);
});

test('the menu bar works from the keyboard', async () => {
  await bar('File').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await item('Show sidebar').waitFor();
  await page.keyboard.press('ArrowRight');
  await item('Reboot').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
});

test('using a menu gives the keyboard back to the console', async () => {
  await guest(101).click();
  await connected(101);
  await bar('View').click();
  await running.picture('view-menu');
  await item('Scale console to fit').click();
  await page.keyboard.press('a');
  await eventually(() => assert.deepEqual(letters(), ['101:a']));
  const canvas = page.locator('[data-panel="101"] canvas').first();
  assert.equal((await canvas.boundingBox())?.width, 64);
  await bar('View').click();
  await item('Scale console to fit').click();
  assert.ok(((await canvas.boundingBox())?.width ?? 0) > 300);
});

test('the sidebar can be hidden without dropping the console', async () => {
  await bar('View').click();
  await item('Show sidebar').click();
  assert.equal(await guest(101).count(), 0);
  await bar('View').click();
  assert.equal(await item('Show sidebar').getAttribute('aria-checked'), 'false');
  await item('Show sidebar').click();
  await guest(101).waitFor();
  assert.equal(mock.screens.length, 1);
});

test('Send Ctrl+Alt+Del goes to the guest on screen', async () => {
  await guest(104).click();
  await connected(104);
  mock.keys.length = 0;
  await bar('Guest').click();
  await item('Send Ctrl+Alt+Del').click();
  const del = `104:${String.fromCharCode(0xffff)}`;
  await eventually(() => assert.ok(mock.keys.includes(del)));
});

test('Ctrl+Alt+Ins sends Ctrl+Alt+Del, but not while a question is open', async () => {
  const codes = () => mock.keys.map((key) => key.replace(/:(.)$/s, (_, k: string) => `:${k.charCodeAt(0).toString(16)}`));
  mock.keys.length = 0;
  await running.pressCtrlAlt('Insert');
  // Ctrl, Alt and Delete, in that order, with no Insert key.
  await eventually(() => assert.deepEqual(codes(), ['104:ffe3', '104:ffe9', '104:ffff']));

  await bar('Guest').click();
  await item('Reboot').click();
  await running.pressCtrlAlt('Insert');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(200);
  assert.equal(mock.keys.length, 3);
});

test('full screen shows only the console, and keeps every connection', async () => {
  await page.getByRole('toolbar').getByRole('button', { name: 'Full screen' }).click();
  await windowIsFull(true);
  await fullBar().waitFor();
  await running.picture('full-screen');
  for (const role of ['menubar', 'toolbar', 'complementary'] as const) {
    assert.equal(await page.getByRole(role).count(), 0, role);
  }
  const [panel, size] = await Promise.all([
    page.locator('[data-panel="104"]').boundingBox(),
    page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
  ]);
  assert.deepEqual([panel?.width, panel?.height], [size.width, size.height]);

  mock.keys.length = 0;
  await page.keyboard.press('b');
  await fullBar().getByRole('tab', { name: 'web-01' }).click();
  await page.keyboard.press('c');
  await eventually(() => assert.deepEqual(letters(), ['104:b', '101:c']));
  assert.equal(mock.screens.length, 2);
});

test('the bar slides away and returns at the top edge', async () => {
  const bottom = async () => {
    const box = (await fullBar().boundingBox())!;
    return box.y + box.height;
  };
  // Points again on every try, because moving the PC's real mouse takes over from this one.
  const pointAt = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.waitForTimeout(200);
  };
  await eventually(async () => {
    await pointAt(400, 400);
    assert.ok((await bottom()) < 8);
  });
  const { width } = await page.evaluate(() => ({ width: innerWidth }));
  await eventually(async () => {
    await pointAt(width / 2, 1);
    assert.ok((await bottom()) > 30);
  });
  await page.mouse.move(400, 400);
});

test('the shortcut leaves full screen while the console has the keyboard', async () => {
  mock.keys.length = 0;
  await page.keyboard.press('d');
  await running.pressCtrlAlt('Enter');
  await windowIsFull(false);
  await page.getByRole('menubar').waitFor();
  await page.keyboard.press('e');
  await eventually(() => assert.deepEqual(letters(), ['101:d', '101:e']));
  // The guest must not see the Enter key itself.
  assert.equal(mock.keys.some((key) => key.endsWith(String.fromCharCode(0xff0d))), false);
  assert.equal(mock.screens.length, 2);
});

test('closing the last tab leaves full screen', async () => {
  assert.equal(await running.isFullScreen(), false);
  await running.pressCtrlAlt('Enter');
  await windowIsFull(true);
  await fullBar().getByRole('button', { name: 'Close web-01' }).click();
  await fullBar().getByRole('button', { name: 'Close test-vm' }).click();
  await windowIsFull(false);
  await page.getByText('Select a guest to open it in a tab.').waitFor();
});

test('a session that ends in full screen can be renewed there', async () => {

  await guest(101).click();
  await connected(101);
  await running.pressCtrlAlt('Enter');
  await windowIsFull(true);
  // The mock host answers 401 for this guest, as a host does when a ticket is no longer valid.
  const server = `127.0.0.1:${mock.target.port}`;
  await page.evaluate((address) => window.api.openConsole(address, 103), server);
  await page.locator('[data-panel="101"]').getByRole('button', { name: 'Sign in again' }).click();
  await page.fill('input[name=password]', PASSWORD);
  await page.click('button[type=submit]');
  await connected(101);
  assert.equal(await running.isFullScreen(), true);
});

test('disconnecting the last server returns to the welcome panel', async () => {
  await running.pressCtrlAlt('Enter');
  await windowIsFull(false);
  await bar('File').click();
  await item('Disconnect from').click();
  await page.getByRole('heading', { name: 'Virt Workbench' }).waitFor();
  await page.getByText('No servers connected.').waitFor();
  const logo = page.locator('.welcome img');
  assert.ok(await logo.evaluate((image) => (image as HTMLImageElement).naturalWidth > 0));
  const [picture, title] = [await logo.boundingBox(), await page.getByRole('heading', { name: 'Virt Workbench' }).boundingBox()];
  assert.ok(picture!.y + picture!.height <= title!.y);
  assert.equal(await page.getByRole('tab').count(), 0);
  const refresh = page.getByRole('complementary').getByRole('button', { name: 'Refresh' });
  assert.equal(await refresh.getAttribute('aria-disabled'), 'true');
  assert.equal(await refresh.getAttribute('title'), 'No server is connected.');
  await running.picture('welcome');
  await bar('View').click();
  assert.equal(await item('Refresh lists').getAttribute('title'), 'No server is connected.');
  await page.keyboard.press('Escape');
});

test('the Quick guide shows the shortcuts', async () => {
  await bar('Help').click();
  await item('Quick guide').click();
  const guide = page.getByRole('dialog', { name: 'Quick guide' });
  await guide.getByRole('row', { name: /Ctrl\+Shift\+V Paste into a container/ }).waitFor();
  await running.picture('guide');
  // All of it fits in the window.
  assert.ok(await guide.evaluate((element) => element.scrollHeight <= element.clientHeight));
  await page.keyboard.press('Escape');
  await guide.waitFor({ state: 'detached' });
});

test('About shows the credits', async () => {
  // The app remembers the address and the accepted certificate, but not the user name.
  await page.getByRole('button', { name: 'Connect to a server' }).click();
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[name=host]')?.value);
  await page.click('button[type=submit]');
  await page.fill('input[name=username]', 'tester');
  await page.fill('input[name=password]', PASSWORD);
  await page.click('button[type=submit]');
  await guest(101).waitFor();
  const refresh = page.getByRole('complementary').getByRole('button', { name: 'Refresh' });
  assert.equal(await refresh.getAttribute('aria-disabled'), 'false');
  const lists = () => mock.seen.filter((entry) => entry.url.includes('/cluster/resources')).length;
  const before = lists();
  await refresh.click();
  await eventually(() => assert.ok(lists() > before));
  await bar('Help').click();
  await item('About and credits').click();
  const about = page.getByRole('dialog');
  const text = (await about.textContent()) ?? '';
  for (const part of ['© 2026 Harry Cox', 'github.com/fir35t0rm', 'Virt Workbench', `Version ${version}`, 'noVNC 1.7.0', 'MPL-2.0', 'Electron 45.', 'Not affiliated', '“computer-desktop” by Heroicons (MIT)', '“bench” by Material Design Icons (Apache-2.0)', 'Claude Opus 5.6']) {
    assert.ok(text.includes(part), part);
  }
  await running.picture('about');
  const opened = await running.catchOpenedFiles();
  await about.getByRole('button', { name: 'Full licence notices' }).click();
  await eventually(async () => assert.equal((await opened()).length, 1));
  assert.match(fs.readFileSync((await opened())[0]!, 'utf8'), /^THIRD-PARTY NOTICES/);
  await about.getByRole('button', { name: 'Close' }).click();
  assert.deepEqual(running.problems, []);
});
