import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CodeKind, HostCheck, Result, SecondFactors, SessionInfo } from '../shared/types.ts';
import { CodeForm } from './CodeForm.tsx';

interface Props {
  onSignedIn: (session: SessionInfo) => void;
  /** Set for a server used before, to go straight to the password. */
  previous?: SessionInfo;
  /** Fill in the last address used. Beside servers that are already open, it is a poor guess. */
  suggestLast: boolean;
  onCancel: () => void;
}

/** Opens over the workspace to add a server. */
export function ConnectDialog(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="card"
      aria-label="Connect to server"
      onCancel={(event) => {
        event.preventDefault();
        props.onCancel();
      }}
    >
      <ConnectForm {...props} />
    </dialog>
  );
}

function ConnectForm({ onSignedIn, previous, suggestLast, onCancel }: Props) {
  const [address, setAddress] = useState(previous?.address ?? '');
  const [known, setKnown] = useState<string[]>([]);
  const [check, setCheck] = useState<HostCheck | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [realm, setRealm] = useState('');
  const [remember, setRemember] = useState(false);
  /** Set while the host waits for a second factor. */
  const [factors, setFactors] = useState<SecondFactors | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void window.api.knownHosts().then((hosts) => {
      setKnown(hosts);
      if (suggestLast) setAddress((current) => current || (hosts[0] ?? ''));
    });
    if (previous) void runCheck(() => window.api.checkHost(previous.address));
    return () => void window.api.cancelConnect();
  }, []);

  async function runCheck(action: () => Promise<Result<HostCheck>>) {
    setBusy(true);
    setError('');
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setCheck(null);
      setError(result.error);
      return;
    }
    setCheck(result.value);
    if (result.value.status === 'ready') {
      const { realms, remembered } = result.value;
      // A user is "name@realm", and the name itself may contain an @.
      const split = previous?.user.lastIndexOf('@') ?? -1;
      const wanted = split < 0 ? remembered.realm : previous?.user.slice(split + 1);
      const last = realms.find((item) => item.realm === wanted);
      const preferred = last ?? realms.find((item) => item.isDefault) ?? realms[0];
      setRealm(preferred?.realm ?? '');
      setUsername(split < 0 ? (remembered.username ?? '') : previous!.user.slice(0, split));
      setRemember(remembered.username !== undefined);
    }
  }

  function submitHost(event: FormEvent) {
    event.preventDefault();
    void runCheck(() => window.api.checkHost(address));
  }

  async function submitSignIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const result = await window.api.signIn({
      username,
      realm,
      password,
      rememberUsername: remember,
    });
    setBusy(false);
    setPassword('');
    if (!result.ok) setError(result.error);
    else if (result.value.done) onSignedIn(result.value.session);
    else setFactors(result.value.factors);
  }

  async function submitCode(kind: CodeKind, code: string) {
    setBusy(true);
    setError('');
    const result = await window.api.submitCode(kind, code);
    setBusy(false);
    if (result.ok) onSignedIn(result.value);
    else setError(result.error);
  }

  const isRoot = username.trim() === 'root' && realm === 'pam';

  return (
    <>
      <h1>Connect to server</h1>
      {error && (
        <p className="message" role="alert">
          {error}
        </p>
      )}

      {!check && (
        <form onSubmit={submitHost}>
          <label>
            Host address
            <input
              name="host"
              list="known-hosts"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="pve.example.local:8006"
              autoFocus
              required
              spellCheck={false}
            />
          </label>
          <datalist id="known-hosts">
            {known.map((host) => (
              <option key={host} value={host} />
            ))}
          </datalist>
          <div className="actions">
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}

      {check && check.status !== 'ready' && (
        <CertificateReview
          check={check}
          busy={busy}
          onCancel={() => setCheck(null)}
          onAccept={() =>
            void runCheck(() => window.api.trustHost(check.certificate.fingerprint))
          }
        />
      )}

      {check?.status === 'ready' && factors && (
        <CodeForm
          factors={factors}
          user={`${username}@${realm} on ${check.address}`}
          busy={busy}
          onSubmit={(kind, code) => void submitCode(kind, code)}
          onBack={() => {
            setFactors(null);
            setError('');
          }}
        />
      )}

      {check?.status === 'ready' && !factors && (
        <form onSubmit={(event) => void submitSignIn(event)}>
          <p className="muted">{check.address}</p>
          <label>
            User name
            <input
              name="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoFocus={!username}
              required
              spellCheck={false}
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoFocus={Boolean(username)}
              required
            />
          </label>
          <label>
            Realm
            <select name="realm" value={realm} onChange={(event) => setRealm(event.target.value)}>
              {check.realms.map((item) => (
                <option key={item.realm} value={item.realm}>
                  {item.comment || item.realm}
                </option>
              ))}
            </select>
          </label>
          {/* Always in the page, so that screen readers announce the advice when it appears. */}
          <div role="status">
            {isRoot && (
              <p className="advice">
                <strong>root@pam has full control of this server.</strong> For everyday work, use an
                account with only the privileges you need: VM.Audit, VM.Console and VM.PowerMgmt, and
                the VM.Config ones if you change settings.
              </p>
            )}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember this server and my user name
          </label>
          <div className="actions">
            <button type="button" onClick={() => setCheck(null)} disabled={busy}>
              Back
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

interface ReviewProps {
  check: Exclude<HostCheck, { status: 'ready' }>;
  busy: boolean;
  onAccept: () => void;
  onCancel: () => void;
}

function CertificateReview({ check, busy, onAccept, onCancel }: ReviewProps) {
  const { certificate } = check;
  const changed = check.status === 'changed';
  return (
    <div>
      <h2>{changed ? 'The host certificate has changed' : 'Check the host certificate'}</h2>
      <p>
        {changed
          ? 'This is not the certificate you accepted before. It may have been renewed, or something may be intercepting the connection. Check with whoever runs the host before you continue.'
          : 'The app could not verify this certificate. Compare the fingerprint with the one shown on the host before you accept it.'}
      </p>
      <dl>
        <dt>Host</dt>
        <dd>{check.address}</dd>
        <dt>Issued to</dt>
        <dd>{certificate.subject}</dd>
        <dt>Issued by</dt>
        <dd>{certificate.issuer}</dd>
        <dt>Valid</dt>
        <dd>
          {certificate.validFrom} to {certificate.validTo}
        </dd>
        <dt>SHA-256 fingerprint</dt>
        <dd className="mono">{certificate.fingerprint}</dd>
        {check.status === 'changed' && (
          <>
            <dt>Accepted before</dt>
            <dd className="mono">{check.previousFingerprint}</dd>
          </>
        )}
        {check.status === 'untrusted' && check.reason && (
          <>
            <dt>Reason</dt>
            <dd>{check.reason}</dd>
          </>
        )}
      </dl>
      <div className="actions">
        <button type="button" onClick={onCancel} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className="primary" onClick={onAccept} disabled={busy}>
          {changed ? 'Accept the new certificate' : 'Accept and remember'}
        </button>
      </div>
    </div>
  );
}
