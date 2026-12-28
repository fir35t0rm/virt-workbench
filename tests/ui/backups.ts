/** Backups, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const dialog = () => page.getByRole('dialog', { name: /^Backups of/ });
const button = (name: string) => dialog().getByRole('button', { name, exact: true });
const field = (name: string) => dialog().locator(`[name=${name}]`);
const rows = () => dialog().locator('[data-backup]');
const made = () => mock.seen.filter((item) => item.method === 'POST' && item.url.endsWith('/vzdump')).map((item) => new URLSearchParams(item.body));
const submit = () => dialog().locator('form').getByRole('button', { name: 'Back up now' }).click();

async function open(vmid: number): Promise<void> {
  await guest(vmid).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Backups', exact: true }).click();
  await button('Back up now').waitFor();
}

before(async () => {
  running = await startApp((host) => {
    host.backups['backup-store']!.push(
      { volid: 'backup-store:backup/vzdump-qemu-101-old.vma.zst', vmid: 101, size: 6.1 * 1024 ** 3, ctime: 1764550000, notes: '<b>Before</b> the update', protected: 1 },
    );
  });
  ({ mock, page } = running);
});

after(() => running?.stop());

test('lists backups with their details, as plain text', async () => {
  await guest(101).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Backups' }).click();
  await dialog().getByText('This app does neither.').waitFor();
  assert.match((await rows().textContent()) ?? '', /6\.1 GiB on backup-store · protected/);
  await rows().click();
  await dialog().getByText('<b>Before</b> the update').waitFor();
  assert.equal(await dialog().locator('b').count(), 0);
  await running.picture('backup-list');
});

test('makes a backup, shows how far it is, and keeps the older one', async () => {
  mock.backupLog = ['INFO: starting new backup job', ...[10, 45, 80].map((n) => `INFO:  ${n}% (1.0 GiB of 32.0 GiB) in 3s`), 'INFO: Finished'];
  await button('Back up now').click();
  assert.equal(await field('backupNotes').inputValue(), 'web-01');
  await field('backupStorage').selectOption('backup-store');
  await dialog().getByText('500 GiB free. Older backups are kept.').waitFor();
  await running.picture('backup-form');
  await submit();
  await dialog().getByText(/This guest is backing up… 45%/).waitFor();
  await guest(101).getByText(/backing up… \d+%/).waitFor();
  assert.match(await dialog().locator('.log').innerText(), /starting new backup job/);
  assert.equal(await button('Back up now').getAttribute('aria-disabled'), 'true');
  await running.picture('backup-running');
  await dialog().getByText('The backup is finished.').waitFor({ timeout: 20_000 });
  assert.match(await dialog().locator('.log').innerText(), /INFO: Finished$/);
  assert.equal(await rows().count(), 2);
  assert.equal(made()[0]!.get('remove'), '0');
});

test('asks before it stops a running guest', async () => {
  mock.seen.length = 0;
  await button('Back up now').click();
  await field('backupStorage').selectOption('backup-store');
  await field('backupMode').selectOption('stop');
  await submit();
  const ask = page.getByRole('dialog', { name: 'Stop and back up 101 web-01?' });
  await ask.getByText('Its services go offline until then.').waitFor();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual(made(), []);
});

test('a backup can be stopped, and says so', async () => {
  mock.backupLog = Array.from({ length: 200 }, (_, index) => `INFO: line ${index}`);
  await field('backupMode').selectOption('snapshot');
  await submit();
  await dialog().getByText('INFO: line 0').waitFor();
  await button('Stop this backup').click();
  await dialog().getByText('The backup was stopped before it finished.').waitFor();
  assert.equal(await button('Stop this backup').count(), 0);
  await page.keyboard.press('Escape');
});

test('carries on when the window is closed, and a failure still shows', async () => {
  mock.backupLog = ['INFO: a', 'ERROR: Backup failed - no space left'];
  mock.failNextTask = 'job errors';
  await open(104);
  await button('Back up now').click();
  await field('backupStorage').selectOption('pbs-store');
  await submit();
  await button('Close').click();
  await guest(104).getByText('backing up…').waitFor();
  await page.getByText('Backup did not work for 104 test-vm').waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Dismiss' }).click();
  // The log is still there to read.
  await open(104);
  await button('Log of the last backup').click();
  await dialog().getByText('no space left').waitFor();
  assert.equal(made().at(-1)!.has('compress'), false);
  await page.keyboard.press('Escape');
});

test('warns about disks that are left out, and explains what the account lacks', async () => {
  mock.settings.get(201)!.push({ key: 'mp0', value: 'local-lvm:vm-201-disk-1,mp=/data,size=8G' });
  await open(201);
  await button('Back up now').click();
  await dialog().getByText('Not in this backup: Mount point 0 at /data.').waitFor();
  await running.picture('backup-left-out');
  await page.keyboard.press('Escape');

  await open(102);
  await dialog().getByText('It needs VM.Backup.').waitFor();
  assert.equal(await button('Back up now').getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Escape');

  mock.brokenStorages.add('pbs-store');
  await open(101);
  await dialog().getByText('These storages did not answer, so their backups are missing here: pbs-store.').waitFor();
  assert.deepEqual(running.problems, []);
});
