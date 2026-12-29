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

test('changes tags, and says so when the server keeps one to itself', async () => {
  mock.lockedTags.add('prod');
  await openFromSidebar(104);
  await section('options').click();
  await field('tags').fill('Web, prod');
  await save().click();
  await dialog().getByRole('alert').getByText("modifying tag 'prod'").waitFor();
  assert.equal(await field('tags').inputValue(), 'Web, prod');
  await field('tags').fill('Web  lab');
  await running.picture('edit-tags');
  await save().click();
  await closed();
  assert.equal(saves().at(-1)!.get('tags'), 'Web;lab');
  await guest(104).locator('.tags').getByText('web').waitFor();
  assert.deepEqual(await guest(104).locator('.tags span').allTextContents(), ['lab', 'web']);
  await openFromSidebar(104);
  await section('options').click();
  await field('tags').fill('');
  await save().click();
  await closed();
  assert.equal(saves().at(-1)!.get('delete'), 'tags');
  await guest(104).locator('.tags').waitFor({ state: 'detached' });
});

test('changes the boot order with the mouse or the keyboard', async () => {
  const rows = () => dialog().locator('[data-boot]').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.boot));
  const ticked = () => dialog().locator('[data-boot]:has(:checked)').count();
  await openFromSidebar(101);
  await section('boot').click();
  assert.deepEqual([await rows(), await ticked()], [['scsi0', 'ide2', 'net0'], 3]);
  await dialog().getByRole('button', { name: 'Move CD/DVD (IDE 2) up' }).click();
  await dialog().getByRole('checkbox', { name: 'Network adapter 0' }).uncheck();
  assert.deepEqual([await rows(), await ticked()], [['ide2', 'scsi0', 'net0'], 2]);
  await running.picture('edit-boot');
  // The button keeps the focus while its row moves, so it can be pressed again.
  await dialog().getByRole('checkbox', { name: 'Network adapter 0' }).press('Space');
  await dialog().getByRole('button', { name: 'Move Network adapter 0 up' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.deepEqual(await rows(), ['net0', 'ide2', 'scsi0']);
  assert.match((await section('boot').textContent()) ?? '', /changed.*Network adapter 0/);
  await save().click();
  await closed();
  assert.equal(saves().at(-1)!.get('boot'), 'order=net0;ide2;scsi0');
  await page.getByText(/next starts: Boot order\./).waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  mock.settings.get(101)!.splice(mock.settings.get(101)!.findIndex((item) => item.key === 'boot'), 1);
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
  await dialog().getByText('Enter the folder where the disk appears').waitFor();
  assert.deepEqual(saves(), []);
  await field('path').fill('/data');
  assert.equal(await field('backup').isChecked(), true);
  await running.picture('edit-new-container-disk');
  await save().click();
  await closed();
  assert.equal(saves()[0]!.get('mp0'), 'local-lvm:8,mp=/data,backup=1');
});

const act = (label: string) => dialog().getByRole('button', { name: label, exact: true }).click();
const question = (title: string) => page.getByRole('dialog', { name: title });

test('detaches a disk, attaches it again, then deletes it', async () => {
  const value = (key: string) => mock.settings.get(104)!.find((item) => item.key === key)?.value;
  mock.settings.set(104, [
    { key: 'memory', value: '2048' },
    { key: 'boot', value: 'order=scsi0' },
    { key: 'scsi0', value: 'local-lvm:vm-104-disk-0,size=32G' },
    { key: 'scsi1', value: 'local-lvm:vm-104-disk-1,size=4G' },
    { key: 'digest', value: 'disks' },
  ]);
  mock.seen.length = 0;
  await openFromSidebar(104);
  await section('scsi0').click();
  await dialog().getByText('This disk is in the boot order').waitFor();
  assert.equal(await dialog().getByRole('button', { name: 'Detach this disk' }).count(), 0);

  await section('scsi1').click();
  await act('Detach this disk');
  await act('Keep it attached');
  assert.equal(await save().isDisabled(), true);
  await act('Detach this disk');
  await save().click();
  const detach = question('Detach a disk of 104 test-vm-2?');
  await detach.getByText('The data stays on the storage').waitFor();
  await running.picture('edit-detach');
  await detach.getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual(saves(), []);
  await save().click();
  await detach.getByRole('button', { name: 'Detach' }).click();
  await closed();
  assert.equal(saves().at(-1)!.get('delete'), 'scsi1');
  assert.equal(value('unused0'), 'local-lvm:vm-104-disk-1');

  await openFromSidebar(104);
  await section('unused0').click();
  await act('Attach it again');
  await save().click();
  await closed();
  assert.equal(value('scsi1'), 'local-lvm:vm-104-disk-1,size=4G');
  assert.equal(value('unused0'), undefined);

  await openFromSidebar(104);
  await section('scsi1').click();
  await act('Detach this disk');
  await save().click();
  await detach.getByRole('button', { name: 'Detach' }).click();
  await closed();
  await openFromSidebar(104);
  await section('unused0').click();
  await act('Delete it for good');
  await save().click();
  const remove = question('Delete a disk of 104 test-vm-2?');
  await remove.getByText('"Unused disk 0" (local-lvm:vm-104-disk-1) and everything on it will be deleted for good').waitFor();
  // Enter must not delete by accident.
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel');
  await running.picture('edit-delete');
  assert.deepEqual(mock.deletedVolumes, []);
  await remove.getByRole('button', { name: 'Delete' }).click();
  await closed();
  assert.deepEqual(mock.deletedVolumes, ['local-lvm:vm-104-disk-1']);
  assert.equal(value('scsi0'), 'local-lvm:vm-104-disk-0,size=32G');
});

test('does not delete a disk whose number now belongs to another', async () => {
  const list = mock.settings.get(104)!;
  list.push({ key: 'unused0', value: 'local-lvm:vm-104-disk-5' });
  await openFromSidebar(104);
  await section('unused0').click();
  await act('Delete it for good');
  list.find((item) => item.key === 'unused0')!.value = 'local-lvm:vm-104-disk-6';
  list.find((item) => item.key === 'digest')!.value = 'changed';
  mock.seen.length = 0;
  await save().click();
  await question('Delete a disk of 104 test-vm-2?').getByRole('button', { name: 'Delete' }).click();
  await dialog().getByText('Someone else changed these settings').waitFor();
  // The choice is dropped, so saving again does nothing.
  assert.equal(await save().isDisabled(), true);
  await dialog().getByText('local-lvm:vm-104-disk-6').waitFor();
  assert.deepEqual(saves(), []);
  assert.equal(mock.deletedVolumes.length, 1);
  await page.keyboard.press('Escape');
  await closed();
});

test('a running container keeps a detached disk until it restarts, and protection stops it', async () => {
  await openFromSidebar(201);
  await section('mp0').click();
  await act('Detach this disk');
  await dialog().getByText('The container keeps it until it next starts').waitFor();
  await save().click();
  await question('Detach a disk of 201 dns-02?').getByRole('button', { name: 'Detach' }).click();
  await closed();
  await page.getByText('Saved. These change when 201 dns-02 next starts: Mount point 0.').waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();

  mock.settings.get(104)!.push({ key: 'protection', value: 1 });
  await openFromSidebar(104);
  await section('unused0').click();
  await dialog().getByText('Protection is on').waitFor();
  assert.equal(await dialog().getByRole('button', { name: 'Delete it for good' }).count(), 0);
  await page.keyboard.press('Escape');
  await closed();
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
