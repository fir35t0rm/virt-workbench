/** Opening the app a second time, in the built app: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;

before(async () => {
  running = await startApp();
});

after(() => running?.stop());

test('a second copy closes itself and brings the first one back', async () => {
  await running.minimize();
  assert.equal(await running.isMinimized(), true);
  assert.equal(await running.openSecondCopy(), 0);
  assert.equal(await running.isMinimized(), false);
  // The first copy is still signed in.
  assert.equal(await running.page.locator('[data-vmid="101"]').isVisible(), true);
  assert.deepEqual(running.problems, []);
});
