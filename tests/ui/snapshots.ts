/** Snapshots, in the built app against the mock host: npm run test:ui */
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
const connected = (vmid: number) => panel(vmid).locator('[data-state=connected]').waitFor({ state: 'attached' });
const dialog = () => page.getByRole('dialog', { name: /^Snapshots of/ });
const question = (title: RegExp) => page.getByRole('dialog', { name: title });
const button = (name: string) => dialog().getByRole('button', { name, exact: true });
const row = (name: string) => dialog().locator(`[data-snapshot="${name}"]`);
const calls = () => mock.seen.filter((item) => item.method !== 'GET' && item.url.includes('/snapshot'));
const names = () => dialog().locator('[data-snapshot] span:first-of-type').allTextContents();

async function open(vmid: number): Promise<void> {
  await guest(vmid).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Snapshots', exact: true }).click();
  await row('').waitFor();
}

before(async () => {
  running = await startApp();
  ({ mock, page } = running);
});

after(() => running?.stop());

test('takes a snapshot of a running VM with its memory', async () => {
  await guest(101).click();
  await connected(101);
  await page.getByRole('toolbar').getByRole('button', { name: 'Snapshots' }).click();
  await dialog().getByText('This guest has no snapshots').waitFor();
  await button('Take snapshot').click();
  const name = dialog().locator('[name=snapshotName]');
  assert.match(await name.inputValue(), /^snap-\d{8}-\d{4}$/);
  assert.equal(await dialog().locator('[name=memoryToo]').isChecked(), true);
  await name.fill('before-update');
  await dialog().locator('[name=snapshotNotes]').fill('<b>Before</b> the update');
  await running.picture('snapshot-take');
  await dialog().locator('form').getByRole('button', { name: 'Take snapshot' }).click();
  await row('before-update').waitFor();
  await dialog().getByText('Memory: included').waitFor();
  assert.equal(calls()[0]!.body, new URLSearchParams({ snapname: 'before-update', description: '<b>Before</b> the update', vmstate: '1' }).toString());
  // Notes are plain text here, so nothing in them is read as HTML.
  assert.equal(await dialog().locator('[name=notes]').inputValue(), '<b>Before</b> the update');
  assert.equal(await dialog().locator('b').count(), 0);
});

test('explains a name that is refused, and keeps what was typed', async () => {
  await button('Take snapshot').first().click();
  await dialog().locator('[name=snapshotName]').fill('before-update');
  await dialog().locator('[name=snapshotNotes]').fill('Second');
  const take = dialog().locator('form').getByRole('button', { name: 'Take snapshot' });
  await take.click();
  await dialog().getByText("snapshot name 'before-update' already used").waitFor();
  assert.equal(await dialog().locator('[name=snapshotNotes]').inputValue(), 'Second');
  await dialog().locator('[name=snapshotName]').fill('after update');
  await take.click();
  await dialog().getByText('The name needs 2 to 40 letters').waitFor();
  await dialog().locator('[name=snapshotName]').fill('after-update');
  await dialog().locator('[name=memoryToo]').uncheck();
  await take.click();
  await dialog().getByText('Memory: not included').waitFor();
  assert.deepEqual(await names(), ['before-update', 'after-update', 'You are here']);
});

test('reverts after asking, and the console comes back by itself', async () => {
  mock.settings.get(101)!.find((item) => item.key === 'cores')!.value = 8;
  mock.settings.get(101)!.find((item) => item.key === 'description')!.value = 'Newer notes';
  mock.seen.length = 0;
  await row('before-update').click();
  assert.equal(await dialog().locator('[name=startAfter]').count(), 0);
  await button('Revert to this').click();
  const ask = question(/^Revert 101 web-01 to "before-update"\?/);
  await ask.getByText('It is running, and is cut off without shutting down. It then carries on running').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel');
  await ask.getByText("the guest's notes stay as they are now").waitFor();
  await running.picture('snapshot-revert');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual(calls(), []);
  await button('Revert to this').click();
  await ask.getByRole('button', { name: 'Revert' }).click();
  await dialog().getByText('The guest as it is now').waitFor();
  assert.deepEqual(calls().map((item) => [item.url.split('/101/')[1], item.body]), [['snapshot/before-update/rollback', '']]);
  // The history now splits after the snapshot.
  assert.deepEqual(await names(), ['before-update', 'after-update', 'You are here']);
  assert.equal(await row('after-update').getAttribute('class'), 'depth-1');
  await running.picture('snapshot-tree');
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached' });
  await connected(101);
  assert.equal(mock.settings.get(101)!.find((item) => item.key === 'cores')!.value, 2);
  assert.equal(mock.settings.get(101)!.find((item) => item.key === 'description')!.value, 'Newer notes');
});

test('a guest without memory in its snapshot is started only if asked', async () => {
  await open(101);
  await row('after-update').click();
  const start = dialog().locator('[name=startAfter]');
  // It runs now, so it is likely wanted running afterwards.
  assert.equal(await start.isChecked(), true);
  await start.uncheck();
  await button('Revert to this').click();
  const ask = question(/^Revert 101/);
  await ask.getByText('It is off afterwards.').waitFor();
  await ask.getByRole('button', { name: 'Revert' }).click();
  await guest(101).getByText('VM · stopped').waitFor();
  assert.equal(calls().at(-1)!.body, '');
});

test('changes notes, and deletes after asking', async () => {
  await row('before-update').click();
  assert.equal(await button('Save notes').count(), 0);
  await dialog().locator('[name=notes]').fill('Changed');
  await button('Save notes').click();
  await button('Save notes').waitFor({ state: 'detached' });
  assert.equal(mock.snapshots.get(101)!.list[0]!.description, 'Changed');
  await button('Delete').click();
  await question(/^Delete the snapshot "before-update" of 101 web-01/).getByRole('button', { name: 'Delete' }).click();
  await row('before-update').waitFor({ state: 'detached' });
  assert.deepEqual(await names(), ['after-update', 'You are here']);
  await page.keyboard.press('Escape');
});

test('a long snapshot carries on when the window is closed, and a failure still shows', async () => {
  mock.snapshotPolls = 6;
  mock.failNextTask = 'no space left on the storage';
  await open(201);
  await button('Take snapshot').click();
  // Only a VM can have its memory included.
  assert.equal(await dialog().locator('[name=memoryToo]').count(), 0);
  await dialog().locator('form').getByRole('button', { name: 'Take snapshot' }).click();
  await dialog().getByText('This guest is taking a snapshot…').waitFor();
  assert.equal(await button('Take snapshot').first().getAttribute('aria-disabled'), 'true');
  await button('Close').click();
  await guest(201).getByText('taking a snapshot…').waitFor();
  await page.getByText('Take snapshot did not work for 201 dns-01').waitFor();
  await page.getByText('no space left on the storage').waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  mock.snapshotPolls = 1;
});

test('offers only what the account and the storage allow', async () => {
  mock.noSnapshots.add(201);
  await open(201);
  await dialog().getByText("This guest can't have snapshots").waitFor();
  assert.equal(await button('Take snapshot').getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Escape');

  // Shared by the mock's guests.
  const may = mock.permissions['/vms/101']!;
  delete may['VM.Snapshot'];
  delete may['VM.PowerMgmt'];
  await page.getByRole('complementary').getByRole('button', { name: 'Refresh' }).click();
  await page.waitForTimeout(500);
  await open(101);
  await dialog().getByText('It needs VM.Snapshot.', { exact: false }).waitFor();
  await row('after-update').click();
  assert.equal(await button('Delete').count(), 0);
  assert.equal(await button('Revert to this').isDisabled(), false);
  await dialog().locator('[name=startAfter]').check();
  await dialog().getByText('This would start or stop the guest, so it needs VM.PowerMgmt.').waitFor();
  assert.equal(await button('Revert to this').isDisabled(), true);
  assert.deepEqual(running.problems, []);
});
