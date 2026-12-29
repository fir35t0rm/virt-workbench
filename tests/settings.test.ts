/** Turning a guest's configuration into words. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeSettings, type PendingItem } from '../src/main/guestSettings.ts';
import type { Guest, Setting } from '../src/shared/types.ts';

function read(type: Guest['type'], config: Record<string, string | number>, extra: PendingItem[] = []) {
  const items = Object.entries(config).map(([key, value]) => ({ key, value }));
  return describeSettings(type, [...items, ...extra]);
}
const words = (settings: Setting[]) => settings.map(({ label, value }) => `${label}: ${value}`);

test('describes a virtual machine, in a fixed order', () => {
  const { devices, options, created } = read('qemu', {
    net1: 'e1000=02:00:00:00:00:02,bridge=vmbr1,link_down=1',
    net0: 'virtio=02:00:00:00:00:01,bridge=vmbr0,tag=10',
    ide2: 'none,media=cdrom',
    sata0: 'local:iso/windows.iso,media=cdrom,size=5G',
    scsi10: 'nas:104/vm-104-disk-2.qcow2,size=1T',
    scsi2: 'local-lvm:vm-104-disk-1,size=512M',
    virtio0: '/dev/disk/by-id/ata-disk,size=100G',
    ide0: 'local-lvm:vm-104-cloudinit,media=cdrom,size=4M',
    efidisk0: 'local-lvm:vm-104-disk-0,efitype=4m,size=528K',
    tpmstate0: 'local-lvm:vm-104-disk-3,size=4M,version=v2.0',
    unused0: 'local-lvm:vm-104-disk-9',
    memory: 6144,
    balloon: 2048,
    sockets: 2,
    cores: 4,
    vga: 'qxl,memory=32',
    usb0: 'host=1234:5678',
    hostpci0: '0000:01:00,pcie=1',
    serial0: 'socket',
    audio0: 'device=ich9-intel-hda,driver=spice',
    bios: 'ovmf',
    ostype: 'win11',
    agent: 1,
    onboot: 1,
    parent: 'before-update',
    meta: 'creation-qemu=9.2.0,ctime=1764550000',
  });
  assert.deepEqual(words(devices), [
    'Memory: 6 GiB, at least 2 GiB',
    'Processors: 8 (2 sockets)',
    'Hard disk (SCSI 2): 512 MiB on local-lvm',
    'Hard disk (SCSI 10): 1 TiB on nas',
    'Hard disk (VirtIO 0): 100 GiB, /dev/disk/by-id/ata-disk',
    'Cloud-init drive (IDE 0): 4 MiB on local-lvm',
    'CD/DVD (IDE 2): Empty',
    'CD/DVD (SATA 0): windows.iso',
    'Network adapter 0: vmbr0, VLAN 10',
    'Network adapter 1: vmbr1, disconnected',
    'Display: SPICE',
    'USB device 0: 1234:5678',
    'PCI device 0: 0000:01:00',
    'Serial port 0: Socket',
    'Sound card: ich9-intel-hda',
    'EFI disk: 528 KiB on local-lvm',
    'TPM: Version 2.0, 4 MiB on local-lvm',
    'Unused disk 0: On local-lvm',
  ]);
  assert.deepEqual(words(options), [
    'Operating system: Windows 11, 2022 or 2025', 'Firmware: UEFI',
    'Boot order: Hard disk (SCSI 2), CD/DVD (IDE 2), CD/DVD (SATA 0), Network adapter 0, Network adapter 1', 'Guest agent: On',
    'Start at boot: Yes', 'Protection: Off', 'Snapshot: before-update',
  ]);
  assert.equal(created, 1_764_550_000_000);
});

test('describes a container', () => {
  const { devices, options, created } = read('lxc', {
    memory: 1536,
    swap: 0,
    rootfs: 'local-lvm:vm-201-disk-0,size=8G',
    mp0: 'nas:201/vm-201-disk-1.raw,mp=/srv/data,size=50G',
    net0: 'name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:02:01,ip=192.0.2.20/24,type=veth',
    ostype: 'debian',
    hostname: 'dns-01',
    unprivileged: 1,
  });
  assert.deepEqual(words(devices), [
    'Memory: 1.5 GiB', 'Swap: None', 'Processors: All of the host',
    'Root disk: 8 GiB on local-lvm', 'Mount point 0: 50 GiB on nas, /srv/data',
    'Network (eth0): vmbr0, 192.0.2.20/24',
  ]);
  assert.deepEqual(words(options), [
    'Operating system: Debian', 'Host name: dns-01', 'Unprivileged: Yes', 'Start at boot: No', 'Protection: Off',
  ]);
  assert.equal(created, null);
});

test('uses the defaults of the host for what is not set', () => {
  assert.deepEqual(words(read('qemu', {}).devices), ['Memory: 512 MiB', 'Processors: 1', 'Display: Standard VGA']);
});

test('shows changes that wait for a restart', () => {
  const { devices, options } = read('qemu', { cores: 2, scsi1: 'local-lvm:vm-1-disk-1,size=8G' }, [
    { key: 'memory', value: '2048', pending: '4096' },
    { key: 'net0', value: 'virtio=02:00:00:00:00:01,bridge=vmbr0', delete: 1 },
    { key: 'net1', pending: 'virtio=02:00:00:00:00:02,bridge=vmbr1' },
    { key: 'scsi0', value: 'local-lvm:vm-1-disk-0,size=8G', pending: 'local-lvm:vm-1-disk-0,cache=writeback,size=8G' },
    { key: 'onboot', value: 0, pending: 1 },
    { key: 'boot', value: 'order=scsi0', pending: 'order=net1;scsi0' },
  ]);
  const changes = (list: Setting[]) => list.filter((item) => item.pending).map((item) => [item.id, item.value, item.pending]);
  assert.deepEqual(changes(devices), [
    ['memory', '2 GiB', '4 GiB'],
    ['scsi0', '8 GiB on local-lvm', 'Other options change'],
    ['net0', 'vmbr0', 'Removed'],
    ['net1', 'Not there yet', 'vmbr1'],
  ]);
  assert.deepEqual(changes(options), [
    ['boot', 'Hard disk (SCSI 0)', 'Network adapter 1, Hard disk (SCSI 0)'],
    ['onboot', 'No', 'Yes'],
  ]);
});

test('passes on nothing that the screen does not show', () => {
  const settings = read('qemu', {
    cipassword: 'secret-1', sshkeys: 'secret-2', args: '-secret-3', smbios1: 'serial=secret-4', hookscript: 'secret-5',
  });
  assert.doesNotMatch(JSON.stringify(settings), /secret/);
});
