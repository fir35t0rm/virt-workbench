/** Container consoles, in the built app against the mock host: npm run test:ui */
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
const menu = async (bar: string, name: string) => {
  await page.getByRole('menubar').getByRole('menuitem', { name: bar }).click();
  return page.getByRole('menu').locator('button', { hasText: name });
};
const latest = () => mock.terminals.at(-1)!;
const columns = () => Number(latest().sizes.at(-1)?.split('x')[0]);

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
  running = await startApp();
  ({ mock, page } = running);
});

after(() => running?.stop());

test('opens a container in a terminal and passes typing both ways', async () => {
  await guest(201).click();
  await connected(201);
  await panel(201).getByText('dns-01 login:').waitFor();
  await page.keyboard.type('root é');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+C');
  await eventually(() => assert.equal(latest().typed, 'root é\r\x03'));
  await panel(201).getByText('login: root é').waitFor();
  await running.picture('terminal');
});

test('tells the container the size, and again when the space changes', async () => {
  await eventually(() => assert.ok(columns() > 80, String(columns())));
  const before = columns();
  await (await menu('View', 'Show sidebar')).click();
  await eventually(() => assert.ok(columns() > before));
  await (await menu('View', 'Show sidebar')).click();
  await eventually(() => assert.equal(columns(), before));
});

test('pastes text the user pastes, and keeps the copy keys to itself', async () => {
  latest().typed = '';
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'ls -l');
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  // Nothing is selected, so this must neither copy nor interrupt the container.
  await page.keyboard.press('Control+Shift+C');
  await page.keyboard.press('x');
  await eventually(() => assert.equal(latest().typed, 'ls -lx'));
});

test('shows the exact colours a program asks for', async () => {
  latest().peer.send(Buffer.from('\x1b[38;2;10;200;30;48;2;60;0;90mcoloured\x1b[0m'));
  const text = panel(201).locator('.xterm-rows').getByText('coloured', { exact: true });
  await text.waitFor();
  const colours = await text.evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor]);
  assert.deepEqual(colours, ['rgb(10, 200, 30)', 'rgb(60, 0, 90)']);
});

test('scrolls back through long output with the mouse wheel', async () => {
  const row = (text: string) => panel(201).locator('.xterm-rows').getByText(text, { exact: true });
  await page.keyboard.press('Control+L');
  await row('line 200').waitFor();
  assert.equal(await row('line 100').count(), 0);
  await panel(201).locator('.xterm').hover();
  for (let turn = 0; turn < 60 && (await row('line 100').count()) === 0; turn++) {
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(30);
  }
  assert.equal(await row('line 100').count(), 1);
  await running.picture('terminal-scrolled');
  await page.keyboard.press('q');
  await row('line 200').or(panel(201).getByText('line 200q')).first().waitFor();
});

test('does not offer Ctrl+Alt+Del for a container', async () => {
  latest().typed = '';
  assert.equal(await panel(201).getByRole('button', { name: 'Send Ctrl+Alt+Del' }).count(), 0);
  const item = await menu('Guest', 'Send Ctrl+Alt+Del');
  assert.match((await item.getAttribute('title')) ?? '', /only for virtual machines/);
  await page.keyboard.press('Escape');
  await running.pressCtrlAlt('Insert');
  await page.keyboard.press('y');
  await eventually(() => assert.equal(latest().typed, 'y'));
});

test('typing follows the tab between a container and a VM', async () => {
  latest().typed = '';
  await guest(101).click();
  await connected(101);
  await page.keyboard.press('v');
  await page.locator('[data-tab="201"]').click();
  await page.keyboard.press('c');
  await eventually(() => assert.deepEqual([latest().typed, mock.keys], ['c', ['101:v']]));
  assert.equal(mock.terminals.length, 1);
});

test('reconnects after a reboot, and closing the tab ends the connection', async () => {
  await (await menu('Guest', 'Reboot')).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reboot' }).click();
  await eventually(() => assert.equal(mock.terminals.length, 2));
  await connected(201);
  await page.keyboard.press('z');
  await eventually(() => assert.equal(latest().typed, 'z'));
  await page.getByRole('button', { name: 'Close dns-01' }).click();
  await eventually(() => assert.ok(latest().peer.readyState >= latest().peer.CLOSING));
  // Blocked styles or scripts would show up here too.
  assert.deepEqual(running.problems, []);
});
