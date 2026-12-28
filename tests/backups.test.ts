/** Checking a new backup, reading the host's replies, and following a backup to its end. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildBackup, disksLeftOut, readPercent } from '../src/main/backups.ts';
import { PveClient } from '../src/main/pveClient.ts';
import type { BackupMode, NewBackup } from '../src/shared/backups.ts';
import { PASSWORD, startMockHost, type MockHost } from './mockHost.ts';

const backup = (part: Partial<NewBackup> = {}): NewBackup => ({
  storage: 'backup-store', mode: 'snapshot', notes: '', isProtected: false, ...part,
});
const store = { storage: 'backup-store', type: 'dir' };

test('always tells the host to keep older backups', () => {
  assert.deepEqual(buildBackup(101, backup(), store), {
    vmid: '101', storage: 'backup-store', mode: 'snapshot', remove: '0', compress: 'zstd',
  });
  assert.deepEqual(
    buildBackup(101, backup({ mode: 'stop', notes: ' C:\\data\nsecond line ', isProtected: true }), { storage: 'pbs', type: 'pbs' }),
    { vmid: '101', storage: 'pbs', mode: 'stop', remove: '0', 'notes-template': 'C:\\\\data\\nsecond line', protected: '1' },
  );
  assert.throws(() => buildBackup(101, backup({ mode: 'other' as BackupMode }), store), /Choose how/);
  assert.throws(() => buildBackup(101, backup({ notes: 'x'.repeat(1025) }), store), /too long/);
});

test('names the disks that a backup leaves out', () => {
  assert.deepEqual(
    disksLeftOut('lxc', {
      rootfs: 'local-lvm:vm-201-disk-0,size=8G',
      mp0: 'local-lvm:vm-201-disk-1,mp=/data,backup=1,size=8G',
      mp1: 'local-lvm:vm-201-disk-2,mp=/var/lib/app,size=8G',
      mp2: '/mnt/host,mp=/host,backup=1',
      mp10: 'local-lvm:vm-201-disk-3,mp=/last,backup=0,size=8G',
    }),
    ['Mount point 1 at /var/lib/app', 'Mount point 2 at /host', 'Mount point 10 at /last'],
  );
  assert.deepEqual(
    disksLeftOut('qemu', {
      scsi0: 'local-lvm:vm-101-disk-0,size=32G',
      scsi1: 'local-lvm:vm-101-disk-1,backup=0,size=32G',
      ide2: 'none,media=cdrom,backup=0',
    }),
    ['Hard disk (SCSI 1)'],
  );
});

test('reads how far a backup is', () => {
  assert.equal(readPercent(['INFO:   3% (1.0 GiB of 32.0 GiB) in 3s', 'INFO:  45% (14.4 GiB of 32.0 GiB) in 9s', 'INFO: status']), 45);
  assert.equal(readPercent(['INFO: 100% (32.0 GiB of 32.0 GiB) in 60s']), 100);
  assert.equal(readPercent(['INFO: total: 50% done', 'INFO: archive file size: 1GB']), null);
});

let mock: MockHost;
let client: PveClient;
before(async () => {
  mock = await startMockHost();
  client = new PveClient(mock.target, mock.pin);
  await client.signIn('tester', 'pve', PASSWORD);
});
after(() => {
  client.signOut();
  mock.close();
});
const guest = async (vmid: number) => (await client.guests()).find((item) => item.vmid === vmid)!;

test('makes a backup, passes on the log once, and keeps the older one', async () => {
  const web = await guest(101);
  assert.equal(web.canBackup, true);
  mock.backups['backup-store']!.push({ volid: 'backup-store:backup/old.zst', vmid: 101, size: 1, ctime: 1764550000 });
  // Another guest's backup must not show.
  mock.backups['backup-store']!.push({ volid: 'backup-store:backup/other.zst', vmid: 104, size: 1, ctime: 1764550000 });
  const lines: string[] = [];
  let last: number | null = null;
  await client.backUp(web, backup({ notes: 'a\\b\nc', isProtected: true }), (more, percent) => {
    lines.push(...more);
    last = percent;
  });
  assert.deepEqual(lines, mock.backupLog);
  assert.equal(last, 100);
  const { backups, storages, unread } = await client.backups(web);
  assert.deepEqual(backups.map((item) => [item.volume.split('/')[1], item.notes, item.isProtected]), [
    ['vzdump-101-2.zst', 'a\\b\nc', true],
    ['old.zst', '', false],
  ]);
  // The account may not put anything on "other-store".
  assert.deepEqual(storages, [{ id: 'backup-store', free: 500 * 1024 ** 3 }, { id: 'pbs-store', free: null }]);
  assert.deepEqual(unread, []);
});

test('stops a backup, and explains failures', async () => {
  const web = await guest(101);
  mock.backupLog = Array.from({ length: 50 }, (_, index) => `INFO: line ${index}`);
  const stopped = assert.rejects(client.backUp(web, backup(), () => void client.stopBackup(web).catch(() => {})), /stopped before it finished/);
  await stopped;
  await assert.rejects(client.stopBackup(web), /No backup of this guest is running/);
  mock.backupLog = ['INFO: start'];
  mock.failNextTask = 'job errors';
  await assert.rejects(client.backUp(web, backup(), () => {}), /The host reported: job errors/);
  await assert.rejects(client.backUp(web, backup({ storage: 'other-store' }), () => {}), /Choose a storage/);
  mock.brokenStorages.add('pbs-store');
  assert.deepEqual((await client.backups(web)).unread, ['pbs-store']);
  mock.brokenStorages.clear();
});

test('says what may still be happening when the session ends', async () => {
  const other = new PveClient(mock.target, mock.pin);
  await other.signIn('tester', 'pve', PASSWORD);
  const web = (await other.guests()).find((item) => item.vmid === 101)!;
  mock.backupLog = Array.from({ length: 50 }, () => 'INFO: busy');
  await assert.rejects(other.backUp(web, backup(), () => other.signOut()), /signed out. The backup may still be running/);
});
