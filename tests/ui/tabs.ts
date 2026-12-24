/** Tabs, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const tab = (vmid: number) => page.locator(`[data-tab="${vmid}"]`);
const panel = (vmid: number) => page.locator(`[data-panel="${vmid}"]`);
const connected = (vmid: number) => panel(vmid).locator('[data-state=connected]').waitFor({ state: 'attached' });
const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
const openTabs = () => page.getByRole('tab').allTextContents();
const activeTab = () => page.locator('[role=tab][aria-selected=true]').textContent();
const liveScreens = () =>
  mock.screens.filter(({ peer }) => peer.readyState === peer.OPEN).map(({ vmid }) => vmid);

/** Waits until the mock host agrees, because it hears about changes a moment later. */
async function eventually(check: () => void): Promise<void> {
  const deadline = Date.now() + 5000;
  while (true) {
    try {
      return check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

before(async () => {
  running = await startApp((host) => {
    const second = host.guests.find((item) => item.vmid === 104)!;
    second.status = second.listed = 'running';
  });
  ({ mock, page } = running);
});

after(() => running?.stop());

test('keeps consoles connected while switching between tabs', async () => {
  await guest(101).click();
  await connected(101);
  await guest(104).click();
  await connected(104);
  assert.deepEqual(await openTabs(), ['web-01', 'test-vm']);

  await guest(101).click();
  assert.equal(await activeTab(), 'web-01');
  assert.equal(await panel(101).isVisible(), true);
  assert.equal(await panel(104).isVisible(), false);
  await tab(104).click();
  await tab(101).click();

  assert.equal((await openTabs()).length, 2);
  assert.deepEqual(mock.screens.map((screen) => screen.vmid), [101, 104]);
  assert.deepEqual(liveScreens(), [101, 104]);
  const size = await panel(101).locator('canvas').first().boundingBox();
  assert.ok(size && size.width > 300, 'The console fills its tab again.');
  await running.picture('tabs');
});

test('the keyboard and toolbar follow the tab on screen', async () => {
  await tab(101).click();
  await page.keyboard.press('a');
  await tab(104).click();
  await page.keyboard.press('b');
  await guest(101).click();
  await page.keyboard.press('c');
  await eventually(() => assert.deepEqual(mock.keys, ['101:a', '104:b', '101:c']));
  assert.match((await page.getByRole('toolbar').textContent()) ?? '', /101 web-01/);
});

test('arrow keys move between tabs without typing into a console', async () => {
  mock.keys.length = 0;
  await tab(101).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await activeTab(), 'test-vm');
  await page.keyboard.press('ArrowRight');
  assert.equal(await activeTab(), 'web-01');
  await page.waitForTimeout(200);
  assert.deepEqual(mock.keys, []);
});

test('a guest rebooting in the background reconnects without taking the keyboard', async () => {
  mock.keys.length = 0;
  await tab(101).click();
  await guest(104).click({ button: 'right' });
  await menuItem('Reboot').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reboot' }).click();
  await guest(104).getByText('rebooting…').waitFor();
  assert.equal(await activeTab(), 'web-01');
  await guest(104).getByText('VM · running').waitFor();
  await connected(104);
  await eventually(() => assert.deepEqual(liveScreens(), [101, 104]));
  assert.deepEqual(mock.screens.map((screen) => screen.vmid), [101, 104, 104]);

  await tab(101).click();
  await page.keyboard.press('d');
  await eventually(() => assert.deepEqual(mock.keys, ['101:d']));
});

test('closing a tab ends its console but leaves the guest running', async () => {
  const actions = () => mock.seen.filter((item) => item.url.includes('/status/') && item.method === 'POST');
  const before = actions().length;
  await tab(101).click();
  await page.getByRole('button', { name: 'Close web-01' }).click();
  assert.equal(await activeTab(), 'test-vm');
  await eventually(() => assert.deepEqual(liveScreens(), [104]));
  assert.equal(actions().length, before);
  assert.match((await guest(101).textContent()) ?? '', /running/);
});

test('a guest without a console still gets a tab that says why', async () => {
  await guest(201).click();
  await connected(201);
  await guest(102).click();
  assert.match((await panel(102).textContent()) ?? '', /VM\.Console/);
});

test('a guest that disappears keeps its tab and says so', async () => {
  mock.guests = mock.guests.filter((item) => item.vmid !== 201);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View' }).click();
  await page.getByRole('menuitem', { name: 'Refresh lists' }).click();
  await guest(201).waitFor({ state: 'detached' });
  await tab(201).click();
  assert.match((await panel(201).textContent()) ?? '', /dns-01.*no longer listed/);
});

test('the tab menu closes other tabs, then all of them', async () => {
  await tab(104).click({ button: 'right' });
  await running.picture('tab-menu');
  await menuItem('Close other tabs').click();
  assert.deepEqual(await openTabs(), ['test-vm']);
  await tab(104).click({ button: 'right' });
  await menuItem('Close all tabs').click();
  await page.getByText('Select a guest to open it in a tab.').waitFor();
  await eventually(() => assert.deepEqual(liveScreens(), []));
  // noVNC reports a console that was not closed cleanly after three seconds.
  await page.waitForTimeout(3300);
  assert.deepEqual(running.problems, []);
});
