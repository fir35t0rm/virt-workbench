/** Sharing the clipboard with a VM, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { copyInGuest, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;
let pc: Awaited<ReturnType<RunningApp['catchClipboard']>>;

const LINUX = '11111111-0000-4000-8000-000000000101';
const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const panel = (vmid: number) => page.locator(`[data-panel="${vmid}"]`);
const shared = (vmid: number) => panel(vmid).getByText('Clipboard shared');
const pasted = (vmid: number) => mock.pasted.filter((item) => item.vmid === vmid).map((item) => item.text);
const item = () => page.getByRole('menuitemcheckbox', { name: 'Share clipboard' });
/** Long enough for text to arrive that should not. */
const settle = (ms = 500) => page.waitForTimeout(ms);

async function open(vmid: number): Promise<void> {
  await guest(vmid).click();
  await panel(vmid).locator('[data-state=connected]').waitFor();
}
/** Uses the console, as a click in it does. */
const use = (vmid: number) => panel(vmid).locator('canvas').click();
const leave = () => page.getByRole('searchbox').or(page.getByPlaceholder(/filter/i)).first().focus();

async function menu(): Promise<void> {
  await page.getByRole('menuitem', { name: 'Guest', exact: true }).click();
  await item().waitFor();
}
async function toggle(): Promise<void> {
  await menu();
  await item().click();
}
async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 60; tries++) {
    if (await check()) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`Did not happen: ${what}`);
}

before(async () => {
  running = await startApp((host) => {
    host.settings.get(101)!.push(
      { key: 'vga', value: 'std,clipboard=vnc' },
      { key: 'smbios1', value: `uuid=${LINUX}` },
    );
    for (const entry of host.guests) if (entry.vmid === 104) entry.status = entry.listed = 'running';
    host.settings.set(104, [
      { key: 'memory', value: 2048 },
      { key: 'ostype', value: 'win11' },
      { key: 'vga', value: 'virtio' },
      { key: 'smbios1', value: 'uuid=11111111-0000-4000-8000-000000000104' },
    ]);
  });
  ({ mock, page } = running);
  pc = await running.catchClipboard('Cancel', 'Share', 'Share', 'Share');
});

beforeEach(() => {
  mock.pasted.length = 0;
});

after(() => running?.stop());

test('shares nothing until the user turns it on', async () => {
  await pc.copy('first secret');
  await open(101);
  await use(101);
  copyInGuest(mock, 101, 'from the VM');
  await settle();
  assert.deepEqual(pasted(101), []);
  assert.equal(await pc.text(), 'first secret');
  assert.equal(await shared(101).count(), 0);
  assert.deepEqual(await pc.asked(), []);
});

test('asks first, and Cancel leaves it off', async () => {
  await menu();
  assert.equal(await item().getAttribute('aria-checked'), 'false');
  await item().click();
  await settle();
  assert.deepEqual(await pc.asked(), ["Share this computer's clipboard with 101 web-01?"]);
  assert.deepEqual(pasted(101), []);
  assert.equal(await shared(101).count(), 0);
});

test('sends the text once it is on, exactly as it was copied', async () => {
  const text = 'line one\n\tünï 漢字 😀\n\n$last';
  await pc.copy(text.replaceAll('\n', '\r\n'));
  await toggle();
  await shared(101).waitFor();
  await until(() => pasted(101).length > 0, 'the text reaches the VM');
  assert.deepEqual(pasted(101), [text]);
  await running.picture('clipboard-shared');
  await menu();
  assert.equal(await item().getAttribute('aria-checked'), 'true');
  await running.picture('clipboard-menu');
  await page.keyboard.press('Escape');
});

test('text copied in the VM comes to this PC, and is not sent back', async () => {
  await use(101);
  copyInGuest(mock, 101, 'one\nzwei ü');
  const expected = process.platform === 'win32' ? 'one\r\nzwei ü' : 'one\nzwei ü';
  await until(async () => (await pc.text()) === expected, 'the text reaches this PC');
  await leave();
  await use(101);
  await settle();
  assert.deepEqual(pasted(101), []);
});

test('keeps both sides apart while the console is not in use', async () => {
  await use(101);
  await leave();
  await settle(1200);
  await pc.copy('private');
  copyInGuest(mock, 101, 'background');
  await settle();
  assert.deepEqual(pasted(101), []);
  assert.equal(await pc.text(), 'private');

  // Nor while the settings show beside a picture of the screen.
  await page.getByRole('button', { name: /console view/i }).click();
  await panel(101).getByText('view only').waitFor();
  copyInGuest(mock, 101, 'preview');
  await settle();
  assert.deepEqual(pasted(101), []);
  assert.equal(await pc.text(), 'private');
  await page.getByRole('button', { name: /console view/i }).click();
  await until(() => pasted(101).length > 0, 'the VM gets it once its console is used');
  assert.deepEqual(pasted(101), ['private']);
});

test('takes what was copied just before leaving', async () => {
  await use(101);
  await leave();
  copyInGuest(mock, 101, 'just in time');
  await until(async () => (await pc.text()) === 'just in time', 'the text reaches this PC');
});

test('says when a text is too long, and stays connected', async () => {
  await leave();
  await pc.copy('x'.repeat(600 * 1024));
  await use(101);
  await panel(101).getByText('The copied text is too long to share').waitFor();
  assert.deepEqual(pasted(101), []);
  await leave();
  const long = 'y'.repeat(400 * 1024);
  await pc.copy(long);
  await use(101);
  await until(() => pasted(101).length > 0, 'a text just short enough arrives');
  assert.ok(pasted(101)[0] === long);
  await shared(101).waitFor();
});

test('a VM must be set up for it, which waits for a restart', async () => {
  await open(104);
  await menu();
  assert.match((await item().getAttribute('title')) ?? '', /under Display in the VM's settings/);
  await page.keyboard.press('Escape');
  await guest(104).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[data-section=display]').click();
  await dialog.locator('[name=clipboard]').check();
  await running.picture('clipboard-settings');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByText(/next starts: Display\./).waitFor();
  const vga = mock.settings.get(104)!.find((entry) => entry.key === 'vga')!;
  assert.deepEqual([vga.value, vga.pending], ['virtio', 'virtio,clipboard=vnc']);

  // It has started again.
  vga.value = vga.pending!;
  delete vga.pending;
  mock.screens.findLast((screen) => screen.vmid === 104)!.peer.close();
  await panel(104).getByRole('button', { name: 'Reconnect' }).click();
  await panel(104).locator('[data-state=connected]').waitFor();
});

test('each VM has its own choice, and Windows gets its own line ends', async () => {
  await pc.copy('for\nWindows');
  await use(104);
  await settle();
  assert.deepEqual(pasted(104), []);
  await toggle();
  await until(() => pasted(104).length > 0, 'the text reaches the Windows VM');
  assert.deepEqual(pasted(104), ['for\r\nWindows']);
  assert.deepEqual(pasted(101), []);
});

test('turning it off takes effect at once, and does not ask', async () => {
  const asked = (await pc.asked()).length;
  await toggle();
  await shared(104).waitFor({ state: 'detached' });
  // The VM asks for the text it was offered last, and gets nothing.
  await until(() => pasted(104).length > 0, 'the VM hears of it');
  assert.deepEqual(pasted(104), ['']);
  await pc.copy('later');
  await leave();
  await use(104);
  copyInGuest(mock, 104, 'too late');
  await settle();
  assert.deepEqual(pasted(104), ['']);
  assert.equal(await pc.text(), 'later');
  assert.equal((await pc.asked()).length, asked);
});

test('remembers the choice, but not for another VM with the same number', async () => {
  const reopen = async () => {
    await guest(101).click();
    mock.screens.findLast((screen) => screen.vmid === 101)!.peer.close();
    await panel(101).getByRole('button', { name: 'Reconnect' }).click();
    await panel(101).locator('[data-state=connected]').waitFor();
  };
  await reopen();
  await shared(101).waitFor();
  // The VM may have this one, so it must not arrive after the change.
  await until(() => pasted(101).length > 0, 'the text reaches the VM');
  mock.settings.get(101)!.find((entry) => entry.key === 'smbios1')!.value = 'uuid=22222222-0000-4000-8000-000000000101';
  await pc.copy('not for the new one');
  mock.pasted.length = 0;
  await reopen();
  await use(101);
  await settle();
  assert.equal(await shared(101).count(), 0);
  // The click in reopen() can still give it to the old VM, over the connection that then closes.
  const { peer } = mock.screens.findLast((screen) => screen.vmid === 101)!;
  assert.deepEqual(mock.pasted.filter((item) => item.peer === peer).map((item) => item.text), []);
});

test('the screens cannot reach the clipboard on their own', async () => {
  await pc.copy('mine');
  const result = await page.evaluate(async () => {
    const opened = await window.api.openConsole(document.querySelector<HTMLElement>('[data-server]')!.dataset.server!, 101);
    if (!opened.ok) throw new Error(opened.error);
    const { id } = opened.value;
    return [await window.api.writeClipboard(id, 'theirs'), await window.api.readClipboard(id), await window.api.readClipboard('made up'), await window.api.shareClipboard('made up', true)];
  });
  assert.deepEqual(result, [false, null, null, false]);
  assert.equal(await pc.text(), 'mine');
  assert.deepEqual(running.problems, []);
});

test('a container does not need it', async () => {
  await open(201);
  await menu();
  assert.match((await item().getAttribute('title')) ?? '', /Containers do not need this/);
  await page.keyboard.press('Escape');
});
