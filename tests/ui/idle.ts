/** Idle sign-out, in the built app with a limit of 9 seconds: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { PASSWORD, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const warning = () => page.getByText(/You will be signed out soon/);
const connected = () =>
  page.locator('[data-panel="101"] [data-state=connected]').waitFor({ state: 'attached' });
const live = () => mock.screens.filter(({ peer }) => peer.readyState === peer.OPEN).length;

before(async () => {
  running = await startApp(undefined, { idleMinutes: 0.15 });
  ({ mock, page } = running);
  // Any real mouse movement over the window would start the time again.
  await running.moveOffScreen(true);
});

after(() => running?.stop());

test('warns first, and moving the mouse keeps the session', async () => {
  await page.locator('[data-vmid="101"]').click();
  await connected();
  await warning().waitFor();
  await running.picture('idle-warning');
  await running.moveMouse();
  await warning().waitFor({ state: 'detached', timeout: 2000 });
  assert.equal(live(), 1);
});

test('signs out and closes consoles, but keeps the tab for later', async () => {
  const actions = mock.seen.filter((item) => item.url.includes('/status/')).length;
  await page.getByRole('alert').getByText(/Signed out after/).waitFor({ timeout: 12_000 });
  await running.moveOffScreen(false);
  await warning().waitFor({ state: 'detached' });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(live(), 0);
  // Signing out does nothing to the guests.
  assert.equal(mock.seen.filter((item) => item.url.includes('/status/')).length, actions);

  await page.locator('[data-panel="101"]').getByRole('button', { name: 'Sign in again' }).click();
  await page.fill('input[name=password]', PASSWORD);
  await page.keyboard.press('Enter');
  await connected();
});

test('the time can be changed in Preferences', async () => {
  const open = async () => {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'Preferences' }).click();
    await page.locator('select[name=idle]').waitFor();
  };
  await open();
  await page.selectOption('select[name=idle]', '60');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await open();
  assert.equal(await page.inputValue('select[name=idle]'), '60');
  await page.keyboard.press('Escape');
  assert.deepEqual(running.problems, []);
});
