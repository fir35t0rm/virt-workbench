export interface HostTarget {
  host: string;
  port: number;
}

const DEFAULT_PORT = 8006;

/** Accepts "host", "host:port", "[ipv6]:port" or a pasted https:// address. */
export function parseHostAddress(input: string): HostTarget {
  const text = input.trim();
  if (!text) throw new Error('Enter the host address.');
  if (/^http:\/\//i.test(text)) throw new Error('The host must be reached over HTTPS.');

  let url: URL;
  try {
    url = new URL(/^https:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('That is not a valid host address.');
  }
  if (!url.hostname || url.username || url.password) {
    throw new Error('That is not a valid host address.');
  }

  // URL drops ":443" because it is the HTTPS default, so look for it in the text.
  const typed443 = /^(?:https:\/\/)?[^/?#]*:443(?:[/?#]|$)/i.test(text);
  const port = url.port ? Number(url.port) : typed443 ? 443 : DEFAULT_PORT;
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
}

export function formatAddress({ host, port }: HostTarget): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}
