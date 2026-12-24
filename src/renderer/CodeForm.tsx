import { useState } from 'react';
import type { CodeKind, SecondFactors } from '../shared/types.ts';

interface Props {
  factors: SecondFactors;
  user: string;
  busy: boolean;
  onSubmit: (kind: CodeKind, code: string) => void;
  onBack: () => void;
}

/** The second step of signing in, shown only when the host asks for it. */
export function CodeForm({ factors, user, busy, onSubmit, onBack }: Props) {
  const [kind, setKind] = useState<CodeKind>(factors.totp ? 'totp' : 'recovery');
  const [code, setCode] = useState('');
  const totp = kind === 'totp';

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(kind, code);
        // A one-time code is no use twice, so never leave it in the box.
        setCode('');
      }}
    >
      <p className="muted">{user}</p>
      <label>
        {totp ? 'Code from your authenticator app' : 'Recovery key'}
        <input
          key={kind}
          name="code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode={totp ? 'numeric' : 'text'}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
        />
      </label>
      {!totp && <p className="muted">Each recovery key works only once.</p>}
      {factors.totp && factors.recovery && (
        <p>
          <button
            type="button"
            className="link"
            onClick={() => {
              setKind(totp ? 'recovery' : 'totp');
              setCode('');
            }}
          >
            {totp ? 'Use a recovery key instead' : 'Use a code instead'}
          </button>
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={onBack} disabled={busy}>
          Back
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Checking…' : 'Verify'}
        </button>
      </div>
    </form>
  );
}
