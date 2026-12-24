/** One-time codes at sign-in, in the built app against two mock hosts: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { PASSWORD, startMockHost, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let page: Page;
let second: MockHost;

const dialog = () => page.getByRole('dialog');
const ticketCalls = () => second.seen.filter((item) => item.url.endsWith('/access/ticket')).length;

async function passwordStep(username: string): Promise<void> {
  await page.fill('input[name=username]', username);
  await page.fill('input[name=password]', PASSWORD);
  await dialog().getByRole('button', { name: 'Sign in' }).click();
}

before(async () => {
  // Starting the app signs in an account without a second factor, which must never see a code box.
  running = await startApp();
  ({ page } = running);
  second = await startMockHost();
});

after(async () => {
  await running?.stop();
  second?.close();
});

test('asks for a code after the password, and tries a wrong one only once', async () => {
  assert.equal(await page.locator('input[name=code]').count(), 0);
  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await page.fill('input[name=host]', `127.0.0.1:${second.target.port}`);
  await dialog().getByRole('button', { name: 'Connect' }).click();
  await dialog().getByRole('button', { name: 'Accept and remember' }).click();

  await passwordStep('keyonly');
  await dialog().getByText(/security key/).waitFor();

  await passwordStep('twofactor');
  await page.fill('input[name=code]', '000000');
  await running.picture('one-time-code');
  const before = ticketCalls();
  await page.keyboard.press('Enter');
  await dialog().getByText(/code was refused/).waitFor();
  await page.waitForTimeout(500);
  assert.equal(ticketCalls(), before + 1);
  assert.equal(await page.inputValue('input[name=code]'), '');
});

test('Back returns to the password, and a recovery key also works', async () => {
  await dialog().getByRole('button', { name: 'Back' }).click();
  await passwordStep('twofactor');
  await dialog().getByRole('button', { name: 'Use a recovery key instead' }).click();
  await page.fill('input[name=code]', 'aaaa-bbbb-cccc-dddd');
  await dialog().getByRole('button', { name: 'Verify' }).click();
  await dialog().waitFor({ state: 'detached' });
  await page.locator('[data-vmid="101"]').nth(1).waitFor();
});

test('signs in with the right code, typed with a space', async () => {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menu').getByText(`Disconnect from 127.0.0.1:${second.target.port}`).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await page.fill('input[name=host]', `127.0.0.1:${second.target.port}`);
  await dialog().getByRole('button', { name: 'Connect' }).click();
  await passwordStep('totponly');
  await page.locator('input[name=code]').waitFor();
  assert.equal(await dialog().getByText(/recovery key/).count(), 0);
  await page.fill('input[name=code]', '123 456');
  await page.keyboard.press('Enter');
  await dialog().waitFor({ state: 'detached' });
  await page.getByText('totponly@pve').waitFor();
  assert.deepEqual(running.problems, []);
});
