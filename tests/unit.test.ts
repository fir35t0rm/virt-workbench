import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { formatAddress, parseHostAddress } from '../src/main/address.ts';
import { IdleTimer } from '../src/main/idle.ts';
import { hasPrivilege } from '../src/main/permissions.ts';
import { portableDataFolder } from '../src/main/portable.ts';
import { Settings } from '../src/main/settings.ts';
import { colourTag, readTagColours } from '../src/main/tagColours.ts';
import { inputFrame, readLoginReply, resizeFrame } from '../src/main/terminal.ts';
import { sortGuests } from '../src/renderer/guestSort.ts';
import { keyFor, MOST_TYPED, typingProblem } from '../src/shared/typing.ts';

test('the README names the files that a build makes', () => {
  const { nsis, portable, appImage } = parse(fs.readFileSync('electron-builder.yml', 'utf8'));
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const readme = fs.readFileSync('README.md', 'utf8');
  const made = [[nsis, 'exe'], [portable, 'exe'], [appImage, 'AppImage']].map(([{ artifactName }, ext]) =>
    artifactName.replace('${version}', version).replace('${arch}', 'x64').replace('${ext}', ext),
  );
  assert.deepEqual(made, [
    `Virt-Workbench-Setup-${version}-Win-x64.exe`,
    `Virt-Workbench-Portable-${version}-Win-x64.exe`,
    `Virt-Workbench-${version}-Linux-x64.AppImage`,
  ]);
  const named = new Set(readme.match(/Virt-Workbench-[\w.-]+\.(exe|AppImage)/g));
  assert.deepEqual([...named].sort(), made.toSorted());
});

test('gives tags the colours of the Proxmox VE web page', () => {
  // Worked out with the web page's own code.
  const page = {
    a: '#82aeae', b: '#dcbeb8', web: '#d2bffa', lab: '#a1cc79', production: '#bfb1ef', 'office-floor-2': '#548598', Linux: '#79a258',
  };
  for (const [name, colour] of Object.entries(page)) assert.equal(colourTag(name, new Map()).colour, colour, name);

  const chosen = readTagColours('web:FF8800;lab:003366;db:112233:ffee00;bad:12;x:red;:112233');
  assert.deepEqual([...chosen.keys()], ['web', 'lab', 'db']);
  assert.deepEqual(colourTag('web', chosen), { name: 'web', colour: '#FF8800', text: '#000000' });
  assert.deepEqual(colourTag('lab', chosen), { name: 'lab', colour: '#003366', text: '#ffffff' });
  assert.deepEqual(colourTag('db', chosen), { name: 'db', colour: '#112233', text: '#ffee00' });
  assert.equal(readTagColours(undefined).size, 0);
});

test('sorts guests, and those that are alike by ID', () => {
  const guests = [
    { vmid: 9, name: 'web-10', status: 'stopped', type: 'qemu' as const },
    { vmid: 3, name: 'Web-2', status: 'running', type: 'lxc' as const },
    { vmid: 5, name: 'db', status: 'paused', type: 'qemu' as const },
    { vmid: 4, name: 'db', status: 'running', type: 'qemu' as const },
  ];
  const by = (sort: 'id' | 'name' | 'status' | 'type') => sortGuests(guests, sort).map((guest) => guest.vmid);
  assert.deepEqual([by('id'), by('name'), by('status'), by('type')], [[3, 4, 5, 9], [4, 5, 3, 9], [3, 4, 5, 9], [4, 5, 9, 3]]);
});

test('can type everything on a US keyboard, and says what it cannot', () => {
  for (let code = 0x20; code < 0x7f; code++) {
    const char = String.fromCharCode(code);
    assert.equal(keyFor(char)?.keysym, code, char);
  }
  assert.equal(typingProblem('x'.repeat(MOST_TYPED)), '');
  assert.match(typingProblem('x'.repeat(MOST_TYPED + 1)), /5,001 characters/);
  assert.match(typingProblem(''), /no text/);
  assert.match(typingProblem('say \u201chi\u201d'), /can't type: "\u201c" \(U\+201C\)/);
  assert.match(typingProblem('a\u00a0b'), /can't type: U\+00A0\.$/);
  assert.match(typingProblem('\x1b[A'), /can't type: U\+001B\.$/);
});

test('reads host addresses in the forms people paste', () => {
  const cases: [string, string, number][] = [
    ['pve.example.local', 'pve.example.local', 8006],
    [' pve.example.local:8443 ', 'pve.example.local', 8443],
    ['https://pve.example.local:8006/#v1:0', 'pve.example.local', 8006],
    ['192.0.2.10', '192.0.2.10', 8006],
    ['pve.example.local:443', 'pve.example.local', 443],
    ['https://pve.example.local', 'pve.example.local', 8006],
    ['[2001:db8::1]:8006', '2001:db8::1', 8006],
  ];
  for (const [input, host, port] of cases) {
    assert.deepEqual(parseHostAddress(input), { host, port }, input);
  }
  assert.equal(formatAddress({ host: '2001:db8::1', port: 8006 }), '[2001:db8::1]:8006');
});

test('rejects addresses that are empty, insecure or carry a sign-in', () => {
  for (const input of ['', '   ', 'http://pve.example.local', 'user:pw@pve.example.local', 'a b']) {
    assert.throws(() => parseHostAddress(input), Error, input);
  }
});

test('warns before signing out, and input starts the time again', () => {
  const minute = 60_000;
  let now = 0;
  const events: string[] = [];
  const idle = new IdleTimer({
    limitMs: () => 30 * minute,
    warn: (on) => events.push(on ? 'warn' : 'clear'),
    expire: () => events.push('expire'),
    now: () => now,
  });
  idle.start();
  now = 28 * minute;
  idle.check();
  assert.deepEqual(events, []);
  now = 29 * minute;
  idle.check();
  idle.activity();
  assert.deepEqual(events, ['warn', 'clear']);
  // 28 minutes after that input, so not yet.
  now = 57 * minute;
  idle.check();
  assert.equal(events.length, 2);

  // After hours asleep, the first input must not save the session.
  now = 600 * minute;
  idle.activity();
  assert.equal(events.at(-1), 'expire');
  idle.activity();
  assert.equal(events.filter((event) => event === 'expire').length, 1);
  idle.stop();
});

test('frames terminal text by its length in bytes, and reads the login reply', () => {
  assert.equal(inputFrame(new TextEncoder().encode('é\n')).toString(), '0:3:é\n');
  assert.equal(resizeFrame(120, 40).toString(), '1:120:40:');
  assert.equal(resizeFrame(Number.NaN, 99999).toString(), '1:1:1000:');
  const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
  assert.equal(new TextDecoder().decode(readLoginReply(bytes('OKhello'))!), 'hello');
  assert.equal(readLoginReply(bytes('OK'))?.byteLength, 0);
  assert.equal(readLoginReply(bytes('nope')), null);
});

test('the closest listed path decides a privilege', () => {
  const map = {
    '/': { 'VM.Audit': 1, 'VM.Console': 0 },
    '/vms/101': { 'VM.Audit': 1, 'VM.Console': 0 },
    '/vms/102': { 'VM.Audit': 1 },
  };
  assert.equal(hasPrivilege(map, '/vms/101', 'VM.Console'), true);
  assert.equal(hasPrivilege(map, '/vms/102', 'VM.Console'), false);
  assert.equal(hasPrivilege(map, '/vms/103', 'VM.Audit'), true);
  // Granted on "/" without propagation, so it does not reach a guest.
  assert.equal(hasPrivilege(map, '/vms/103', 'VM.Console'), false);
  assert.equal(hasPrivilege({}, '/vms/103', 'VM.Audit'), false);
});

test('keeps the theme between runs, and ignores a damaged one', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'client-settings-'));
  try {
    assert.equal(new Settings(folder).theme, 'system');
    new Settings(folder).theme = 'dark';
    assert.equal(new Settings(folder).theme, 'dark');
    fs.writeFileSync(path.join(folder, 'hosts.json'), JSON.stringify({ theme: 'purple', idleMinutes: 60 }));
    const damaged = new Settings(folder);
    assert.equal(damaged.theme, 'system');
    assert.equal(damaged.idleMinutes, 60);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('lists only servers with a remembered user, and forgets one completely', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'client-settings-'));
  const file = path.join(folder, 'hosts.json');
  try {
    const first = new Settings(folder);
    first.update('a:8006', { pin: 'AA' });
    first.update('a:8006', { realm: 'pve', username: 'ann' });
    first.update('b:8006', { realm: 'pam', username: undefined, pin: 'BB' });
    first.update('c:8006', { realm: 'lab.example', username: 'cy@corp' });
    const again = new Settings(folder);
    assert.deepEqual(again.savedServers, [
      { address: 'a:8006', user: 'ann@pve' },
      { address: 'c:8006', user: 'cy@corp@lab.example' },
    ]);
    again.forget('c:8006');
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /c:8006|cy@corp/);
    assert.deepEqual(new Settings(folder).knownHosts, ['a:8006', 'b:8006']);
    assert.equal(new Settings(folder).host('a:8006').pin, 'AA');
    // Signing in without the box ticked takes the server out of the list.
    again.update('a:8006', { realm: 'pve', username: undefined });
    assert.deepEqual(new Settings(folder).savedServers, []);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('the portable version keeps its data beside it, or says that it cannot', () => {
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-'));
  try {
    const data = path.join(place, 'Virt-Workbench-Portable-Data');
    assert.equal(portableDataFolder(place, 'Virt Workbench'), data);
    // Nothing is left from checking the folder, and what is in it stays.
    fs.writeFileSync(path.join(data, 'hosts.json'), '{}');
    assert.equal(portableDataFolder(place, 'Virt Workbench'), data);
    assert.deepEqual(fs.readdirSync(data), ['hosts.json']);

    fs.writeFileSync(path.join(place, 'Other-Portable-Data'), 'a file in the way');
    assert.equal(portableDataFolder(place, 'Other'), null);
  } finally {
    fs.rmSync(place, { recursive: true, force: true });
  }
});

test('remembers which VMs share the clipboard, until the server is removed', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-'));
  try {
    const settings = new Settings(folder);
    settings.update('a:8006', { pin: 'AA' });
    settings.setClipboard('a:8006', 101, 'one');
    settings.setClipboard('a:8006', 102, 'two');
    settings.setClipboard('a:8006', 102, null);
    const again = new Settings(folder);
    assert.equal(again.sharesClipboard('a:8006', 101, 'one'), true);
    assert.equal(again.sharesClipboard('a:8006', 101, 'another VM'), false);
    assert.equal(again.sharesClipboard('a:8006', 102, 'two'), false);
    assert.equal(again.sharesClipboard('b:8006', 101, 'one'), false);
    assert.equal(again.host('a:8006').pin, 'AA');
    again.forget('a:8006');
    assert.equal(new Settings(folder).sharesClipboard('a:8006', 101, 'one'), false);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
