import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  EDIT_PRIVILEGES,
  NO_ADDRESS_YET,
  VM_SYSTEMS,
  type AdapterChange,
  type Addresses,
  type EditableAdapter,
  type EditableDisk,
  type EditableDrive,
  type EditableSettings,
  type EditChoices,
  type EditPart,
  type NewDisk,
  type SettingsChange,
  type StorageChoice,
} from '../shared/edit.ts';
import type { DeviceKind, Guest } from '../shared/types.ts';
import { DeviceIcon } from './GuestDetails.tsx';
import { serverName } from './guestActions.ts';

interface Props {
  guest: Guest;
  onClose: () => void;
  /** Given the names of saved settings that wait for a restart. */
  onSaved: (waiting: string[]) => void;
}

interface Section {
  id: string;
  part: EditPart;
  icon: DeviceKind;
  label: string;
  /** Shown beside the name in the list. */
  value: string;
  changed: boolean;
  fields: ReactNode;
}

const same = (a: unknown, b: unknown) => Object.is(a, b);
const inGib = (mib: number) =>
  mib >= 1024 ? `${Number((mib / 1024).toFixed(2))} GiB` : `${Number.isNaN(mib) ? 0 : mib} MiB`;

const inGibShort = (size: number) => `${Number.isNaN(size) ? 0 : Number(size.toFixed(2))} GiB`;

function imageName(image: string): string {
  if (image === 'none') return 'Empty';
  if (image === 'cdrom') return "The host's drive";
  return image.slice(image.lastIndexOf('/') + 1);
}

/** Changes a guest's settings. Nothing is sent until Save. */
export function SettingsDialog({ guest, onClose, onSaved }: Props) {
  const { server, vmid } = guest;
  const dialog = useRef<HTMLDialogElement>(null);
  const [base, setBase] = useState<EditableSettings | null>(null);
  const [choices, setChoices] = useState<EditChoices | null>(null);
  /**
   * Only what the user changed, so that reading the settings again shows new values for the rest.
   */
  const [change, setChange] = useState<SettingsChange>({});
  const [open, setOpen] = useState('memory');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const read = useCallback(async () => {
    const result = await window.api.editableSettings(server, vmid);
    if (result.ok) setBase(result.value);
    return result;
  }, [server, vmid]);

  useEffect(() => {
    dialog.current?.showModal();
    void read().then((result) => {
      if (!result.ok) setError(result.error);
    });
    void window.api.editChoices(server, vmid).then((result) => {
      setChoices(result.ok ? result.value : { storages: [], bridges: [], images: [] });
    });
  }, [read, server, vmid]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!base || busy) return;
    setBusy(true);
    setError('');
    const result = await window.api.changeSettings(server, vmid, base.digest, change);
    if (result.ok) return onSaved(result.value);
    // The host may have saved some of it, or someone else may have changed something.
    const fresh = await read();
    setBusy(false);
    const known = new Set(base.disks.map((disk) => disk.id));
    const added = fresh.ok && change.newDisk && fresh.value.disks.some((disk) => !known.has(disk.id));
    // Saving again must not add a second one.
    if (added) setChange(({ newDisk: _added, ...others }) => others);
    setError(added ? `${result.error} The new disk was added, but check it before you use it.` : result.error);
  }

  const sections = base ? listSections(guest, base, change, choices, setChange) : [];
  const section = sections.find((item) => item.id === open) ?? sections[0];
  const allowed = section && guest.canEdit.includes(section.part);
  const changed = sections.some((item) => item.changed);

  return (
    <dialog
      ref={dialog}
      className="card settings"
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="settings-title">
        Settings of {vmid} {guest.name}
      </h2>
      <p className="muted">Server: {serverName(server)}</p>
      {error && (
        <p className="message" role="alert">
          {error}
        </p>
      )}
      {!base && !error && <p className="muted">Loading settings…</p>}
      {/* The app checks the values itself, because a browser can't point at a part that isn't open. */}
      <form onSubmit={(event) => void save(event)} noValidate>
        {section && (
          <div className="sections">
            <nav aria-label="Parts of the settings">
              {sections.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-section={item.id}
                  aria-current={item.id === section.id}
                  onClick={() => setOpen(item.id)}
                >
                  <DeviceIcon kind={item.icon} />
                  <span>
                    {item.label}
                    {item.changed && ' (changed)'}
                  </span>
                  <span className="muted">{item.value}</span>
                </button>
              ))}
              {!change.newDisk && (
                <button
                  type="button"
                  className="add"
                  aria-disabled={!guest.canEdit.includes('disk')}
                  title={guest.canEdit.includes('disk') ? '' : `Your account needs ${EDIT_PRIVILEGES.disk}.`}
                  onClick={() => {
                    if (!guest.canEdit.includes('disk')) return;
                    setChange((old) => ({
                      ...old,
                      newDisk: { storage: '', size: 8, ...(guest.type === 'lxc' && { path: '', backup: true }) },
                    }));
                    setOpen('new-disk');
                  }}
                >
                  Add disk
                </button>
              )}
            </nav>
            <fieldset disabled={!allowed || busy} key={section.id}>
              <legend>{section.label}</legend>
              {!allowed && (
                <p className="advice">
                  Your account can't change this. It needs {EDIT_PRIVILEGES[section.part]}.
                </p>
              )}
              {section.fields}
            </fieldset>
          </div>
        )}
        <div className="actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!changed || busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function listSections(
  guest: Guest,
  base: EditableSettings,
  change: SettingsChange,
  choices: EditChoices | null,
  setChange: (update: (old: SettingsChange) => SettingsChange) => void,
): Section[] {
  const now = { ...base, ...change };
  const set = (part: SettingsChange) => setChange((old) => ({ ...old, ...part }));
  const differs = (...keys: (keyof EditableSettings & keyof SettingsChange)[]) =>
    keys.some((key) => change[key] !== undefined && !same(change[key], base[key]));
  const container = base.type === 'lxc';
  const total = now.cores === null ? null : (now.sockets ?? 1) * now.cores;
  // A running container gets its new memory at once. A virtual machine waits for a restart.
  const lessNow = container && guest.status === 'running' && now.memory < base.memory;

  return [
    {
      id: 'memory',
      part: 'memory',
      icon: 'memory',
      label: 'Memory',
      value: inGib(now.memory),
      changed: differs('memory', 'leastMemory', 'swap'),
      fields: (
        <>
          <NumberField
            name="memory"
            label="Memory in MiB"
            step={512}
            value={now.memory}
            hint={`${inGib(now.memory)}. 1 GiB is 1024 MiB.`}
            onChange={(memory) => set({ memory })}
          />
          {base.leastMemory !== null && (
            <NumberField
              name="leastMemory"
              label="Least memory in MiB"
              step={512}
              value={now.leastMemory!}
              hint="The server may take the memory down to this when it runs short."
              onChange={(leastMemory) => set({ leastMemory })}
            />
          )}
          {now.swap !== null && (
            <NumberField
              name="swap"
              label="Swap in MiB"
              step={512}
              least={0}
              value={now.swap}
              hint="Disk space used when the memory is full. 0 turns it off."
              onChange={(swap) => set({ swap })}
            />
          )}
          <div role="status">
            {lessNow && (
              <p className="advice">
                This applies as soon as you save. If the container is using more than this, the
                server may end programs inside it.
              </p>
            )}
          </div>
        </>
      ),
    },
    {
      id: 'processor',
      part: 'processor',
      icon: 'processor',
      label: 'Processors',
      value: total === null ? 'All of the server' : Number.isNaN(total) ? '' : String(total),
      changed: differs('sockets', 'cores'),
      fields: (
        <>
          {now.sockets !== null && (
            <NumberField name="sockets" label="Sockets" value={now.sockets} onChange={(sockets) => set({ sockets })} />
          )}
          {container && (
            <CheckField
              name="allCores"
              label="Use all of the server's processors"
              checked={now.cores === null}
              onChange={(all) => set({ cores: all ? null : (base.cores ?? 1) })}
            />
          )}
          {now.cores !== null && (
            <NumberField
              name="cores"
              label={container ? 'Cores' : 'Cores in each socket'}
              value={now.cores}
              hint={container || Number.isNaN(total) ? '' : `${total} in total.`}
              onChange={(cores) => set({ cores })}
            />
          )}
        </>
      ),
    },
    ...base.disks.map((disk): Section => {
      const size = change.disks?.[disk.id] ?? disk.size;
      return {
        id: disk.id,
        part: 'disk',
        icon: 'disk',
        label: disk.label,
        value: `${inGibShort(size)} on ${disk.storage}`,
        changed: !same(size, disk.size),
        fields: (
          <DiskFields
            disk={disk}
            size={size}
            container={container}
            onChange={(chosen) => setChange((old) => ({ ...old, disks: { ...old.disks, [disk.id]: chosen } }))}
          />
        ),
      };
    }),
    ...(change.newDisk
      ? [
          {
            id: 'new-disk',
            part: 'disk',
            icon: 'disk',
            label: 'New disk',
            value: inGibShort(change.newDisk.size),
            changed: true,
            fields: (
              <NewDiskFields
                disk={change.newDisk}
                storages={choices?.storages ?? null}
                onChange={(part) => setChange((old) => ({ ...old, newDisk: { ...old.newDisk!, ...part } }))}
                onRemove={() => setChange(({ newDisk: _unwanted, ...others }) => others)}
              />
            ),
          } satisfies Section,
        ]
      : []),
    ...base.drives.map((drive): Section => {
      const image = change.drives?.[drive.id] ?? drive.image;
      return {
        id: drive.id,
        part: 'cd',
        icon: 'cd',
        label: drive.label,
        value: imageName(image),
        changed: image !== drive.image,
        fields: (
          <DriveFields
            drive={drive}
            image={image}
            images={choices?.images ?? null}
            onChange={(chosen) =>
              setChange((old) => ({ ...old, drives: { ...old.drives, [drive.id]: chosen } }))
            }
          />
        ),
      };
    }),
    ...base.adapters.map((adapter): Section => {
      const { addresses: newAddresses, ...own } = change.adapters?.[adapter.id] ?? {};
      const addresses = adapter.addresses && { ...adapter.addresses, ...newAddresses };
      const shown: EditableAdapter = { ...adapter, ...own, ...(addresses && { addresses }) };
      return {
        id: adapter.id,
        part: 'network',
        icon: 'network',
        label: adapter.label,
        value: shown.connected ? shown.bridge : 'Disconnected',
        changed:
          (['bridge', 'vlan', 'connected'] as const).some((key) => !same(shown[key], adapter[key])) ||
          ADDRESS_PARTS.some((key) => addresses?.[key] !== adapter.addresses?.[key]),
        fields: (
          <AdapterFields
            adapter={adapter}
            shown={shown}
            bridges={choices?.bridges ?? null}
            onChange={(part) =>
              setChange((old) => ({
                ...old,
                adapters: { ...old.adapters, [adapter.id]: { ...old.adapters?.[adapter.id], ...part } },
              }))
            }
          />
        ),
      };
    }),
    // Proxmox VE counts a container's name and DNS as part of its network.
    ...(container
      ? [
          {
            id: 'dns',
            part: 'network',
            icon: 'network',
            label: 'Host name and DNS',
            value: now.name,
            changed: differs('name', 'dnsServers', 'searchDomains'),
            fields: (
              <>
                <TextField
                  name="name"
                  label="Host name"
                  value={now.name}
                  hint="A running container uses it inside after its next start."
                  onChange={(name) => set({ name })}
                />
                <TextField
                  name="dnsServers"
                  label="DNS servers"
                  value={now.dnsServers ?? ''}
                  placeholder="Same as the server"
                  hint="IP addresses, separated by spaces."
                  onChange={(dnsServers) => set({ dnsServers })}
                />
                <TextField
                  name="searchDomains"
                  label="Search domains"
                  value={now.searchDomains ?? ''}
                  placeholder="Same as the server"
                  onChange={(searchDomains) => set({ searchDomains })}
                />
              </>
            ),
          } satisfies Section,
        ]
      : []),
    {
      id: 'options',
      part: 'options',
      icon: 'chip',
      label: 'Options',
      value: container ? '' : now.name,
      changed: differs(...(container ? [] : (['name'] as const)), 'system', 'startAtBoot', 'guestAgent', 'protection'),
      fields: (
        <>
          {!container && (
            <TextField name="name" label="Name" value={now.name} onChange={(name) => set({ name })} />
          )}
          {now.system !== null && (
            <label>
              Operating system
              <select name="system" value={now.system} onChange={(event) => set({ system: event.target.value })}>
                {Object.entries(VM_SYSTEMS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <CheckField
            name="startAtBoot"
            label="Start when the server starts"
            checked={now.startAtBoot}
            onChange={(startAtBoot) => set({ startAtBoot })}
          />
          {now.guestAgent !== null && (
            <CheckField
              name="guestAgent"
              label="Use the QEMU guest agent, if it is installed in the VM"
              checked={now.guestAgent}
              onChange={(guestAgent) => set({ guestAgent })}
            />
          )}
          <CheckField
            name="protection"
            label={`Protect the ${container ? 'container' : 'VM'} and its disks from being removed`}
            checked={now.protection}
            onChange={(protection) => set({ protection })}
          />
        </>
      ),
    },
    {
      id: 'notes',
      part: 'options',
      icon: 'display',
      label: 'Notes',
      value: '',
      changed: differs('notes'),
      fields: (
        <label>
          Notes, in Markdown or HTML
          <textarea
            name="notes"
            rows={12}
            value={now.notes}
            onChange={(event) => set({ notes: event.target.value })}
          />
          <span className="muted">
            Everyone who can see this guest can read them, so don't keep passwords here.
          </span>
        </label>
      ),
    },
  ];
}

interface TextProps {
  name: string;
  label: string;
  value: string;
  placeholder?: string;
  hint?: string;
  onChange: (value: string) => void;
}

function TextField({ name, label, hint, onChange, ...input }: TextProps) {
  return (
    <label>
      {label}
      <input name={name} {...input} onChange={(event) => onChange(event.target.value)} spellCheck={false} />
      {hint && <span className="muted">{hint}</span>}
    </label>
  );
}

interface NumberProps {
  name: string;
  label: string;
  value: number;
  step?: number;
  least?: number;
  hint?: string;
  onChange: (value: number) => void;
}

function NumberField({ name, label, value, step = 1, least = step, hint, onChange }: NumberProps) {
  return (
    <label>
      {label}
      <input
        type="number"
        name={name}
        min={least}
        step={step}
        // Not a number while the box is empty. Saving then explains what is needed.
        value={Number.isNaN(value) ? '' : value}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
      {hint && <span className="muted">{hint}</span>}
    </label>
  );
}

interface CheckProps {
  name: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function CheckField({ name, label, checked, onChange }: CheckProps) {
  return (
    <label className="check">
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

interface DiskProps {
  disk: EditableDisk;
  size: number;
  container: boolean;
  onChange: (size: number) => void;
}

function DiskFields({ disk, size, container, onChange }: DiskProps) {
  return (
    <>
      <NumberField
        name="size"
        label="Size in GiB"
        least={Math.ceil(disk.size)}
        value={size}
        hint={`On the storage ${disk.storage}. It has ${inGibShort(disk.size)} now.`}
        onChange={onChange}
      />
      <div role="status">
        {size > disk.size && (
          <p className="advice">
            A disk can't be made smaller again.{' '}
            {container
              ? 'The container can use the new space straight away.'
              : "Afterwards, enlarge the partition in the VM's own operating system to use the new space."}
          </p>
        )}
      </div>
    </>
  );
}

interface NewDiskProps {
  disk: NewDisk;
  /** Null while they load. */
  storages: StorageChoice[] | null;
  onChange: (part: Partial<NewDisk>) => void;
  onRemove: () => void;
}

function NewDiskFields({ disk, storages, onChange, onRemove }: NewDiskProps) {
  const free = storages?.find((item) => item.id === disk.storage)?.free;
  return (
    <>
      <label>
        Storage
        <select name="storage" value={disk.storage} onChange={(event) => onChange({ storage: event.target.value })}>
          <option value="">Choose a storage</option>
          {storages?.map((item) => (
            <option key={item.id}>{item.id}</option>
          ))}
        </select>
        <span className="muted">
          {storages === null && 'Looking for storages…'}
          {storages?.length === 0 && 'Your account needs Datastore.AllocateSpace on a storage for disks.'}
          {typeof free === 'number' && `${inGibShort(free / 1024 ** 3)} free.`}
        </span>
      </label>
      <NumberField name="newSize" label="Size in GiB" value={disk.size} onChange={(size) => onChange({ size })} />
      {disk.path !== undefined && (
        <>
          <TextField
            name="path"
            label="Folder in the container"
            value={disk.path}
            placeholder="/data"
            hint="If the folder already has files, they are hidden while the disk is there."
            onChange={(path) => onChange({ path })}
          />
          <CheckField
            name="backup"
            label="Include this disk in backups"
            checked={disk.backup === true}
            onChange={(backup) => onChange({ backup })}
          />
        </>
      )}
      {disk.path === undefined && (
        <p className="muted">The VM sees it as an empty disk. Format it in the VM's own operating system.</p>
      )}
      <button type="button" onClick={onRemove}>
        Don't add it
      </button>
    </>
  );
}

interface DriveProps {
  drive: EditableDrive;
  image: string;
  /** Null while they load. */
  images: string[] | null;
  onChange: (image: string) => void;
}

function DriveFields({ drive, image, images, onChange }: DriveProps) {
  // The image in the drive stays a choice, even if the account can't see its storage.
  const all = [...new Set([...(drive.image.includes(':') ? [drive.image] : []), ...(images ?? [])])];
  const storages = [...new Set(all.map((item) => item.split(':')[0]!))].sort();
  return (
    <label>
      Disc image
      <select name="image" value={image} onChange={(event) => onChange(event.target.value)}>
        <option value="none">Empty</option>
        {drive.image === 'cdrom' && <option value="cdrom">{imageName('cdrom')}</option>}
        {storages.map((storage) => (
          <optgroup key={storage} label={storage}>
            {all
              .filter((item) => item.startsWith(`${storage}:`))
              .map((item) => (
                <option key={item} value={item}>
                  {imageName(item)}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      <span className="muted">
        {images === null && 'Looking for ISO images…'}
        {images?.length === 0 &&
          'No ISO images to show. Either there are none, or your account lacks Datastore.Audit on the storage.'}
      </span>
    </label>
  );
}

interface AdapterProps {
  adapter: EditableAdapter;
  shown: EditableAdapter;
  /** Null while they load. */
  bridges: string[] | null;
  onChange: (part: AdapterChange) => void;
}

const ADDRESS_PARTS = ['ipv4', 'gateway4', 'ipv6', 'gateway6'] as const;

function AdapterFields({ adapter, shown, bridges, onChange }: AdapterProps) {
  const all = [...new Set([adapter.bridge, ...(bridges ?? [])])].filter(Boolean).sort();
  return (
    <>
      <CheckField
        name="connected"
        label="Connected"
        checked={shown.connected}
        onChange={(connected) => onChange({ connected })}
      />
      <label>
        Bridge
        <select name="bridge" value={shown.bridge} onChange={(event) => onChange({ bridge: event.target.value })}>
          {!adapter.bridge && <option value="">None</option>}
          {all.map((bridge) => (
            <option key={bridge}>{bridge}</option>
          ))}
        </select>
        <span className="muted">
          {bridges === null && 'Looking for bridges…'}
          {bridges?.length === 0 &&
            'Your account may need SDN.Use on this bridge to change the adapter, and on others to see them.'}
        </span>
      </label>
      <label>
        VLAN tag
        <input
          type="number"
          name="vlan"
          min={1}
          max={4094}
          placeholder="None"
          value={shown.vlan === null || Number.isNaN(shown.vlan) ? '' : shown.vlan}
          onChange={(event) => onChange({ vlan: event.target.value === '' ? null : event.target.valueAsNumber })}
        />
      </label>
      {shown.addresses &&
        ([4, 6] as const).map((version) => (
          <AddressFields
            key={version}
            version={version}
            shown={shown.addresses!}
            before={adapter.addresses!}
            onChange={(part) =>
              onChange({ addresses: { ...differences(shown.addresses!, adapter.addresses!), ...part } })
            }
          />
        ))}
    </>
  );
}

/** What the user has changed so far, so that one field does not undo another. */
function differences(shown: Addresses, before: Addresses): Partial<Addresses> {
  return Object.fromEntries(ADDRESS_PARTS.filter((key) => shown[key] !== before[key]).map((key) => [key, shown[key]]));
}

interface AddressProps {
  version: 4 | 6;
  shown: Addresses;
  before: Addresses;
  onChange: (part: Partial<Addresses>) => void;
}

function AddressFields({ version, shown, before, onChange }: AddressProps) {
  const [addressKey, gatewayKey] = [`ipv${version}`, `gateway${version}`] as const;
  const address = shown[addressKey];
  const automatic = ['', 'dhcp', 'manual', 'auto'];
  const fixed = !automatic.includes(address);
  const earlier = automatic.includes(before[addressKey]) ? NO_ADDRESS_YET : before[addressKey];
  return (
    <>
      <label>
        IPv{version} address
        <select
          name={`mode${version}`}
          value={fixed ? NO_ADDRESS_YET : address === 'manual' ? '' : address}
          onChange={(event) => {
            const mode = event.target.value;
            onChange({ [addressKey]: mode === NO_ADDRESS_YET ? earlier : mode });
          }}
        >
          <option value="">Not set here</option>
          <option value="dhcp">DHCP</option>
          {version === 6 && <option value="auto">SLAAC</option>}
          <option value={NO_ADDRESS_YET}>Fixed</option>
        </select>
      </label>
      {fixed && (
        <>
          <TextField
            name={addressKey}
            label="Address and prefix length"
            value={address === NO_ADDRESS_YET ? '' : address}
            placeholder={version === 4 ? '192.0.2.10/24' : '2001:db8::10/64'}
            onChange={(value) => onChange({ [addressKey]: value || NO_ADDRESS_YET })}
          />
          <TextField
            name={gatewayKey}
            label="Gateway"
            value={shown[gatewayKey]}
            placeholder="None"
            onChange={(value) => onChange({ [gatewayKey]: value })}
          />
        </>
      )}
    </>
  );
}
