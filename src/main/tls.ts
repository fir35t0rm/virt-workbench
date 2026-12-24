import https from 'node:https';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import tls from 'node:tls';
import type { CertificateInfo } from '../shared/types.ts';
import type { HostTarget } from './address.ts';

const CONNECT_TIMEOUT_MS = 10_000;

export interface CertificateProbe {
  trusted: boolean;
  reason: string;
  certificate: CertificateInfo;
}

function connectOptions(target: HostTarget, rejectUnauthorized: boolean): tls.ConnectionOptions {
  return {
    host: target.host,
    port: target.port,
    // Server names cannot be IP addresses. The identity check then uses `host`.
    servername: net.isIP(target.host) ? '' : target.host,
    rejectUnauthorized,
    minVersion: 'TLSv1.2',
    ALPNProtocols: ['http/1.1'],
  };
}

function describeName(name: tls.PeerCertificate['subject'] | undefined): string {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value.join(', ') : value;
  return first(name?.CN) ?? first(name?.O) ?? 'unknown';
}

/** Puts the common network failures in plain words. Anything else is passed on as it is. */
function explainNetworkError(error: NodeJS.ErrnoException, { host, port }: HostTarget): Error {
  switch (error.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return new Error(`"${host}" could not be found. Check the name, your network and any VPN.`);
    case 'ECONNREFUSED':
      return new Error(`${host} refused the connection on port ${port}. Check the port number.`);
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return new Error(`${host} could not be reached. Check your network and any VPN.`);
    default:
      return error;
  }
}

function openSocket(
  target: HostTarget,
  rejectUnauthorized: boolean,
  done: (error: Error | null, socket?: tls.TLSSocket) => void,
): void {
  const socket = tls.connect(connectOptions(target, rejectUnauthorized));
  let settled = false;
  const finish = (error: Error | null) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    socket.off('error', finish);
    if (error) {
      // Keep a listener so a late socket error cannot crash the process.
      socket.on('error', () => {});
      socket.destroy();
      done(explainNetworkError(error, target));
    } else {
      done(null, socket);
    }
  };
  const timer = setTimeout(
    () => finish(new Error('The host did not answer in time.')),
    CONNECT_TIMEOUT_MS,
  );
  socket.on('error', finish);
  socket.once('secureConnect', () => finish(null));
}

/** Reads the host's certificate. Nothing is sent to the host besides the handshake. */
export function probeCertificate(target: HostTarget): Promise<CertificateProbe> {
  return new Promise((resolve, reject) => {
    openSocket(target, false, (error, socket) => {
      if (error || !socket) return reject(error ?? new Error('No connection.'));
      const peer = socket.getPeerCertificate();
      const trusted = socket.authorized;
      const problem = socket.authorizationError as Error | string | null | undefined;
      socket.on('error', () => {});
      socket.destroy();
      if (!peer.fingerprint256) return reject(new Error('The host sent no certificate.'));
      resolve({
        trusted,
        reason: trusted ? '' : problem instanceof Error ? problem.message : String(problem ?? ''),
        certificate: {
          fingerprint: peer.fingerprint256,
          subject: describeName(peer.subject),
          issuer: describeName(peer.issuer),
          validFrom: peer.valid_from,
          validTo: peer.valid_to,
        },
      });
    });
  });
}

/**
 * An HTTPS agent that hands over a socket only after the certificate is
 * accepted, so no request, password or ticket reaches an unverified host.
 *
 * With `pin` null, normal certificate checking applies. Otherwise the
 * certificate must match the fingerprint the user accepted.
 */
export class VerifiedAgent extends https.Agent {
  readonly #target: HostTarget;
  readonly #pin: string | null;

  constructor(target: HostTarget, pin: string | null) {
    super({ keepAlive: false });
    this.#target = target;
    this.#pin = pin;
  }

  override createConnection(
    _options: unknown,
    callback?: (error: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    const done = callback as (error: Error | null, stream?: Duplex) => void;
    openSocket(this.#target, this.#pin === null, (error, socket) => {
      if (error || !socket) return done(error ?? new Error('No connection.'));
      if (this.#pin !== null && socket.getPeerCertificate().fingerprint256 !== this.#pin) {
        socket.on('error', () => {});
        socket.destroy();
        return done(new Error('The host certificate has changed. Connect again to review it.'));
      }
      done(null, socket);
    });
    return undefined;
  }
}
