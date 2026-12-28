/** Several servers at once, in the built app against two mock hosts: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { PASSWORD, startMockHost, type MockHost } from '../mockHost.ts';
import { signIn, startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let page: Page;
let first: MockHost;
let second: MockHost;

const address = (mock: MockHost) => `127.0.0.1:${mock.target.port}`;
const group = (mock: MockHost) => page.locator(`[data-server="${address(mock)}"]`);
const guest = (mock: MockHost, vmid: number) => group(mock).locator(`[data-vmid="${vmid}"]`);
const panel = (mock: MockHost, vmid: number) => page.locator(`[id="panel-${address(mock)}/${vmid}"]`);
const tab = (mock: MockHost, vmid: number) => page.locator(`[id="tab-${address(mock)}/${vmid}"]`);
const connected = (mock: MockHost, vmid: number) =>
  panel(mock, vmid).locator('[data-state=connected]').waitFor({ state: 'attached' });
const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
const dialog = () => page.getByRole('dialog');
const live = (mock: MockHost) =>
  mock.screens.filter(({ peer }) => peer.readyState === peer.OPEN).map(({ vmid }) => vmid);
const powerCalls = (mock: MockHost) =>
  mock.seen.filter((item) => item.method === 'POST' && item.url.includes('/status/')).map((item) => item.url);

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
  ({ mock: first, page } = running);
  second = await startMockHost();
  second.guests.find((item) => item.vmid === 101)!.name = 'db-01';
});

after(async () => {
  await running?.stop();
  second?.close();
});

test('adds a second server without disturbing the first', async () => {
  await guest(first, 101).click();
  await connected(first, 101);

  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await signIn(page, second);
  await dialog().waitFor({ state: 'detached' });
  await guest(second, 101).waitFor();
  assert.match((await guest(second, 101).textContent()) ?? '', /db-01/);
  assert.deepEqual(first.screens.map((screen) => screen.vmid), [101]);
  assert.deepEqual(live(first), [101]);
});

test('keeps guests with the same ID on different servers apart', async () => {
  await guest(second, 101).click();
  await connected(second, 101);
  assert.equal(await page.getByRole('tab').count(), 2);
  assert.match((await tab(second, 101).textContent()) ?? '', new RegExp(`db-01.*${address(second)}`));

  await page.keyboard.press('b');
  await tab(first, 101).click();
  await page.keyboard.press('a');
  await eventually(() => assert.deepEqual([first.keys, second.keys], [['101:a'], ['101:b']]));
  await running.picture('two-servers');
});

test('a power action goes only to the server it names', async () => {
  await guest(second, 101).click({ button: 'right' });
  await menuItem('Stop').click();
  const text = (await dialog().textContent()) ?? '';
  assert.ok(text.includes('Stop 101 db-01?') && text.includes(address(second)), text);
  await dialog().getByRole('button', { name: 'Stop' }).click();
  await guest(second, 101).getByText('VM · stopped').waitFor();
  assert.deepEqual(powerCalls(second), ['/api2/json/nodes/n1/qemu/101/status/stop']);
  assert.deepEqual(powerCalls(first), []);
  assert.match((await guest(first, 101).textContent()) ?? '', /running/);
  assert.deepEqual(live(first), [101]);

  await guest(second, 101).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Start', exact: true }).click();
  await connected(second, 101);
  assert.deepEqual(powerCalls(first), []);
});

test('refuses to connect to the same server twice, and can be cancelled', async () => {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await menuItem('Connect to server').click();
  await page.fill('input[name=host]', address(second));
  await dialog().getByRole('button', { name: 'Connect' }).click();
  await dialog().getByText(/already connected/).waitFor();
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  assert.deepEqual([live(first), live(second)], [[101], [101]]);
});

test('when one session ends, the other carries on and the tab can be restored', async () => {
  await guest(second, 101).click();
  // The mock host answers 401 for this guest, as a host does when a ticket is no longer valid.
  await page.evaluate((server) => window.api.openConsole(server, 103), address(second));
  await group(second).getByText('Your session has ended').waitFor();
  assert.deepEqual(live(first), [101]);
  assert.equal(await guest(first, 101).count(), 1);
  await running.picture('session-ended');

  await panel(second, 101).getByRole('button', { name: 'Sign in again' }).click();
  await page.locator('input[name=password]').waitFor();
  assert.equal(await page.inputValue('input[name=username]'), 'tester');
  assert.equal(await page.inputValue('select[name=realm]'), 'pve');
  await page.fill('input[name=password]', PASSWORD);
  await dialog().getByRole('button', { name: 'Sign in' }).click();
  await connected(second, 101);
  await eventually(() => assert.deepEqual([live(first), live(second)], [[101], [101]]));
  assert.equal(await page.getByRole('tab').count(), 2);
});

test('a server group folds away', async () => {
  const name = group(second).locator('.server-name');
  await name.click();
  assert.equal(await guest(second, 101).count(), 0);
  assert.equal(await guest(first, 101).count(), 1);
  await name.click();
  await guest(second, 101).waitFor();
});

test('disconnecting one server closes only its tabs', async () => {
  await group(first).locator('.server-name').click({ button: 'right' });
  await menuItem('Disconnect').click();
  await group(first).waitFor({ state: 'detached' });
  assert.deepEqual(await page.getByRole('tab').allTextContents(), ['db-01']);
  await eventually(() => assert.deepEqual([live(first), live(second)], [[], [101]]));
  assert.deepEqual(running.problems, []);
});

test('advises against root@pam, but does not stop it', async () => {
  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await page.fill('input[name=host]', address(first));
  await dialog().getByRole('button', { name: 'Connect' }).click();
  const advice = dialog().getByRole('status');
  const enter = async (name: string, realm: string) => {
    await page.fill('input[name=username]', name);
    await page.selectOption('select[name=realm]', realm);
    return (await advice.textContent()) ?? '';
  };
  assert.equal(await enter('root', 'pve'), '');
  assert.equal(await enter('jsmith', 'pam'), '');
  assert.match(await enter('root', 'pam'), /full control.*VM\.Audit, VM\.Console and VM\.PowerMgmt.*VM\.Config/);
  await running.picture('root-advice');

  await page.fill('input[name=password]', PASSWORD);
  await dialog().getByRole('button', { name: 'Sign in' }).click();
  await dialog().waitFor({ state: 'detached' });
  await guest(first, 101).waitFor();
  assert.deepEqual(running.problems, []);
});
