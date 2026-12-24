/** Light and dark mode in the built app: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { startApp, type RunningApp } from './startApp.ts';

const LIGHT = 'rgb(244, 245, 247)';
const DARK = 'rgb(27, 29, 33)';

let running: RunningApp;
let page: Page;

const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

async function openPreferences(): Promise<void> {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Preferences' }).click();
  await page.locator('select[name=theme]').waitFor();
}

async function choose(theme: string): Promise<void> {
  await openPreferences();
  await page.selectOption('select[name=theme]', theme);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
}

before(async () => {
  running = await startApp(undefined, { theme: 'dark' });
  ({ page } = running);
});

after(() => running?.stop());

test('starts in the saved mode', async () => {
  assert.equal(await background(), DARK);
  await page.locator('[data-vmid="201"]').click();
  await page.locator('[data-panel="201"] [data-state=connected]').waitFor();
  await running.picture('dark');
  await openPreferences();
  assert.equal(await page.inputValue('select[name=theme]'), 'dark');
  await running.picture('dark-preferences');
});

test('Cancel changes nothing', async () => {
  await page.selectOption('select[name=theme]', 'light');
  await page.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await background(), DARK);
});

test('changes straight away, and keeps the console connected', async () => {
  await choose('light');
  assert.equal(await background(), LIGHT);
  assert.equal(running.mock.terminals.length, 1);
  assert.equal(await page.locator('[data-panel="201"] [data-state=connected]').count(), 1);
});

test('can follow the system again', async () => {
  // The same result after either mode shows that neither one is still in force.
  const seen: string[] = [];
  for (const theme of ['light', 'dark']) {
    await choose(theme);
    await choose('system');
    seen.push(await background());
  }
  assert.equal(seen[0], seen[1]);
  await openPreferences();
  assert.equal(await page.inputValue('select[name=theme]'), 'system');
  assert.deepEqual(running.problems, []);
});
