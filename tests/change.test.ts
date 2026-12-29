/** Turning choices in the settings window into a request to the host. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PveClient } from '../src/main/pveClient.ts';
import { buildChange, buildResizes, readEditable, type ConfigReply } from '../src/main/settingsChange.ts';
import { NO_ADDRESS_YET, type Addresses, type SettingsChange } from '../src/shared/edit.ts';
import { PASSWORD, startMockHost, type MockHost } from './mockHost.ts';

const CONFIG: ConfigReply = {
  digest: 'd1',
  memory: '4096',
  balloon: 2048,
  cores: 2,
  sockets: 1,
  name: 'web-01',
  ostype: 'l26',
  agent: 'enabled=1,fstrim_cloned_disks=1',
  onboot: 1,
  description: 'Hello\n',
  scsi0: 'local-lvm:vm-101-disk-0,iothread=1,size=32G',
  ide0: 'local-lvm:vm-101-cloudinit,media=cdrom,size=4M',
  ide2: 'local:iso/a.iso,media=cdrom,size=790M',
  net0: 'virtio=02:00:00:00:01:01,bridge=vmbr0,firewall=1,tag=10',
  net1: 'e1000=02:00:00:00:01:02,bridge=vmbr1,link_down=1',
  cipassword: '**********',
};
const build = (change: SettingsChange, config = CONFIG) => buildChange('qemu', config, change);

test('reads what the window can change, and no cloud-init drives or secrets', () => {
  const settings = readEditable('qemu', CONFIG);
  assert.deepEqual(settings.drives, [{ id: 'ide2', label: 'CD/DVD (IDE 2)', image: 'local:iso/a.iso' }]);
  assert.deepEqual(settings.adapters, [
    { id: 'net0', label: 'Network adapter 0', bridge: 'vmbr0', vlan: 10, connected: true },
    { id: 'net1', label: 'Network adapter 1', bridge: 'vmbr1', vlan: null, connected: false },
  ]);
  assert.deepEqual([settings.memory, settings.leastMemory, settings.guestAgent], [4096, 2048, true]);
  assert.deepEqual(settings.disks, [
    { id: 'scsi0', label: 'Hard disk (SCSI 0)', storage: 'local-lvm', volume: 'local-lvm:vm-101-disk-0', size: 32, starts: true },
  ]);
  assert.doesNotMatch(JSON.stringify(settings), /\*{10}|cloudinit/);
  assert.equal(readEditable('qemu', { digest: 'x', memory: 'current=8192' }).memory, 8192);
  assert.throws(() => readEditable('qemu', { memory: 512 }), /which version/);
});

test('sends only what is new', () => {
  assert.deepEqual(build({}), {});
  assert.deepEqual(build({ memory: 4096, cores: 2, name: 'web-01', drives: { ide2: 'local:iso/a.iso' }, adapters: { net0: { vlan: 10 } } }), {});
  assert.deepEqual(build({ memory: 8192, startAtBoot: false, protection: true }), { memory: '8192', onboot: '0', protection: '1' });
  assert.deepEqual(build({ notes: '' }), { delete: 'description' });
  assert.deepEqual(build({ notes: 'a=1&b, ü' }), { description: 'a=1&b, ü' });
});

test('keeps the other options of an adapter, the agent and the MAC address', () => {
  assert.deepEqual(build({ adapters: { net0: { bridge: 'vmbr1', vlan: null, connected: false } } }), {
    net0: 'virtio=02:00:00:00:01:01,bridge=vmbr1,firewall=1,link_down=1',
  });
  assert.deepEqual(build({ adapters: { net1: { connected: true, vlan: 20 } } }), {
    net1: 'e1000=02:00:00:00:01:02,bridge=vmbr1,tag=20',
  });
  assert.deepEqual(build({ guestAgent: false }), { agent: '0,fstrim_cloned_disks=1' });
  assert.deepEqual(build({ guestAgent: true }, { digest: 'x' }), { agent: '1' });
  assert.deepEqual(build({ guestAgent: true }, { digest: 'x', agent: '0,type=isa' }), { agent: '1,type=isa' });
  assert.deepEqual(build({ guestAgent: true }, { digest: 'x', agent: 'type=isa' }), { agent: '1,type=isa' });
});

test('puts in and takes out a disc', () => {
  assert.deepEqual(build({ drives: { ide2: 'none' } }), { ide2: 'none,media=cdrom' });
  assert.deepEqual(build({ drives: { ide2: 'nas:iso/b (1).iso' } }), { ide2: 'nas:iso/b (1).iso,media=cdrom' });
});

test('refuses anything the window should not send', () => {
  const refused: [SettingsChange, RegExp][] = [
    [{ memory: NaN }, /Memory must be a whole number/],
    [{ memory: 1024.5 }, /whole number/],
    [{ memory: '4096,x=1' as unknown as number }, /whole number/],
    [{ memory: 1024 }, /least memory \(2048 MiB\) can't be more/],
    [{ cores: 0 }, /Cores must be/],
    [{ name: 'has space' }, /letters, numbers/],
    [{ name: '' }, /letters, numbers/],
    [{ system: 'constructor' }, /operating system/],
    // A disk and a cloud-init drive are not CD/DVD drives.
    [{ drives: { scsi0: 'none' } }, /no longer there/],
    [{ drives: { ide0: 'none' } }, /no longer there/],
    [{ drives: { ide2: 'local:iso/a.iso,size=1' } }, /not an ISO/],
    [{ drives: { ide2: '/etc/passwd' } }, /not an ISO/],
    [{ drives: { ide2: 'local-lvm:vm-102-disk-0' } }, /not an ISO/],
    [{ drives: { ide2: 'cdrom' } }, /not an ISO/],
    [{ adapters: { net5: { connected: true } } }, /no longer there/],
    [{ adapters: { net0: { bridge: 'vmbr0,firewall=0' } } }, /bridge/],
    [{ adapters: { net0: { vlan: 5000 } } }, /VLAN/],
    [{ notes: 'x'.repeat(8193) }, /too long/],
    // Only containers have these.
    [{ swap: 512 }, /no such setting/],
    [{ dnsServers: '' }, /no such setting/],
    [{ cores: null }, /Cores must be/],
    [{ adapters: { net0: { addresses: { ipv4: 'dhcp' } } } }, /no such setting/],
  ];
  for (const [change, reason] of refused) assert.throws(() => build(change), reason, JSON.stringify(change).slice(0, 80));
  assert.throws(() => build({ cores: 1 }, { ...CONFIG, vcpus: 2 }), /set to use 2 processors/);
  // Fine to change something else when what is already there would not pass.
  assert.deepEqual(build({ memory: 8192 }, { ...CONFIG, name: '' }), { memory: '8192' });
});

const CONTAINER: ConfigReply = {
  digest: 'c1',
  memory: 512,
  hostname: 'dns-01',
  ostype: 'debian',
  nameserver: '192.0.2.53',
  rootfs: 'local-lvm:vm-201-disk-0,size=8G',
  net0: 'name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:02:01,ip=192.0.2.20/24,gw=192.0.2.1,type=veth',
  net1: 'name=eth1,bridge=vmbr1,hwaddr=02:00:00:00:02:02,ip=dhcp,ip6=auto,type=veth',
  lxc: [['lxc.environment', 'TOKEN=secret']],
};
const buildContainer = (change: SettingsChange, config = CONTAINER) => buildChange('lxc', config, change);
const net0 = (rest: string) => `name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:02:01,${rest}`;

test('reads a container, and nothing it should not', () => {
  const settings = readEditable('lxc', CONTAINER);
  assert.deepEqual(
    [settings.name, settings.memory, settings.swap, settings.cores, settings.sockets, settings.system, settings.guestAgent, settings.dnsServers],
    ['dns-01', 512, 512, null, null, null, null, '192.0.2.53'],
  );
  assert.deepEqual(settings.adapters.map((item) => item.addresses), [
    { ipv4: '192.0.2.20/24', gateway4: '192.0.2.1', ipv6: '', gateway6: '' },
    { ipv4: 'dhcp', gateway4: '', ipv6: 'auto', gateway6: '' },
  ]);
  assert.doesNotMatch(JSON.stringify(settings), /secret/);
});

test('changes a container, and removes what is emptied', () => {
  assert.deepEqual(buildContainer({}), {});
  assert.deepEqual(buildContainer({ memory: 1024, swap: 0, cores: 2, name: 'dns-02' }), { memory: '1024', swap: '0', cores: '2', hostname: 'dns-02' });
  assert.deepEqual(buildContainer({ cores: null, dnsServers: '', notes: '' }, { ...CONTAINER, cores: 4, description: 'x' }), { delete: 'cores,nameserver,description' });
  // There was no search domain to remove.
  assert.deepEqual(buildContainer({ searchDomains: ' ' }), {});
  assert.deepEqual(buildContainer({ dnsServers: '192.0.2.1, 2001:db8::1', searchDomains: 'a.example;b.example' }), {
    nameserver: '192.0.2.1 2001:db8::1',
    searchdomain: 'a.example b.example',
  });
});

test("changes a container's addresses, and drops a gateway that no longer applies", () => {
  const addresses = (change: Partial<Addresses>) => buildContainer({ adapters: { net0: { addresses: change } } });
  assert.deepEqual(addresses({ ipv4: 'dhcp' }), { net0: net0('ip=dhcp,type=veth') });
  assert.deepEqual(addresses({ ipv4: '' }), { net0: net0('type=veth') });
  assert.deepEqual(addresses({ gateway4: '' }), { net0: net0('ip=192.0.2.20/24,type=veth') });
  assert.deepEqual(addresses({ ipv4: '198.51.100.5/25', gateway4: '198.51.100.1' }), { net0: net0('ip=198.51.100.5/25,gw=198.51.100.1,type=veth') });
  assert.deepEqual(addresses({ ipv6: '2001:db8::5/64', gateway6: 'fe80::1' }), {
    net0: net0('ip=192.0.2.20/24,gw=192.0.2.1,type=veth,ip6=2001:db8::5/64,gw6=fe80::1'),
  });
  assert.deepEqual(addresses({ ipv4: '192.0.2.20/24' }), {});
  for (const wrong of [NO_ADDRESS_YET, '192.0.2.5', '192.0.2.5/33', '192.0.2.5/4', '192.0.2.5/24/1', '192.0.2.5/24,firewall=0', '2001:db8::5/64', 'auto']) {
    assert.throws(() => addresses({ ipv4: wrong }), /Enter an IPv4 address/, wrong);
  }
  assert.throws(() => addresses({ ipv6: 'fe80::1%eth0/64' }), /Enter an IPv6 address/);
  assert.throws(() => addresses({ gateway4: '192.0.2.1,tag=5' }), /gateway is not/);
});

test('refuses what a container should not be sent', () => {
  const refused: [SettingsChange, RegExp][] = [
    [{ swap: -1 }, /Swap must be/],
    [{ sockets: 2 }, /no such setting/],
    [{ leastMemory: 256 }, /no such setting/],
    [{ guestAgent: true }, /no such setting/],
    [{ system: 'l26' }, /no such setting/],
    [{ drives: { rootfs: 'none' } }, /no longer there/],
    [{ name: 'bad_name' }, /letters, numbers/],
    [{ dnsServers: 'dns.example' }, /IP addresses/],
    [{ searchDomains: 'bad domain!' }, /search domains/],
  ];
  for (const [change, reason] of refused) assert.throws(() => buildContainer(change), reason, JSON.stringify(change));
});

test('knows which disks can be enlarged, and their size', () => {
  const sizes = (type: 'qemu' | 'lxc', config: ConfigReply) =>
    readEditable(type, { digest: 'x', ...config }).disks.map(({ id, size }) => [id, Number(size.toFixed(3))]);
  assert.deepEqual(sizes('qemu', {
    virtio10: 'nas:104/vm-104-disk-1.qcow2,size=1T', virtio2: 'nas:104/vm-104-disk-2.qcow2,size=512M',
    // Not these: a whole disk of the host, small helper disks and one that is not in use.
    sata0: '/dev/disk/by-id/ata-disk,size=100G', efidisk0: 'nas:x,size=4M', tpmstate0: 'nas:y,size=4M', unused0: 'nas:z',
    ide2: 'local:iso/a.iso,media=cdrom,size=5G',
  }), [['virtio2', 0.5], ['virtio10', 1024]]);
  assert.deepEqual(sizes('lxc', {
    mp0: 'nas:201/vm-201-disk-1.raw,mp=/srv,size=8G', mp1: '/mnt/host,mp=/host', rootfs: 'local-lvm:vm-201-disk-0,size=2252M',
  }), [['rootfs', 2.199], ['mp0', 8]]);
});

test('enlarges disks, and never makes one smaller', () => {
  const resize = (disks: Record<string, number>) => buildResizes('qemu', CONFIG, { disks });
  assert.deepEqual(resize({ scsi0: 40 }), [{ disk: 'scsi0', size: '40G' }]);
  assert.deepEqual(resize({ scsi0: 32 }), []);
  assert.throws(() => resize({ scsi0: 31 }), /can't be made smaller. It has 32 GiB/);
  assert.throws(() => resize({ scsi0: 32.5 }), /whole number/);
  assert.throws(() => resize({ scsi0: 1e9 }), /whole number/);
  assert.throws(() => resize({ ide2: 900 }), /no longer there/);
  assert.throws(() => resize({ scsi5: 900 }), /no longer there/);
});

test('puts a new disk in the first free place, on the bus the VM uses', () => {
  const newDisk = { storage: 'local-lvm', size: 8 };
  assert.deepEqual(build({ newDisk }), { scsi1: 'local-lvm:8' });
  assert.deepEqual(build({ newDisk }, { ...CONFIG, scsihw: 'virtio-scsi-single' }), { scsi1: 'local-lvm:8,iothread=1' });
  // scsi1 is about to be removed, so it is still in use.
  assert.deepEqual(buildChange('qemu', CONFIG, { newDisk }, ['scsi0', 'scsi1']), { scsi2: 'local-lvm:8' });
  assert.deepEqual(build({ newDisk }, { digest: 'x' }), { scsi0: 'local-lvm:8' });
  assert.deepEqual(build({ newDisk }, { digest: 'x', virtio0: 'nas:a,size=8G' }), { virtio1: 'local-lvm:8' });
  const full = Object.fromEntries([0, 1, 2, 3, 4, 5].map((n) => [`sata${n}`, 'nas:a,size=8G']));
  assert.throws(() => build({ newDisk }, { digest: 'x', ...full }), /no room/);
  assert.throws(() => build({ newDisk: { storage: '', size: 8 } }), /Choose a storage/);
  assert.throws(() => build({ newDisk: { storage: 'nas:1,x', size: 8 } }), /Choose a storage/);
  assert.throws(() => build({ newDisk: { storage: 'nas', size: 0 } }), /whole number/);
});

const DISKS: ConfigReply = {
  digest: 'x',
  boot: 'order=scsi0;ide2;net0',
  scsihw: 'virtio-scsi-single',
  scsi0: 'local-lvm:vm-101-disk-0,size=32G',
  scsi1: 'local-lvm:vm-101-disk-1,size=8G',
  unused0: 'local-lvm:vm-101-disk-2',
  unused1: 'nas:101/vm-101-disk-3.qcow2',
  // Attached again already, but still in this list until a restart.
  unused2: 'local-lvm:vm-101-disk-1',
};

test('knows which disks a guest starts from, and which are unused', () => {
  const starts = (config: ConfigReply) =>
    readEditable('qemu', { ...DISKS, ...config }).disks.filter((disk) => disk.starts).map((disk) => disk.id);
  assert.deepEqual(starts({}), ['scsi0']);
  assert.deepEqual(starts({ boot: 'order=net0;scsi1' }), ['scsi1']);
  assert.deepEqual(starts({ boot: 'cdn', bootdisk: 'scsi1' }), ['scsi1']);
  assert.deepEqual(starts({ boot: undefined }), ['scsi0']);
  assert.deepEqual(readEditable('qemu', DISKS).unused.map(({ id, volume }) => [id, volume]), [
    ['unused0', 'local-lvm:vm-101-disk-2'],
    ['unused1', 'nas:101/vm-101-disk-3.qcow2'],
  ]);
});

test('reads the boot order in each of the ways it can be written', () => {
  const order = (config: ConfigReply) => readEditable('qemu', { ...CONFIG, ...config }).bootOrder;
  assert.deepEqual(order({ boot: 'order=net0;scsi0' }), ['net0', 'scsi0']);
  assert.deepEqual(order({}), ['scsi0', 'ide2', 'net0', 'net1']);
  assert.deepEqual(order({ boot: 'dc', bootdisk: 'scsi0' }), ['ide2', 'scsi0']);
  assert.deepEqual(order({ boot: 'legacy=n' }), ['net0', 'net1']);
  assert.deepEqual(order({ boot: 'order=' }), []);
  // One that is gone does not come back, and one that the window does not offer stays.
  assert.deepEqual(order({ boot: 'order=scsi7;usb0;scsi0', usb0: 'host=1234:5678' }), ['usb0', 'scsi0']);
  const { bootDevices } = readEditable('qemu', { ...CONFIG, usb0: 'host=1234:5678' });
  assert.deepEqual(bootDevices.map((device) => device.id), ['scsi0', 'ide2', 'net0', 'net1']);
  assert.equal(readEditable('lxc', { digest: 'x' }).bootOrder, null);
});

test('changes the boot order', () => {
  const config = { ...DISKS, ide2: 'none,media=cdrom', net0: 'virtio=02:00:00:00:01:01,bridge=vmbr0' };
  assert.deepEqual(build({ bootOrder: ['ide2', 'scsi0'] }, config), { boot: 'order=ide2;scsi0' });
  assert.deepEqual(build({ bootOrder: ['scsi0', 'ide2', 'net0'] }, config), {});
  assert.throws(() => build({ bootOrder: [] }, config), /at least one/);
  for (const bootOrder of [['scsi9'], ['memory'], ['scsi0;args'], ['scsi0', 'scsi0']]) {
    assert.throws(() => build({ bootOrder }, config), /no longer there/, bootOrder.join());
  }
  const detach = { scsi1: 'local-lvm:vm-101-disk-1' };
  assert.throws(() => build({ bootOrder: ['scsi0', 'scsi1'], detach }, config), /no longer there/);
  assert.throws(() => buildChange('lxc', { digest: 'x' }, { bootOrder: ['rootfs'] }), /no such setting/);
});

test('changes tags', () => {
  const config = { ...CONFIG, tags: 'lab;web' };
  assert.equal(readEditable('qemu', config).tags, 'lab web');
  assert.deepEqual(build({ tags: ' web, New_1.0  lab+x' }, config), { tags: 'web;New_1.0;lab+x' });
  assert.deepEqual(build({ tags: 'lab web ' }, config), {});
  assert.deepEqual(build({ tags: ' ' }, config), { delete: 'tags' });
  assert.deepEqual(build({ tags: '' }), {});
  assert.deepEqual(buildChange('lxc', { digest: 'x' }, { tags: 'dns' }), { tags: 'dns' });
  for (const tags of ['-x', 'a/b', 'caf\u00e9', 'a=b']) assert.throws(() => build({ tags }, config), /A tag can have/, tags);
});

test('detaches, attaches and deletes only the disk that was meant', () => {
  const of = (change: SettingsChange, config = DISKS) => buildChange('qemu', config, change);
  const [second, spare] = ['local-lvm:vm-101-disk-1', 'local-lvm:vm-101-disk-2'];
  assert.deepEqual(of({ detach: { scsi1: second } }), { delete: 'scsi1' });
  assert.deepEqual(of({ destroy: { unused0: spare } }), { delete: 'unused0' });
  assert.deepEqual(of({ attach: { unused0: { volume: spare } } }), { scsi2: `${spare},iothread=1` });
  assert.deepEqual(
    of({ newDisk: { storage: 'nas', size: 1 }, attach: { unused0: { volume: spare } }, detach: { scsi1: second }, destroy: { unused1: 'nas:101/vm-101-disk-3.qcow2' } }),
    { scsi2: 'nas:1,iothread=1', scsi3: `${spare},iothread=1`, delete: 'scsi1,unused1' },
  );
  // A size for a disk that goes is not sent.
  assert.deepEqual(buildResizes('qemu', DISKS, { disks: { scsi1: 20 }, detach: { scsi1: second } }), []);

  const refused: [SettingsChange, RegExp][] = [
    // The number now belongs to another disk.
    [{ destroy: { unused0: 'local-lvm:vm-101-disk-9' } }, /no longer there/],
    [{ detach: { scsi1: spare } }, /no longer there/],
    [{ attach: { unused0: { volume: second } } }, /no longer there/],
    // Only unused disks can be deleted.
    [{ destroy: { scsi1: second } }, /no longer there/],
    [{ destroy: { unused2: second } }, /no longer there/],
    [{ destroy: { memory: '' } }, /no longer there/],
    [{ detach: { net0: '' } }, /no longer there/],
    [{ detach: { scsi0: 'local-lvm:vm-101-disk-0' } }, /starts from/],
    [{ attach: { unused0: { volume: spare } }, destroy: { unused0: spare } }, /at once/],
  ];
  for (const [change, reason] of refused) assert.throws(() => of(change), reason, JSON.stringify(change));
  assert.throws(
    () => buildContainer({ detach: { rootfs: 'local-lvm:vm-201-disk-0' } }),
    /starts from/,
  );
});

test('attaches a disk to a container at a folder', () => {
  const config = { ...CONTAINER, unused0: 'nas:201/vm-201-disk-1.raw' };
  const attach = (path: string) =>
    buildContainer({ attach: { unused0: { volume: 'nas:201/vm-201-disk-1.raw', path, backup: true } } }, config);
  assert.deepEqual(attach('/data'), { mp0: 'nas:201/vm-201-disk-1.raw,mp=/data,backup=1' });
  assert.throws(() => attach(''), /Enter the folder/);
  // Two disks cannot share one folder.
  assert.throws(
    () => buildContainer({ newDisk: { storage: 'nas', size: 1, path: '/data' }, attach: { unused0: { volume: 'nas:201/vm-201-disk-1.raw', path: '/data' } } }, config),
    /already appears/,
  );
});

test('adds a disk to a container at a folder, with backups on', () => {
  const add = (path: string, backup?: boolean) =>
    buildContainer({ newDisk: { storage: 'nas', size: 4, path, backup } }, { ...CONTAINER, mp0: 'nas:x,mp=/srv/data,size=8G' });
  assert.deepEqual(add('/data/', true), { mp1: 'nas:4,mp=/data,backup=1' });
  assert.deepEqual(add('/var/lib/my.app', false), { mp1: 'nas:4,mp=/var/lib/my.app' });
  assert.throws(() => add('/srv/data'), /already appears/);
  for (const wrong of ['', '/', 'data', '/a/../etc', '/a,ro=1', '/a b', '/a//b']) {
    assert.throws(() => add(wrong), /Enter the folder/, wrong);
  }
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

test('saves to the right guest, once, with the digest it read', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  assert.deepEqual(guest.canEdit, ['memory', 'processor', 'disk', 'cd', 'network', 'display', 'options']);
  const { digest } = await client.editable(guest);
  mock.seen.length = 0;
  assert.deepEqual(await client.change(guest, digest, { memory: 2048, protection: true }), ['Memory']);
  const saves = mock.seen.filter((item) => item.method !== 'GET');
  assert.deepEqual(saves.map(({ method, url, body }) => [method, url, body]), [
    ['PUT', '/api2/json/nodes/n1/qemu/101/config', 'memory=2048&protection=1&digest=abc'],
  ]);
  // The same digest is now out of date.
  mock.seen.length = 0;
  await assert.rejects(client.change(guest, digest, { memory: 1024 }), /Someone else changed/);
  assert.equal(mock.seen.some((item) => item.method !== 'GET'), false);
});

test('explains a refusal, and lists only what the account may change', async () => {
  const guests = await client.guests();
  assert.deepEqual(guests.find((item) => item.vmid === 102)!.canEdit, []);
  const guest = guests.find((item) => item.vmid === 101)!;
  mock.failNextSave = 'hotplug problem';
  const { digest } = await client.editable(guest);
  await assert.rejects(client.change(guest, digest, { memory: 1024 }), /Parameter verification failed\. memory: hotplug problem$/);
  delete mock.permissions['/vms/101']!['VM.Config.Memory'];
  await assert.rejects(client.change(guest, digest, { memory: 1024 }), /do not have permission.*VM\.Config\.Memory/);
});

test('saves a container, and says what waits', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 201)!;
  assert.deepEqual(guest.canEdit, ['processor', 'disk', 'network', 'options']);
  const { digest } = await client.editable(guest);
  mock.seen.length = 0;
  assert.deepEqual(await client.change(guest, digest, { cores: 2, dnsServers: '192.0.2.1' }), ['DNS servers']);
  assert.deepEqual(mock.seen.filter((item) => item.method !== 'GET').map(({ url, body }) => [url, body]), [
    ['/api2/json/nodes/n1/lxc/201/config', `cores=2&nameserver=192.0.2.1&digest=${digest}`],
  ]);
  await assert.rejects(client.change(guest, digest, { cores: 1 }), /Someone else changed/);

  // Taking back what only waits for a restart. Deleting it would leave it waiting.
  mock.seen.length = 0;
  const now = await client.editable(guest);
  assert.equal(now.dnsServers, '192.0.2.1');
  assert.deepEqual(await client.change(guest, now.digest, { cores: null, dnsServers: '' }), []);
  assert.match(mock.seen.find((item) => item.method === 'PUT')!.body, /^delete=cores&revert=nameserver&digest=/);
  assert.equal((await client.editable(guest)).dnsServers, '');
  assert.equal(mock.settings.get(201)!.some((item) => item.key === 'nameserver'), false);
});

test('offers bridges and ISO images, and copes with a storage that fails', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  mock.images.local!.push('local:iso/with,comma.iso');
  assert.deepEqual(await client.editChoices(guest), {
    // The account may look at "nas", but not put disks there.
    storages: [{ id: 'local-lvm', free: 200 * 1024 ** 3 }],
    bridges: ['vmbr0', 'vmbr1'],
    images: ['local:iso/debian-13.2.0-amd64-netinst.iso', 'local:iso/virtio-win.iso', 'nas:iso/ubuntu-24.04.3-live-server-amd64.iso'],
  });
  mock.offline.add('n1');
  assert.deepEqual(await client.editChoices(guest), { storages: [], bridges: [], images: [] });
  mock.offline.clear();
});

test('enlarges first and adds last, each with the newest digest', async () => {
  const guest = (await client.guests()).find((item) => item.vmid === 101)!;
  const { digest } = await client.editable(guest);
  mock.seen.length = 0;
  await client.change(guest, digest, { disks: { scsi0: 40 }, cores: 3, newDisk: { storage: 'local-lvm', size: 8 } });
  assert.deepEqual(mock.seen.filter((item) => item.method !== 'GET').map(({ method, url, body }) => [method, url.split('/').at(-1), body]), [
    ['PUT', 'resize', new URLSearchParams({ disk: 'scsi0', size: '40G', digest }).toString()],
    ['POST', 'config', new URLSearchParams({ cores: '3', scsi1: 'local-lvm:8', digest: `${digest}+` }).toString()],
  ]);
  const after = await client.editable(guest);
  assert.deepEqual(after.disks.map(({ id, size }) => [id, size]), [['scsi0', 40], ['scsi1', 8]]);

  // A wrong value stops everything, before the first request.
  mock.seen.length = 0;
  await assert.rejects(client.change(guest, after.digest, { disks: { scsi0: 50 }, cores: 0 }), /Cores must be/);
  assert.equal(mock.seen.some((item) => item.method !== 'GET'), false);
});

test('sets clipboard sharing, and keeps the rest of the display', () => {
  const vga = (value?: string) => ({ digest: 'd', ...(value !== undefined && { vga: value }) });
  const cases: [string | undefined, boolean, Record<string, string>][] = [
    [undefined, true, { vga: 'clipboard=vnc' }],
    ['clipboard=vnc', false, { delete: 'vga' }],
    ['virtio,memory=32', true, { vga: 'virtio,memory=32,clipboard=vnc' }],
    ['virtio,clipboard=vnc,memory=32', false, { vga: 'virtio,memory=32' }],
    ['type=qxl', true, { vga: 'type=qxl,clipboard=vnc' }],
    ['std,clipboard=vnc', true, {}],
    [undefined, false, {}],
  ];
  for (const [before, on, expected] of cases) {
    assert.deepEqual(buildChange('qemu', vga(before), { clipboard: on }), expected, `${before} to ${on}`);
  }
  for (const value of ['serial0', 'none', 'type=serial1']) {
    assert.equal(readEditable('qemu', vga(value)).clipboard, null, value);
    assert.throws(() => buildChange('qemu', vga(value), { clipboard: true }), /no such setting/, value);
  }
  assert.throws(() => buildChange('lxc', vga(), { clipboard: true }), /no such setting/);
});
