import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseServers, pickServer, readServers } from './live/servers.ts';

const entry = (password: string) =>
  `servers:\n  lab:\n    host: h\n    realm: pve\n    username: u\n    password: ${password}\n    vmid: 101\n`;

test('the example file is valid and shows more than one server', () => {
  const servers = readServers('tests/live/test-servers.example.yaml');
  assert.deepEqual(servers.map((server) => server.name), ['lab', 'second-site']);
  assert.deepEqual(servers.map((server) => server.vmids), [[101], [205, 206]]);
  assert.equal(pickServer(servers, 'second-site').realm, 'ad-realm');
  assert.throws(() => pickServer(servers, undefined), /lab, second-site/);
  assert.throws(() => pickServer(servers, 'other'), /no server called "other"/);
});

test('reads passwords with symbols as they are', () => {
  assert.equal(parseServers(entry(`'a*b: #c''d'`))[0]?.password, `a*b: #c'd`);
});

test('explains mistakes without repeating the password', () => {
  const hides = (text: string, secret: string, message: RegExp) =>
    assert.throws(
      () => parseServers(text),
      (error: Error) => message.test(error.message) && !error.message.includes(secret),
    );
  hides(entry('12345678'), '12345678', /quotes around the password/);
  hides(entry(`'s3cret`), 's3cret', /not valid YAML/);
  hides(entry('*s3cret'), 's3cret', /not valid YAML/);
  // YAML reads these as a tag, a label and a comment, so the value looks empty.
  for (const start of ['!', '&', '#']) hides(entry(`${start}s3cret`), 's3cret', /needs a password/);
  assert.deepEqual(parseServers(entry(`'x'`))[0]?.hosts, ['h']);
  assert.deepEqual(parseServers(entry(`'x'`).replace('host: h', 'host: [h, 192.0.2.1]'))[0]?.hosts, ['h', '192.0.2.1']);
  assert.throws(() => parseServers(entry(`'x'`).replace('host: h', 'host: [h, 5]')), /needs a host/);
  for (const vmid of ['', '[]', '[101, web]', '1.5']) {
    assert.throws(() => parseServers(entry(`'x'`).replace('101', vmid)), /needs a vmid/, vmid);
  }
  assert.throws(() => parseServers(''), /lists no servers/);
  assert.throws(() => readServers('no-such-file.yaml'), /Copy tests\/live\/test-servers\.example\.yaml/);
});
