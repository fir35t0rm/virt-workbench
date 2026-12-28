/** Reading, ordering and checking snapshots, and the requests for them. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PveClient } from '../src/main/pveClient.ts';
import { buildSnapshot, readSnapshots, type SnapshotReply } from '../src/main/snapshots.ts';
import { snapshotRows } from '../src/renderer/snapshotTree.ts';
import { PASSWORD, startMockHost, type MockHost } from './mockHost.ts';

const list = (parents: Record<string, string | undefined>, here?: string) =>
  readSnapshots(
    [
      ...Object.entries(parents).map(([name, parent], index): SnapshotReply => ({ name, snaptime: 100 + index, ...(parent && { parent }) })),
      { name: 'current', ...(here && { parent: here }) },
    ],
    true,
  );
const rows = (parents: Record<string, string | undefined>, here?: string) =>
  snapshotRows(list(parents, here)).map(({ snapshot, depth }) => `${' '.repeat(depth)}${snapshot?.name ?? '*'}`);

test('puts snapshots in the order of their history', () => {
  assert.deepEqual(rows({}), ['*']);
  assert.deepEqual(rows({ a: undefined, b: 'a', c: 'b' }, 'c'), ['a', 'b', 'c', '*']);
  // After going back to "a", the history splits.
  assert.deepEqual(rows({ a: undefined, b: 'a', c: 'b' }, 'a'), ['a', ' b', ' c', ' *']);
  assert.deepEqual(rows({ a: undefined, b: 'a', c: 'b', d: 'a', e: 'd' }, 'e'), ['a', ' b', ' c', ' d', ' e', ' *']);
  // A parent that is gone, and parents that point at each other, hide nothing.
  assert.deepEqual(rows({ a: 'gone' }, 'a'), ['a', '*']);
  assert.deepEqual(rows({ a: 'b', b: 'a' }, 'a').sort(), ['*', 'a', 'b']);
});

test('reads what the host says about snapshots', () => {
  const { snapshots, running, problem } = readSnapshots(
    [
      { name: 'one', description: 'Before\nthe update\n', snaptime: 1764550000, vmstate: 1 },
      { name: 'broken', snapstate: 'delete', parent: 'one' },
      { name: 'current', running: 1, description: 'You are here!' },
    ],
    false,
  );
  assert.deepEqual(snapshots, [
    { name: 'one', notes: 'Before\nthe update', taken: 1764550000000, hasMemory: true, parent: null, complete: true },
    { name: 'broken', notes: '', taken: 0, hasMemory: false, parent: 'one', complete: false },
  ]);
  assert.equal(running, true);
  assert.match(problem, /can't have snapshots/);
});

test('checks a new snapshot', () => {
  assert.deepEqual(buildSnapshot({ name: 'before-update_2', notes: 'a&b', withMemory: true }, 'qemu'), {
    snapname: 'before-update_2', description: 'a&b', vmstate: '1',
  });
  assert.deepEqual(buildSnapshot({ name: 'ab', notes: '', withMemory: true }, 'lxc'), { snapname: 'ab' });
  for (const name of ['', 'a', '1st', 'has space', 'ü-name', 'x'.repeat(41), 'a/../b']) {
    assert.throws(() => buildSnapshot({ name, notes: '', withMemory: false }, 'qemu'), /2 to 40 letters/, name);
  }
  for (const name of ['current', 'Pending', 'vzdump']) {
    assert.throws(() => buildSnapshot({ name, notes: '', withMemory: false }, 'qemu'), /uses the name/);
  }
  assert.throws(() => buildSnapshot({ name: 'ab', notes: 'x'.repeat(8193), withMemory: false }, 'qemu'), /too long/);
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
const changes = () => mock.seen.filter((item) => item.method !== 'GET').map(({ method, url, body }) => [method, url.split('/101/')[1], body]);

test('takes, notes, reverts to and deletes a snapshot, and waits for each', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  assert.deepEqual([guest.canSnapshot, guest.canRevert], [true, true]);
  mock.seen.length = 0;
  mock.snapshotPolls = 3;
  await client.takeSnapshot(guest, { name: 'first', notes: 'n', withMemory: true });
  assert.equal(mock.seen.filter((item) => item.url.includes('/tasks/')).length, 4);
  mock.snapshotPolls = 1;
  const [snapshot] = (await client.snapshots(guest)).snapshots;
  await client.noteSnapshot(guest, snapshot!, '');
  await client.revertSnapshot(guest, snapshot!, true);
  await client.deleteSnapshot(guest, snapshot!);
  assert.deepEqual(changes(), [
    ['POST', 'snapshot', 'snapname=first&description=n&vmstate=1'],
    ['PUT', 'snapshot/first/config', 'description='],
    ['POST', 'snapshot/first/rollback', 'start=1'],
    ['DELETE', 'snapshot/first', ''],
  ]);
  assert.deepEqual((await client.snapshots(guest)).snapshots, []);
});

test('waits for a guest that starts after reverting', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 201)!;
  const running = () => mock.guests.find((item) => item.vmid === 201)!.status;
  await client.takeSnapshot(guest, { name: 'start', notes: '', withMemory: false });
  const [snapshot] = (await client.snapshots(guest)).snapshots;
  await client.revertSnapshot(guest, snapshot!, true);
  assert.equal(running(), 'running');
  await client.revertSnapshot(guest, snapshot!, false);
  assert.equal(running(), 'stopped');
});

test('leaves a snapshot alone if another has taken its name', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  await client.takeSnapshot(guest, { name: 'daily', notes: '', withMemory: false });
  const [snapshot] = (await client.snapshots(guest)).snapshots;
  mock.snapshots.get(101)!.list[0]!.snaptime += 60;
  mock.seen.length = 0;
  await assert.rejects(client.deleteSnapshot(guest, snapshot!), /no longer there, so nothing was changed/);
  await assert.rejects(client.revertSnapshot(guest, snapshot!, false), /no longer there/);
  assert.deepEqual(changes(), []);
});

test('explains a failure and a missing privilege', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  mock.failNextTask = 'no space left';
  await assert.rejects(client.takeSnapshot(guest, { name: 'second', notes: '', withMemory: false }), /no space left/);
  mock.noSnapshots.add(101);
  assert.match((await client.snapshots(guest)).problem, /can't have snapshots/);
  delete mock.permissions['/vms/101']!['VM.Snapshot'];
  const now = (await client.guests()).find((item) => item.vmid === 101)!;
  assert.deepEqual([now.canSnapshot, now.canRevert], [false, true]);
  await assert.rejects(client.takeSnapshot(guest, { name: 'third', notes: '', withMemory: false }), /VM\.Snapshot/);
});
