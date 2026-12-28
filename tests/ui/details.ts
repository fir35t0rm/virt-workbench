/** Guests' settings, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const panel = (vmid: number) => page.locator(`[data-panel="${vmid}"]`);
const connected = (vmid: number) =>
  panel(vmid).locator('[data-state=connected]').waitFor({ state: 'attached' });
const setting = (vmid: number, id: string) => panel(vmid).locator(`[data-setting="${id}"] dd`);
const toggle = () => page.getByRole('toolbar').getByRole('button', { name: 'Show or hide console view' });
const live = () => mock.screens.filter(({ peer }) => peer.readyState === peer.OPEN).length;
const typed = () => mock.terminals.at(-1)!.typed;

/** Clicks and types over a guest's screen, whether or not it takes them. */
async function useScreen(vmid: number, key: string): Promise<void> {
  const box = (await panel(vmid).locator('.screen').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press(key);
  await page.waitForTimeout(300);
}

before(async () => {
  running = await startApp();
  ({ mock, page } = running);
});

after(() => running?.stop());

test('a VM that is off shows its settings', async () => {
  await guest(104).click();
  await setting(104, 'memory').getByText('2 GiB').waitFor();
  await panel(104).getByText('This guest is not running').waitFor();
  assert.equal(await setting(104, 'state').textContent(), 'Stopped');
  assert.equal(await toggle().getAttribute('aria-disabled'), 'true');
  assert.match((await toggle().getAttribute('title')) ?? '', /not running/);
  await running.picture('details-stopped');
});

test('starting it goes to its console', async () => {
  await panel(104).getByRole('button', { name: 'Start' }).click();
  await connected(104);
  assert.equal(await setting(104, 'memory').count(), 0);
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true');
});

test('a running VM shows its settings beside a dimmed screen', async () => {
  await guest(101).click();
  await connected(101);
  const opened = mock.screens.length;
  await toggle().click();
  await setting(101, 'scsi0').getByText('32 GiB on local-lvm').waitFor();
  assert.match((await setting(101, 'memory').textContent()) ?? '', /^4 GiB.*After a restart: 8 GiB$/);
  assert.equal(await setting(101, 'net0').textContent(), 'vmbr0, VLAN 10');

  const screen = panel(101).locator('.screen');
  assert.equal(await screen.evaluate((element) => getComputedStyle(element).filter), 'brightness(0.45)');
  await panel(101).getByText('Connected, view only').waitFor();
  // The picture is still live, on the connection that was already there.
  assert.equal(mock.screens.length, opened);
  assert.equal(live(), 2);
  await running.picture('details-running');
});

test('shows notes with their layout, and no secrets', async () => {
  const notes = panel(101).locator('.notes');
  assert.equal(await notes.innerText(), 'Web server for the lab.\nRestart after updates.');
  assert.equal(await notes.locator('b').textContent(), 'Restart after updates.');
  assert.doesNotMatch(await page.content(), /\*{10}/);
});

test('the dimmed screen ignores the keyboard, the mouse and Ctrl+Alt+Ins', async () => {
  mock.keys.length = 0;
  mock.pointerEvents = 0;
  await useScreen(101, 'x');
  await running.pressCtrlAlt('Insert');
  await page.waitForTimeout(300);
  assert.deepEqual([mock.keys, mock.pointerEvents], [[], 0]);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Guest' }).click();
  const send = page.getByRole('menuitem', { name: 'Send Ctrl+Alt+Del' });
  assert.equal(await send.getAttribute('title'), 'Show the console first.');
  await page.keyboard.press('Escape');
});

test('going back gives the keyboard and mouse to the same console', async () => {
  const opened = mock.screens.length;
  await panel(101).getByRole('button', { name: 'Show console' }).click();
  await page.keyboard.press('k');
  await useScreen(101, 'm');
  assert.deepEqual(mock.keys, ['101:k', '101:m']);
  assert.ok(mock.pointerEvents > 0);
  assert.equal(mock.screens.length, opened);
  assert.equal(await setting(101, 'memory').count(), 0);
});

test('each tab keeps its own view, and the View menu changes it too', async () => {
  const item = page.getByRole('menuitemcheckbox', { name: 'Console view' });
  const openView = () => page.getByRole('menubar').getByRole('menuitem', { name: 'View' }).click();
  await openView();
  assert.equal(await item.getAttribute('aria-checked'), 'true');
  await item.click();
  await setting(101, 'memory').waitFor();
  await guest(104).click();
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true');
  await guest(101).click();
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false');
});

test('full screen always shows the console', async () => {
  await running.pressCtrlAlt('Enter');
  await panel(101).locator('.preview').waitFor({ state: 'detached' });
  assert.equal(await setting(101, 'memory').count(), 0);
  await running.pressCtrlAlt('Enter');
  await setting(101, 'memory').waitFor();
});

test("a container's terminal keeps its size, and ignores typing", async () => {
  await guest(201).click();
  await connected(201);
  await page.waitForTimeout(500);
  const sizes = mock.terminals.at(-1)!.sizes;
  const before = sizes.length;
  await toggle().click();
  await setting(201, 'rootfs').getByText('8 GiB on local-lvm').waitFor();
  await useScreen(201, 'x');
  assert.equal(typed(), '');
  await running.picture('details-container');
  assert.equal(sizes.length, before, `sizes: ${sizes}`);

  await toggle().click();
  await page.keyboard.press('k');
  await page.waitForTimeout(300);
  assert.equal(typed(), 'k');
  assert.equal(sizes.at(-1), sizes[before - 1]);
  assert.deepEqual(running.problems, []);
});

test('says why settings cannot be read', async () => {
  mock.guests.find((item) => item.vmid === 102)!.node = 'n2';
  await guest(102).click();
  await panel(102).getByRole('alert').getByText(/settings could not be read.*does not exist/).waitFor();
});
