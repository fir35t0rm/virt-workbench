/** A two-node cluster, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockGuest, MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;

const onHost = (vmid: number): MockGuest => mock.guests.find((item) => item.vmid === vmid)!;
const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const panel = (vmid: number) => page.locator(`[data-panel="${vmid}"]`);
const connected = (vmid: number) =>
  panel(vmid).locator('[data-state=connected]').waitFor({ state: 'attached' });
const refresh = () => page.getByRole('button', { name: 'Refresh' }).click();
const powerCalls = () =>
  mock.seen.filter((item) => item.method === 'POST' && item.url.includes('/status/')).map((item) => item.url);

/** Chooses an action from a guest's right-click menu, and confirms it if asked. */
async function power(vmid: number, action: string, confirm = true): Promise<void> {
  await guest(vmid).click({ button: 'right' });
  await page.getByRole('menuitem', { name: action, exact: true }).click();
  if (confirm) await page.getByRole('dialog').getByRole('button', { name: action }).click();
}

// The app connects to node n1. VM 104 and container 201 are on n2.
before(async () => {
  running = await startApp((host) => {
    for (const item of host.guests) {
      if (item.vmid === 104 || item.vmid === 201) item.node = 'n2';
      if (item.vmid === 104) item.status = item.listed = 'running';
    }
  });
  ({ mock, page } = running);
});

after(() => running?.stop());

test('one connection lists the guests of both nodes, once each', async () => {
  await guest(201).waitFor();
  assert.equal(await page.locator('[data-server]').count(), 1);
  assert.deepEqual(
    await page.locator('[data-vmid]').evaluateAll((all) => all.map((item) => item.getAttribute('data-vmid'))),
    ['101', '102', '103', '104', '201'],
  );
});

test('the sidebar shows the node of each guest', async () => {
  await guest(101).getByText('VM · running · n1', { exact: true }).waitFor();
  await guest(104).getByText('VM · running · n2', { exact: true }).waitFor();
  await guest(201).getByText('CT · running · n2', { exact: true }).waitFor();
  await running.picture('cluster');
});

test('each console goes to the node that holds its guest', async () => {
  for (const vmid of [101, 104, 201]) {
    await guest(vmid).click();
    await connected(vmid);
  }
  assert.deepEqual(mock.screens.map(({ vmid, node }) => [vmid, node]), [[101, 'n1'], [104, 'n2']]);
  assert.deepEqual(mock.terminals.map(({ vmid, node }) => [vmid, node]), [[201, 'n2']]);
});

test('a power action runs on the node that holds the guest', async () => {
  await power(201, 'Stop');
  await guest(201).getByText('CT · stopped').waitFor();
  assert.deepEqual(powerCalls(), ['/api2/json/nodes/n2/lxc/201/status/stop']);
  await power(201, 'Start', false);
  await guest(201).getByText('CT · running').waitFor();
  assert.equal(onHost(201).status, 'running');
});

test('a guest that has moved to the other node can be used again', async () => {
  onHost(104).node = 'n1';
  mock.screens.find(({ vmid }) => vmid === 104)!.peer.close();
  await guest(104).click();
  const reconnect = panel(104).getByRole('button', { name: 'Reconnect' });
  await reconnect.waitFor();
  await refresh();
  await guest(104).getByText('VM · running · n1', { exact: true }).waitFor();
  await reconnect.click();
  await connected(104);
  assert.equal(mock.screens.at(-1)!.node, 'n1');

  await power(104, 'Stop');
  await guest(104).getByText('VM · stopped').waitFor();
  assert.equal(powerCalls().at(-1), '/api2/json/nodes/n1/qemu/104/status/stop');
});

test('a node that is down does not stop the other from working', async () => {
  mock.offline.add('n2');
  onHost(201).listed = 'unknown';
  mock.terminals.at(-1)!.peer.close();
  await guest(201).getByText('CT · unknown').waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.server [role=alert]').count(), 0);

  await power(104, 'Start', false);
  await guest(104).getByText('VM · running').waitFor();
  await guest(101).click();
  await connected(101);
  assert.equal(await page.locator('[data-vmid]').count(), 5);
  assert.deepEqual(running.problems, []);
});
