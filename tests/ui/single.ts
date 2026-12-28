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

const windowsOnly = process.platform !== 'win32' && 'Only Windows has drive letters.';
for (const letter of ['small', 'capital']) {
  test(`works from a folder with a ${letter} drive letter`, { skip: windowsOnly }, async () => {
    const folder = process.cwd().replace(/^./, (drive) =>
      letter === 'small' ? drive.toLowerCase() : drive.toUpperCase(),
    );
    // Starting includes signing in, which fails if the app refuses its own page.
    const other = await startApp(undefined, undefined, folder);
    try {
      assert.deepEqual(other.problems, []);
    } finally {
      await other.stop();
    }
  });
}
