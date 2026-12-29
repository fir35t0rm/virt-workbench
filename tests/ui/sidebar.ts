/** The sidebar's filter and width, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let page: Page;

const search = () => page.getByRole('searchbox', { name: 'Filter guests' });
const listed = () => page.locator('[data-vmid]').evaluateAll((rows) => rows.map((row) => Number((row as HTMLElement).dataset.vmid)));
const edge = () => page.getByRole('separator', { name: 'Sidebar width' });
const width = () => page.getByRole('complementary').evaluate((aside) => aside.getBoundingClientRect().width);
const connected = () => page.locator('[data-panel="101"] [data-state=connected]').count();

async function drag(to: number): Promise<void> {
  const box = (await edge().boundingBox())!;
  // From beside the line, because the line itself is too thin to hit.
  await page.mouse.move(box.x + 3, 500);
  await page.mouse.down();
  await page.mouse.move(to - 40, 520, { steps: 4 });
  await page.mouse.move(to, 520);
  await page.mouse.up();
}

before(async () => {
  running = await startApp();
  ({ page } = running);
});

after(() => running?.stop());

test('filters by name or ID, with every word', async () => {
  assert.deepEqual(await listed(), [101, 102, 103, 104, 201]);
  await search().fill('WEB');
  assert.deepEqual(await listed(), [101]);
  await search().fill('10');
  assert.deepEqual(await listed(), [101, 102, 103, 104]);
  await search().fill(' 10  test ');
  assert.deepEqual(await listed(), [104]);
  await running.picture('filter');
  await search().fill('nothing');
  await page.getByText('No matching guests.').waitFor();
  await search().press('Escape');
  assert.equal(await search().inputValue(), '');
  assert.equal((await listed()).length, 5);
});

test('sorts the guests, and remembers how', async () => {
  const sort = page.getByRole('combobox', { name: 'Sort guests' });
  assert.equal(await sort.inputValue(), 'id');
  await sort.selectOption('name');
  assert.deepEqual(await listed(), [201, 103, 104, 101, 102]);
  await sort.selectOption('status');
  const states = await page.locator('.guest .dot').evaluateAll((dots) => dots.map((dot) => dot.classList.contains('running')));
  assert.deepEqual(states, states.toSorted((a, b) => Number(b) - Number(a)));
  assert.ok(states.includes(true) && states.includes(false));
  await running.picture('sorted');
  assert.equal(await page.evaluate(() => localStorage.getItem('guestSort')), 'status');
  await sort.selectOption('id');
});

test('shows tags, and finds guests by them', async () => {
  assert.deepEqual(await page.locator('[data-vmid="101"] .tags span').allTextContents(), ['a', 'b']);
  const colours = (tag: string) =>
    page.locator('[data-vmid="101"] .tags').getByText(tag, { exact: true }).evaluate((element) => {
      const { backgroundColor, color } = getComputedStyle(element);
      return [backgroundColor, color];
    });
  assert.deepEqual(await colours('a'), ['rgb(130, 174, 174)', 'rgb(0, 0, 0)']);
  // An administrator has chosen this one.
  assert.deepEqual(await colours('b'), ['rgb(0, 51, 102)', 'rgb(255, 255, 255)']);
  assert.equal(await page.locator('[data-vmid="102"] .tags').count(), 0);
  running.mock.guests.find((guest) => guest.vmid === 104)!.tags = 'production;office-floor-2;linux;never-restart';
  await search().fill('floor');
  await page.locator('[data-vmid="104"]').waitFor();
  assert.deepEqual(await listed(), [104]);
  await search().fill('');
  await running.picture('tags');
});

test('finds guests in a folded group, and stays after full screen', async () => {
  const group = page.locator('.server-name');
  await group.click();
  assert.deepEqual(await listed(), []);
  await search().fill('dns');
  assert.deepEqual(await listed(), [201]);
  await search().fill('');
  assert.deepEqual(await listed(), []);
  await group.click();

  await search().fill('web');
  await page.locator('[data-vmid="101"]').click();
  await page.locator('[data-panel="101"] [data-state=connected]').waitFor();
  await running.pressCtrlAlt('Enter');
  await page.getByRole('complementary').waitFor({ state: 'detached' });
  await running.pressCtrlAlt('Enter');
  await page.getByRole('complementary').waitFor();
  assert.equal(await search().inputValue(), 'web');
});

test('the edge resizes the sidebar and leaves the console alone', async () => {
  assert.equal(await width(), 280);
  await page.locator('[data-panel="101"] canvas').click();
  const typing = () => page.evaluate(() => document.activeElement?.tagName);
  assert.equal(await typing(), 'CANVAS');

  await drag(400);
  assert.equal(await width(), 400);
  await running.picture('wide-sidebar');
  assert.equal(await typing(), 'CANVAS');
  await drag(20);
  assert.equal(await width(), 180);
  await running.picture('narrow-sidebar');
  await drag(1100);
  assert.ok((await width()) <= (await page.evaluate(() => innerWidth / 2)));
  assert.equal(await connected(), 1);

  await edge().dblclick();
  assert.equal(await width(), 280);
  await edge().focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await width(), 296);
});

test('the width is kept for next time', async () => {
  await page.reload();
  await page.getByRole('button', { name: 'Connect to a server' }).waitFor();
  assert.equal(await width(), 296);
  assert.equal(await search().isDisabled(), true);
  assert.deepEqual(running.problems, []);
});
