/** Servers that stay in the sidebar, in the built app: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { PASSWORD, startMockHost, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let page: Page;
/** Connected without being remembered. */
let plain: MockHost;
/** Remembered from an earlier run. */
let kept: MockHost;

const address = (mock: MockHost) => `127.0.0.1:${mock.target.port}`;
const group = (mock: MockHost) => page.locator(`[data-server="${address(mock)}"]`);
const name = (mock: MockHost) => group(mock).locator('.server-name');
const guest = (mock: MockHost, vmid: number) => group(mock).locator(`[data-vmid="${vmid}"]`);
const menuItem = (label: string) => page.getByRole('menuitem', { name: label, exact: true });
const dialog = () => page.getByRole('dialog');
const button = (label: string) => dialog().getByRole('button', { name: label, exact: true });
const saved = () => page.evaluate(() => window.api.savedServers());

async function isDisconnected(mock: MockHost): Promise<void> {
  await name(mock).getByText('disconnected · tester@pve').waitFor();
  assert.equal(await name(mock).getAttribute('aria-expanded'), 'false');
  assert.equal(await guest(mock, 101).count(), 0);
}

before(async () => {
  kept = await startMockHost();
  running = await startApp(undefined, {
    hosts: { [address(kept)]: { realm: 'pve', username: 'tester' } },
  });
  ({ mock: plain, page } = running);
});

after(async () => {
  await running?.stop();
  kept?.close();
});

test('a remembered server is listed at the start, without being contacted', async () => {
  await isDisconnected(kept);
  assert.deepEqual(kept.seen, []);
  // Looking for a guest does not open it.
  await page.fill('input[name=filter]', 'web');
  await isDisconnected(kept);
  await page.fill('input[name=filter]', '');
  await running.picture('saved-server');
});

test('expanding it asks for the password, and Escape leaves it as it was', async () => {
  await name(kept).click();
  // The certificate check still comes first.
  await button('Accept and remember').click();
  await page.locator('input[name=password]').waitFor();
  assert.equal(await page.inputValue('input[name=username]'), 'tester');
  assert.equal(await page.inputValue('select[name=realm]'), 'pve');
  assert.equal(await page.isChecked('dialog input[type=checkbox]'), true);
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  await isDisconnected(kept);

  await name(kept).click();
  await page.fill('input[name=password]', PASSWORD);
  await button('Sign in').click();
  await guest(kept, 101).waitFor();
  assert.equal(await name(kept).getAttribute('aria-expanded'), 'true');
});

test('Disconnect keeps a remembered server, and drops any other', async () => {
  await guest(kept, 101).click();
  // Folded by the user, but its guests must show after the next sign-in.
  await name(kept).click();
  await name(kept).click({ button: 'right' });
  await menuItem('Disconnect').click();
  await isDisconnected(kept);
  assert.equal(await page.getByRole('tab').count(), 0);

  await name(plain).click({ button: 'right' });
  await menuItem('Disconnect').click();
  await group(plain).waitFor({ state: 'detached' });
  await isDisconnected(kept);

  await name(kept).click({ button: 'right' });
  await menuItem('Sign in').click();
  await page.fill('input[name=password]', PASSWORD);
  await button('Sign in').click();
  await guest(kept, 101).waitFor();
});

test('ticking the box makes a new server stay', async () => {
  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await page.fill('input[name=host]', address(plain));
  await button('Connect').click();
  await page.fill('input[name=username]', 'tester');
  await page.fill('input[name=password]', PASSWORD);
  await page.getByLabel('Remember this server and my user name').check();
  await button('Sign in').click();
  await guest(plain, 101).waitFor();
  await name(plain).click({ button: 'right' });
  await menuItem('Disconnect').click();
  await isDisconnected(plain);
  assert.equal((await saved()).length, 2);
});

test('Remove from sidebar asks first, then forgets the server', async () => {
  // One that is not connected.
  await name(plain).click({ button: 'right' });
  await menuItem('Remove from sidebar').click();
  await running.picture('remove-server');
  await button('Cancel').click();
  await isDisconnected(plain);
  await name(plain).click({ button: 'right' });
  await menuItem('Remove from sidebar').click();
  await button('Remove').click();
  await group(plain).waitFor({ state: 'detached' });

  // One that is connected, with an open tab.
  await guest(kept, 101).click();
  await name(kept).click({ button: 'right' });
  await menuItem('Remove from sidebar').click();
  assert.match((await dialog().textContent()) ?? '', /You are disconnected, and its tabs close/);
  await button('Remove').click();
  await group(kept).waitFor({ state: 'detached' });
  await page.getByText('No servers connected.').waitFor();
  assert.equal(await page.getByRole('tab').count(), 0);
  assert.deepEqual(await saved(), []);
  assert.deepEqual(await page.evaluate(() => window.api.knownHosts()), []);
  assert.deepEqual(running.problems, []);
});
