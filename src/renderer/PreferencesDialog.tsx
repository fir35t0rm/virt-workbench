import { useEffect, useRef, useState } from 'react';
import { IDLE_CHOICES, THEMES, type Preferences, type Theme } from '../shared/preferences.ts';

const THEME_LABELS: Record<Theme, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'Same as system',
};

function describe(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
}

export function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<Preferences | null>(null);

  useEffect(() => {
    void window.api.preferences().then(setChosen);
  }, []);
  const ready = chosen !== null;
  useEffect(() => {
    if (ready) dialog.current?.showModal();
  }, [ready]);

  if (!chosen) return null;
  return (
    <dialog
      ref={dialog}
      className="card"
      aria-labelledby="preferences-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="preferences-title">Preferences</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void window.api.setPreferences(chosen).then(onClose);
        }}
      >
        <label>
          Appearance
          <select
            name="theme"
            value={chosen.theme}
            onChange={(event) => setChosen({ ...chosen, theme: event.target.value as Theme })}
          >
            {THEMES.map((theme) => (
              <option key={theme} value={theme}>
                {THEME_LABELS[theme]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sign out after this long without keyboard or mouse input
          <select
            name="idle"
            value={chosen.idleMinutes}
            onChange={(event) => setChosen({ ...chosen, idleMinutes: Number(event.target.value) })}
          >
            {IDLE_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {describe(minutes)}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">
          Only input in this app counts. Guests keep running when you are signed out.
        </p>
        <label className="check">
          <input
            type="checkbox"
            name="vmCopyKeys"
            checked={chosen.vmCopyKeys}
            onChange={(event) => setChosen({ ...chosen, vmCopyKeys: event.target.checked })}
          />
          Copy and paste in VMs with Ctrl+Shift+C and Ctrl+Shift+V
        </label>
        <p className="muted">Turn this off if programs in your VMs need those keys.</p>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
