/** Changing a VM's settings, in the built app against the mock host: npm run test:ui */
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
const setting = (vmid: number, id: string) => panel(vmid).locator(`[data-setting="${id}"] dd`);
const dialog = () => page.getByRole('dialog');
const section = (id: string) => dialog().locator(`[data-section="${id}"]`);
const save = () => dialog().getByRole('button', { name: 'Save' });
const field = (name: string) => dialog().locator(`[name="${name}"]`);
const saves = () => mock.seen.filter((item) => ['PUT', 'POST'].includes(item.method) && /\/(config|resize)$/.test(item.url)).map((item) => new URLSearchParams(item.body));
const closed = () => dialog().waitFor({ state: 'detached' });

async function openFromSidebar(vmid: number): Promise<void> {
  await guest(vmid).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await section('memory').waitFor();
}

before(async () => {
  running = await startApp();
  ({ mock, page } = running);
});

after(() => running?.stop());

test('changes a VM that is off, and shows the new values', async () => {
  await guest(104).click();
  await setting(104, 'memory').getByText('2 GiB').waitFor();
  await panel(104).getByRole('button', { name: 'Change settings' }).click();
  await field('memory').waitFor();
  assert.equal(await save().isDisabled(), true);
  await field('memory').fill('3072');
  await section('processor').click();
  await field('cores').fill('4');
  await running.picture('edit-processor');
  await section('options').click();
  await field('name').fill('test-vm-2');
  assert.match((await section('memory').textContent()) ?? '', /changed.*3 GiB/);
  await save().click();
  await closed();
  await setting(104, 'memory').getByText('3 GiB').waitFor();
  assert.equal(await setting(104, 'processor').textContent(), '4');
  await guest(104).getByText('104 test-vm-2').waitFor();
  assert.equal(await page.getByText(/^Saved\./).count(), 0);
  assert.deepEqual(saves().map((form) => [...form.keys()].sort()), [['cores', 'digest', 'memory', 'name']]);
});

test('Cancel and Escape send nothing', async () => {
  mock.seen.length = 0;
  await openFromSidebar(104);
  await field('memory').fill('512');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await closed();
  await openFromSidebar(104);
  assert.equal(await field('memory').inputValue(), '3072');
  await page.keyboard.press('Escape');
  await closed();
  assert.deepEqual(saves(), []);
});

test('a running VM says what waits for a restart', async () => {
  await guest(101).click();
  await panel(101).locator('[data-state=connected]').waitFor({ state: 'attached' });
  const opened = mock.screens.length;
  mock.seen.length = 0;
  await openFromSidebar(101);
  // What it will be after the restart, not what it is now.
  assert.equal(await field('memory').inputValue(), '8192');
  await field('memory').fill('6144');
  await section('ide2').click();
  await field('image').selectOption('nas:iso/ubuntu-24.04.3-live-server-amd64.iso');
  await section('net0').click();
  await field('bridge').selectOption('vmbr1');
  await field('vlan').fill('');
  await running.picture('edit-network');
  await save().click();
  await closed();
  await page.getByText('Saved. These change when 101 web-01 next starts: Memory. Use Reboot').waitFor();
  await running.picture('edit-notice');
  const [form] = saves();
  assert.equal(form!.get('ide2'), 'nas:iso/ubuntu-24.04.3-live-server-amd64.iso,media=cdrom');
  assert.equal(form!.get('net0'), 'virtio=02:00:00:00:01:01,bridge=vmbr1,firewall=1');
  assert.equal(form!.has('delete'), false);
  assert.equal(mock.screens.length, opened);
  await page.getByRole('button', { name: 'Dismiss' }).click();
});

test('typing in the window does not reach the console', async () => {
  mock.keys.length = 0;
  await openFromSidebar(101);
  await section('notes').click();
  await field('notes').click();
  await page.keyboard.type('new ');
  assert.deepEqual(mock.keys, []);
  assert.match(await field('notes').inputValue(), /new /);
  await field('notes').fill('# Lab');
  await save().click();
  await closed();
  assert.equal(saves().at(-1)!.get('description'), '# Lab');
});

test('explains a wrong value and keeps what was entered', async () => {
  mock.seen.length = 0;
  await openFromSidebar(104);
  await field('memory').fill('');
  await section('processor').click();
  await field('cores').fill('2');
  await save().click();
  await dialog().getByText('Memory must be a whole number').waitFor();
  assert.deepEqual(saves(), []);
  await section('memory').click();
  await field('memory').fill('1024');
  mock.failNextSave = 'the host said no';
  await save().click();
  await dialog().getByText('memory: the host said no').waitFor();
  assert.equal(await field('memory').inputValue(), '1024');
  await save().click();
  await closed();
  assert.equal(saves().at(-1)!.get('cores'), '2');
});

test("never overwrites someone else's change", async () => {
  await openFromSidebar(104);
  await section('processor').click();
  await field('cores').fill('8');
  const list = mock.settings.get(104)!;
  list.find((item) => item.key === 'memory')!.value = '7168';
  list.find((item) => item.key === 'digest')!.value = 'theirs';
  mock.seen.length = 0;
  await save().click();
  await dialog().getByText('Someone else changed these settings').waitFor();
  assert.deepEqual(saves(), []);
  // Their change shows, and the user's own is still there.
  assert.match((await section('memory').textContent()) ?? '', /7 GiB/);
  assert.equal(await field('cores').inputValue(), '8');
  await running.picture('edit-conflict');
  await save().click();
  await closed();
  assert.deepEqual([...saves()[0]!], [['cores', '8'], ['digest', 'theirs']]);
});

test('changes a container, with its addresses and DNS', async () => {
  await openFromSidebar(201);
  assert.equal(await section('ide2').count(), 0);
  const warning = dialog().getByText('This applies as soon as you save');
  assert.equal(await warning.count(), 0);
  await field('memory').fill('256');
  await warning.waitFor();
  await field('swap').fill('0');
  await section('processor').click();
  await field('allCores').check();
  assert.equal(await field('cores').count(), 0);

  await section('net0').click();
  assert.equal(await field('mode4').inputValue(), 'dhcp');
  await field('mode4').selectOption({ label: 'Fixed' });
  await save().click();
  await dialog().getByText('Enter an IPv4 address with its prefix length').waitFor();
  await field('ipv4').fill('192.0.2.30/24');
  await field('gateway4').fill('192.0.2.1');
  await field('mode6').selectOption({ label: 'SLAAC' });
  // Choosing one address must not undo the other.
  assert.equal(await field('ipv4').inputValue(), '192.0.2.30/24');
  await running.picture('edit-container-network');

  await section('dns').click();
  await field('name').fill('dns-02');
  await field('dnsServers').fill('192.0.2.53, 192.0.2.54');
  await running.picture('edit-container-dns');
  mock.seen.length = 0;
  await save().click();
  await closed();
  const notice = page.getByText('Saved. These change when 201 dns-01 next starts: DNS servers.');
  await notice.waitFor();
  assert.doesNotMatch((await notice.textContent()) ?? '', /inside the VM/);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  const [form] = saves();
  const { digest: _digest, ...sent } = Object.fromEntries(form!);
  assert.deepEqual(sent, {
    memory: '256',
    swap: '0',
    hostname: 'dns-02',
    nameserver: '192.0.2.53 192.0.2.54',
    net0: 'name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:02:01,ip=192.0.2.30/24,type=veth,gw=192.0.2.1,ip6=auto',
    delete: 'cores',
  });
  await guest(201).getByText('201 dns-02').waitFor();
});

test('enlarges a disk and adds another', async () => {
  mock.seen.length = 0;
  await openFromSidebar(101);
  await section('scsi0').click();
  await field('size').fill('20');
  await save().click();
  await dialog().getByText("can't be made smaller. It has 32 GiB now").waitFor();
  assert.deepEqual(saves(), []);
  await field('size').fill('48');
  await dialog().getByText("A disk can't be made smaller again").waitFor();
  await dialog().getByRole('button', { name: 'Add disk' }).click();
  assert.equal(await dialog().getByRole('button', { name: 'Add disk' }).count(), 0);
  // "nas" is left out, because the account may not put disks there.
  assert.deepEqual(await field('storage').locator('option').allTextContents(), ['Choose a storage', 'local-lvm']);
  await field('storage').selectOption('local-lvm');
  await dialog().getByText('200 GiB free').waitFor();
  assert.equal(await field('path').count(), 0);
  await field('newSize').fill('16');
  await running.picture('edit-new-disk');
  await save().click();
  await closed();
  assert.deepEqual(saves().map((form) => form.get('size') ?? form.get('scsi1')), ['48G', 'local-lvm:16']);
  await page.locator('[data-vmid="101"]').click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Show or hide console view' }).click();
  await setting(101, 'scsi1').getByText('16 GiB on local-lvm').waitFor();
  assert.equal(await setting(101, 'scsi0').textContent(), '48 GiB on local-lvm');
});

test('a disk that was added despite an error is not added twice', async () => {
  await openFromSidebar(101);
  await dialog().getByRole('button', { name: 'Add disk' }).click();
  await field('storage').selectOption('local-lvm');
  await section('options').click();
  await field('protection').check();
  mock.failNextHotplug = 'hotplug problem - no such bus';
  mock.seen.length = 0;
  await save().click();
  await dialog().getByText(/hotplug problem - no such bus.*The new disk was added/).waitFor();
  assert.equal(await section('new-disk').count(), 0);
  assert.equal(await section('scsi2').count(), 1);
  assert.equal(await save().isDisabled(), true);
  await page.keyboard.press('Escape');
  await closed();
  assert.equal(saves().length, 1);
});

test('adds a disk to a container, or changes its mind', async () => {
  await openFromSidebar(201);
  await dialog().getByRole('button', { name: 'Add disk' }).click();
  await dialog().getByRole('button', { name: "Don't add it" }).click();
  assert.equal(await save().isDisabled(), true);
  await dialog().getByRole('button', { name: 'Add disk' }).click();
  await field('storage').selectOption('local-lvm');
  mock.seen.length = 0;
  await save().click();
  await dialog().getByText('Enter the folder where the new disk appears').waitFor();
  assert.deepEqual(saves(), []);
  await field('path').fill('/data');
  assert.equal(await field('backup').isChecked(), true);
  await running.picture('edit-new-container-disk');
  await save().click();
  await closed();
  assert.equal(saves()[0]!.get('mp0'), 'local-lvm:8,mp=/data,backup=1');
});

test('offers only what the account may change', async () => {
  const problem = async (vmid: number) => {
    await guest(vmid).click({ button: 'right' });
    const title = await page.getByRole('menuitem', { name: 'Settings', exact: true }).getAttribute('title');
    await page.keyboard.press('Escape');
    return title ?? '';
  };
  assert.match(await problem(102), /VM\.Config/);
  delete mock.permissions['/vms/104']!['VM.Config.Network'];
  delete mock.permissions['/vms/104']!['VM.Config.Memory'];
  // Shared by the mock's guests, so 101 loses them too.
  await page.getByRole('complementary').getByRole('button', { name: 'Refresh' }).click();
  await page.waitForTimeout(500);
  await openFromSidebar(104);
  await dialog().getByText("Your account can't change this. It needs VM.Config.Memory.").waitFor();
  assert.equal(await field('memory').isDisabled(), true);
  await section('processor').click();
  assert.equal(await field('cores').isDisabled(), false);
  await page.keyboard.press('Escape');
  await closed();
  assert.deepEqual(running.problems, []);
});
