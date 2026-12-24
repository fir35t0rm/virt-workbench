/** Reads test-servers.yaml. Messages here must never repeat anything from the file but names. */
import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';

export interface TestServer {
  name: string;
  /** Addresses of the same server, in the order to try them. */
  hosts: string[];
  realm: string;
  username: string;
  password: string;
  vmids: number[];
  fingerprint?: string;
}

const FILE = 'test-servers.yaml';

/** Beside the project folder, so that real passwords and screenshots are never part of the repository. */
export const TESTING_FOLDER = path.resolve(import.meta.dirname, '../../../virt-workbench-testing');
export const SERVERS_FILE = path.join(TESTING_FOLDER, FILE);

export function readServers(file = SERVERS_FILE): TestServer[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new Error(`${file} was not found. Copy tests/live/test-servers.example.yaml there and fill it in.`);
  }
  return parseServers(text);
}

export function parseServers(text: string): TestServer[] {
  const document = parseDocument(text);
  const problem = document.errors[0];
  if (problem) {
    // The library's own message quotes the line, which could be the password.
    const line = problem.linePos?.[0].line;
    throw new Error(`${FILE} is not valid YAML${line ? `. Check line ${line}` : ''}.`);
  }
  let content: { servers?: unknown } | null;
  try {
    content = document.toJS();
  } catch {
    // An unquoted value that starts with * is read as a reference, and the error repeats it.
    throw new Error(`${FILE} is not valid YAML. Put single quotes around every password.`);
  }
  const servers = content?.servers;
  if (!isRecord(servers) || Object.keys(servers).length === 0) {
    throw new Error(`${FILE} lists no servers.`);
  }
  return Object.entries(servers).map(([name, entry]) => readServer(name, entry));
}

/** Picks a server by name. The name may be left out when there is only one. */
export function pickServer(servers: TestServer[], name: string | undefined): TestServer {
  const names = servers.map((server) => server.name).join(', ');
  if (!name) {
    if (servers.length === 1) return servers[0]!;
    throw new Error(`Say which server to use: ${names}.`);
  }
  const server = servers.find((item) => item.name === name);
  if (!server) throw new Error(`${FILE} has no server called "${name}". It has: ${names}.`);
  return server;
}

function readServer(name: string, entry: unknown): TestServer {
  if (!isRecord(entry)) throw new Error(`Server "${name}" has no settings.`);
  const text = (field: string): string => {
    const value = entry[field];
    if (typeof value === 'string' && value) return value;
    throw new Error(
      value === undefined || value === null || value === ''
        ? `Server "${name}" needs a ${field}, in single quotes.`
        : `Server "${name}": put single quotes around the ${field}.`,
    );
  };
  const hosts: unknown[] = Array.isArray(entry.host) ? entry.host : [text('host')];
  if (hosts.length === 0 || !hosts.every((host) => typeof host === 'string' && host)) {
    throw new Error(`Server "${name}" needs a host: one address, or a list of them.`);
  }
  const vmids: unknown[] = Array.isArray(entry.vmid) ? entry.vmid : [entry.vmid];
  if (vmids.length === 0 || !vmids.every((vmid) => Number.isInteger(vmid))) {
    throw new Error(`Server "${name}" needs a vmid: a whole number, or a list of them.`);
  }
  return {
    name,
    hosts: hosts as string[],
    realm: text('realm'),
    username: text('username'),
    password: text('password'),
    vmids: vmids as number[],
    ...(entry.fingerprint !== undefined && { fingerprint: text('fingerprint').toUpperCase() }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
