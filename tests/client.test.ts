/** Runs the API client against the mock host. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { PveClient, PveError } from '../src/main/pveClient.ts';
import { probeCertificate } from '../src/main/tls.ts';
import { PASSWORD, startMockHost, type MockHost } from './mockHost.ts';

const WRONG_PIN = Array(32).fill('00').join(':');
let mock: MockHost;

before(async () => {
  mock = await startMockHost();
});

beforeEach(() => {
  mock.seen.length = 0;
});

after(() => mock.close());

async function signedIn(): Promise<PveClient> {
  const client = new PveClient(mock.target, mock.pin);
  await client.signIn('tester', 'pve', PASSWORD);
  return client;
}

async function statusOf(client: PveClient, vmid: number): Promise<string | undefined> {
  return (await client.guests()).find((guest) => guest.vmid === vmid)?.status;
}

test('reports a self-signed certificate as untrusted', async () => {
  const probe = await probeCertificate(mock.target);
  assert.equal(probe.trusted, false);
  assert.match(probe.certificate.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(probe.certificate.subject, 'mock.example.local');
});

test('sends nothing to a host whose certificate is not accepted', async () => {
  for (const badPin of [null, WRONG_PIN]) {
    await assert.rejects(new PveClient(mock.target, badPin).signIn('tester', 'pve', 'secret'));
  }
  assert.equal(mock.seen.length, 0);
});

test('the console websocket also refuses an unaccepted certificate', async () => {
  const socket = new PveClient(mock.target, WRONG_PIN).openWebSocket(
    `wss://127.0.0.1:${mock.target.port}/api2/json/x`,
  );
  const error = await new Promise<Error>((resolve, reject) => {
    socket.on('error', resolve);
    socket.on('open', () => reject(new Error('It connected.')));
  });
  assert.match(error.message, /certificate has changed/);
});

test('explains a host that cannot be found or refuses the connection', async () => {
  await assert.rejects(
    probeCertificate({ host: 'no-such-host.invalid', port: 8006 }),
    /"no-such-host\.invalid" could not be found/,
  );
  await assert.rejects(probeCertificate({ host: '127.0.0.1', port: 1 }), /refused the connection on port 1/);
});

test('reads realms and marks the default', async () => {
  const realms = await new PveClient(mock.target, mock.pin).realms();
  assert.deepEqual(realms.map((item) => [item.realm, item.isDefault]), [['pam', false], ['pve', true]]);
});

test('signs in with special characters in the password', async () => {
  const client = await signedIn();
  assert.equal(client.user, 'tester@pve');
  client.signOut();
});

const ticketCalls = () => mock.seen.filter((item) => item.url.endsWith('/access/ticket')).length;

test('asks for a code only when the host does, and tries each code once', async () => {
  const plain = new PveClient(mock.target, mock.pin);
  assert.equal(await plain.signIn('tester', 'pve', PASSWORD), null);
  plain.signOut();

  const client = new PveClient(mock.target, mock.pin);
  assert.deepEqual(await client.signIn('totponly', 'pve', PASSWORD), { totp: true, recovery: false });
  // The password alone must not give access.
  await assert.rejects(client.guests(), (error: PveError) => error.status === 401);

  const before = ticketCalls();
  await assert.rejects(client.submitCode('totp', '12 34'), /Enter the digits/);
  assert.equal(ticketCalls(), before);
  await assert.rejects(client.submitCode('totp', '000000'), /code was refused/);
  assert.equal(ticketCalls(), before + 1);
  await client.submitCode('totp', '123 456');
  assert.equal(client.user, 'totponly@pve');
  assert.equal((await client.guests()).length, 5);
  client.signOut();
  await assert.rejects(client.submitCode('totp', '123456'), /password first/);
});

test('accepts a recovery key, and explains a factor it cannot use', async () => {
  const client = new PveClient(mock.target, mock.pin);
  assert.deepEqual(await client.signIn('twofactor', 'pve', PASSWORD), { totp: true, recovery: true });
  await assert.rejects(client.submitCode('recovery', 'nope'), /recovery key was refused/);
  await client.submitCode('recovery', ' aaaa-bbbb-cccc-dddd ');
  assert.equal(client.user, 'twofactor@pve');
  client.signOut();
  await assert.rejects(client.signIn('keyonly', 'pve', PASSWORD), /security key/);
});

test('explains a refused sign-in', async () => {
  const client = new PveClient(mock.target, mock.pin);
  await assert.rejects(client.signIn('tester', 'pve', 'wrong'), /added or synced/);
  await assert.rejects(client.signIn('twofactor', 'pve', 'wrong'), /added or synced/);
  // Neither attempt may leave a usable session behind.
  await assert.rejects(client.guests(), (error: PveError) => error.status === 401);
});

test('lists guests in order, without templates, with the rights on each', async () => {
  const client = await signedIn();
  const guests = await client.guests();
  assert.deepEqual(guests.map((g) => g.vmid), [101, 102, 103, 104, 201]);
  assert.deepEqual(guests.slice(0, 2).map((g) => [g.canConsole, g.canPower]), [[true, true], [false, false]]);
  assert.deepEqual(guests[0]?.tags, [
    { name: 'a', colour: '#82aeae', text: '#000000' },
    { name: 'b', colour: '#003366', text: '#ffffff' },
  ]);
  await client.guests();
  assert.equal(mock.seen.filter((item) => item.url.endsWith('/cluster/options')).length, 1, 'colours are not read every time');
  client.signOut();
});

test('opens a console websocket and passes data both ways', async () => {
  const client = await signedIn();
  const grant = await client.requestVnc({ node: 'n1', vmid: 101 });
  assert.equal(grant.password, 'PVEVNC:abc+/=');
  const socket = client.openWebSocket(grant.url);
  const received: string[] = [];
  await new Promise<void>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('message', (data) => {
      assert.ok(data instanceof ArrayBuffer);
      received.push(Buffer.from(data).toString());
      if (received.length === 1) socket.send(new TextEncoder().encode('hello'));
      else resolve();
    });
  });
  assert.deepEqual(received, ['RFB 003.008\n', 'hello']);
  socket.terminate();
  client.signOut();
});

test('waits for a power task and shows the new status before the list catches up', async () => {
  const client = await signedIn();
  await client.power({ node: 'n1', type: 'qemu', vmid: 104 }, 'start');
  assert.equal(mock.guests.find((g) => g.vmid === 104)?.listed, 'stopped');
  assert.equal(await statusOf(client, 104), 'running');

  await client.power({ node: 'n1', type: 'lxc', vmid: 201 }, 'stop');
  assert.equal(await statusOf(client, 201), 'stopped');
  const actions = mock.seen.filter((item) => item.method === 'POST').map((item) => item.url);
  assert.deepEqual(actions.slice(1), [
    '/api2/json/nodes/n1/qemu/104/status/start',
    '/api2/json/nodes/n1/lxc/201/status/stop',
  ]);
  client.signOut();
});

test('a reboot is not finished until the guest is running again', async () => {
  const client = await signedIn();
  await client.power({ node: 'n1', type: 'qemu', vmid: 101 }, 'reboot');
  assert.equal(mock.guests.find((g) => g.vmid === 101)?.status, 'running');
  assert.equal(await statusOf(client, 101), 'running');
  client.signOut();
});

test('does not send Start to a guest that is already running', async () => {
  const client = await signedIn();
  await client.power({ node: 'n1', type: 'qemu', vmid: 101 }, 'start');
  assert.equal(mock.seen.some((item) => item.url.endsWith('/status/start')), false);
  client.signOut();
});

test('follows a guest that changes again just after an action', async () => {
  const client = await signedIn();
  const guest = mock.guests.find((g) => g.vmid === 104)!;
  await client.power({ node: 'n1', type: 'qemu', vmid: 104 }, 'stop');
  assert.equal(await statusOf(client, 104), 'stopped');
  guest.status = 'running';
  assert.equal(await statusOf(client, 104), 'running');
  client.signOut();
});

test('passes on the reason when a power task fails', async () => {
  const client = await signedIn();
  mock.failNextTask = 'VM quit/powerdown failed - got timeout';
  await assert.rejects(
    client.power({ node: 'n1', type: 'qemu', vmid: 101 }, 'shutdown'),
    /powerdown failed - got timeout/,
  );
  assert.equal(await statusOf(client, 101), 'running');
  client.signOut();
});

test('names the missing privilege on a 403 and keeps the session', async () => {
  const client = await signedIn();
  await assert.rejects(client.requestVnc({ node: 'n1', vmid: 102 }), /VM\.Console/);
  await assert.rejects(client.power({ node: 'n1', type: 'qemu', vmid: 102 }, 'start'), /VM\.PowerMgmt/);
  assert.equal((await client.guests()).length, 5);
  client.signOut();
});

test('ends the session once when the host stops accepting the ticket', async () => {
  const client = await signedIn();
  const reasons: string[] = [];
  client.onSessionEnded = (reason) => reasons.push(reason);
  await assert.rejects(client.requestVnc({ node: 'n1', vmid: 103 }));
  await assert.rejects(client.guests());
  assert.equal(reasons.length, 1);
});
