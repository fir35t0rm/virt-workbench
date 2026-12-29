import { useEffect, useRef } from 'react';

const SHORTCUTS: [keys: string, action: string][] = [
  ['Ctrl+Shift+C', 'Copy the selected text from a container'],
  ['Ctrl+Shift+V', 'Paste into a container'],
  ['Ctrl+Alt+Ins', 'Send Ctrl+Alt+Del to a VM'],
  ['Ctrl+Alt+Enter', 'Enter or leave full screen'],
];

/** The things about consoles that people can't guess. The README has the rest. */
export function GuideDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      className="wide guide"
      aria-labelledby="guide-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="guide-title">Quick guide</h2>
      <h3>Keyboard shortcuts</h3>
      <table className="credits">
        <tbody>
          {SHORTCUTS.map(([keys, action]) => (
            <tr key={keys}>
              <th scope="row">
                <kbd>{keys}</kbd>
              </th>
              <td>{action}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Copy and paste in a container</h3>
      <p>
        Select text with the mouse, then press <kbd>Ctrl+Shift+C</kbd>. Paste with <kbd>Ctrl+Shift+V</kbd>. Both are in
        the Guest menu too. Without Shift, <kbd>Ctrl+C</kbd> stops the program that is running in the container.
      </p>
      <h3>Copy and paste in a VM</h3>
      <ul>
        <li>
          <strong>Guest &gt; Paste into VM</strong> types the text from your clipboard. It works with every VM that uses
          a US keyboard layout.
        </li>
        <li>
          <strong>Guest &gt; Share clipboard</strong> copies both ways, with the VM&apos;s own copy and paste keys. The
          VM needs a desktop and the SPICE agent. Set it up under Display in the VM&apos;s settings.
        </li>
      </ul>
      <div className="actions">
        <button type="button" className="primary" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
