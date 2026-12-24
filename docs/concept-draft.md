# Desktop workstation client for Proxmox VE: concept draft

Dec 23, 2026 · @Harry

*Made with AI: the idea is Harry Cox's, and was discussed with Claude Sonnet 5.6, an AI model from Anthropic.*

A VMware Workstation Pro-style desktop app for Windows and Linux that signs in to a Proxmox VE host looks possible, because the management features it needs are already exposed through the Proxmox VE API. The embedded console is the part to prove first.

This tab is the overview. The Developer specification tab holds the agreed detail and applies where the two differ; layouts are in the Mock-up screens tab. The app is planned as open source: tested internally first, then published on GitHub.

## The idea

The app recreates one part of Workstation Pro: connecting to a remote server and working with its VMs as if they were local. The server is a Proxmox VE host or cluster instead of ESXi or vCenter.

A typical session:

1. Choose **Connect to server**, enter the host address, pick one of its realms and sign in.
2. Browse nodes, VMs and containers in a library tree on the left.
3. Open a VM in a tab, with its console filling the window.
4. Power it, revert a snapshot or back it up from the toolbar, and edit its hardware from the Guest menu.

**Out of scope:** running VMs on the local PC, and replacing the web interface for host administration such as storage, clustering and firewall rules.

## Signing in and realms

The app reads the realm list from each host, so it never assumes which realms exist. Proxmox VE makes this list available before sign-in, because its own login box needs it.

1. Enter the host address and confirm its certificate if it is not already trusted.
2. The app requests `/access/domains` and fills the realm dropdown, with the host’s default realm selected.
3. Enter a username and password. The app signs in as `username@realm`.
4. If the account uses two-factor authentication, the app asks for the second factor.
5. The app remembers the last realm and, if allowed, the username for that host.

| Realm type | How the app signs in | Stage | Requirement |
| --- | --- | --- | --- |
| Linux PAM | Username and password | 1 | A matching system user on each node |
| Proxmox VE authentication server | Username and password | 1 | User created in Proxmox VE |
| LDAP | Username and password | 1 | User added or synced to Proxmox VE |
| Active Directory | Username and password | 1 | User added or synced to Proxmox VE |
| OpenID Connect | Browser sign-in at the provider | 4 | User added, or automatic creation turned on |

The Proxmox VE host checks LDAP and AD passwords itself. The app needs no directory settings and the PC does not need to be domain-joined.

A valid directory account can still be refused if it [has not been added or synced](https://pve.proxmox.com/pve-docs/chapter-pveum.html) to Proxmox VE. The error message should suggest that as a possible cause.

## What already exists

Several open-source Windows clients cover parts of the idea. None of those checked documents full VM management and embedded consoles together.

| Project | Strongest at | Falls short on | Licence |
| --- | --- | --- | --- |
| [PDC](https://github.com/gaza1994/PDC) | Creating VMs, hardware editor, snapshots, backups | Consoles open in separate tools | MIT |
| [DALIZO](https://github.com/bernd-spieth/DALIZO) | Embedded SPICE, noVNC and serial consoles; multiple servers | No VM creation or snapshots documented | GPL-3.0 |
| [Desktop Client for Proxmox](https://github.com/matiaro/Desktop-Client-for-Proxmox) | Server tree, embedded noVNC, snapshots | No hardware editing seen in its listing | Not checked |
| [PVE-VDIClient](https://github.com/joshpatten/PVE-VDIClient) | Simple sign-in and SPICE connection for end users | Not a management tool | Not checked |

PDC and DALIZO are young projects, each with 0 GitHub stars when checked. PDC’s page says it was built mostly with AI. Treat both as references to test, not as proven foundations.

**The gap:** one window on Linux and Windows with a server tree, tabbed consoles, hardware editing, snapshot revert and backups, working with least-privilege accounts.

## Feature mapping

Workstation Pro is less capable on remote VMs than on local ones. VMware’s documentation [rules out](https://docs.vmware.com/en/VMware-Workstation-Pro/17/com.vmware.ws.using.doc/GUID-2410A786-D013-48A9-8D57-4C6A7263F652.html) Unity mode, shared folders, AutoProtect snapshots, drag-and-drop and copy and paste for them. Matching the remote experience is therefore a realistic target, and a working clipboard would go beyond it.

| Workstation Pro feature | Proxmox VE equivalent | Feasibility |
| --- | --- | --- |
| Connect to server | API sign-in on port 8006, using the host’s realm list | Straightforward |
| Library tree and tabs | Nodes, guests, pools and tags | Straightforward |
| Power controls | Guest power actions | Straightforward |
| Snapshot manager | Snapshots, with or without RAM | Straightforward |
| Linked and full clones | Both supported; linked clones need a template | Straightforward |
| New VM wizard and settings | VM creation and hardware settings | Moderate |
| Embedded console | noVNC, or xterm.js for containers | Moderate |
| Clipboard | SPICE, or VNC clipboard with guest tools | Moderate |
| Upload a local VM | Disk or OVF import on the host | Hard |
| Audio, multiple monitors, local USB | SPICE with a qxl display | Hard |

The feasibility ratings are estimates and have not been tested in code.

## Architecture

The app needs no agent or extra service on the host. It uses the same API and console endpoints that Proxmox VE already provides.

*Diagram: Two console paths share one API sign-in (Proposed architecture: app components and host endpoints)*

+ Desktop app on your PC
  + Main window · Library tree, VM tabs and toolbar · Snapshot manager and settings dialogs
  + API client · Signs in, renews the ticket, checks certificates · Requests access to each console
  + Embedded console: prove this first (highlighted) · noVNC for virtual machines · xterm.js for containers
  + SPICE launcher · Opens virt-viewer in its own window · For audio, local USB and multiple monitors
+ Proxmox VE host
  + REST API · Manages guests · Enforces permissions
  + Console websocket · Carries the VNC or terminal stream
  + SPICE proxy · Relays to the VM
+ Main window → API client: user actions
+ API client → Embedded console: prove this first: console ticket
+ API client → SPICE launcher
+ API client ↔ REST API: HTTPS 8006
+ Embedded console: prove this first ↔ Console websocket: WSS 8006
+ SPICE launcher ↔ SPICE proxy: TCP 3128

Opening an embedded console takes two steps: the app [requests a VNC proxy](https://docs.rs/crate/clientapi-pve/latest/source/src/websocket.rs), then uses the returned port and ticket to open the websocket. The app must also renew its sign-in ticket, which [lasts two hours](https://pve.proxmox.com/wiki/Proxmox_VE_API).

## Technology choice

**Electron is the suggested starting point for a prototype.** It covers Windows and Linux from one codebase and uses the same browser engine on both. The consoles are already web components, so the whole app can be built with web technology. Electron is now chosen, with TypeScript and React proposed.

| Option | Language | Advantage | Drawback |
| --- | --- | --- | --- |
| Electron | JavaScript | Same browser engine on every machine | Large install and higher memory use |
| Tauri | JavaScript and Rust | Much smaller install | Rust to learn; rendering varies by system |
| .NET with WebView2 | C# | Most native Windows feel; PDC and DALIZO use .NET | Ruled out: no Linux version |
| Fork PDC | C# | VM management is already written | Ruled out: built on a Windows-only interface |

Install size is accepted for now in return for a quicker prototype. Tauri can be revisited later.

## Hard parts and limits

- **Console sign-in:** Reports conflict on API tokens. In November 2025 a Proxmox staff member said the console websocket [needed a user sign-in cookie](https://forum.proxmox.com/threads/proxmox-api-console-wrapper-with-net-novnc-websocket-401-unauthorized-issu.175821/latest), with token support coming. Later third-party projects report tokens working. Start with username and password, then test tokens.
- **Embedded SPICE:** SPICE gives the richest console, but embedding it is much harder than embedding noVNC. Launching virt-viewer in its own window avoids the problem at first.
- **Certificates:** Many hosts use self-signed certificates. The app should show the fingerprint and remember it once accepted, never switch checking off.
- **Stored credentials:** Passwords and tokens belong in the operating system’s credential store, not a settings file. Some Linux desktops have no credential store running, so the app should then ask for the password each time.
- **Destructive actions:** Removing a disk or rolling back a snapshot needs a clear confirmation. A limited-permission account reduces the damage a bug can do.
- **Naming:** Proxmox [does not allow its trademarks](https://www.proxmox.com/en/news/media-kit) in product names. “Something for Proxmox Virtual Environment” is the accepted pattern.

## Staged build

Stage 1 answers the “is it possible?” question. Stages 2 to 4 together make the first release.

1. **Prove the console.** Load a test host’s realm list, sign in, list its VMs and open one in noVNC, on both Windows and Linux.
2. **Build the window.** Multiple servers, the sidebar, console tabs, menus and toolbar, TOTP sign-in and power controls.
3. **Consoles.** xterm.js for containers, and SPICE through virt-viewer with noVNC as the fallback.
4. **Manage guests.** Hardware and options, snapshot revert and backups, with least-privilege roles.
5. **Later.** Export and import VMs, and OpenID Connect sign-in.

Creating, cloning and deleting guests are not planned for the first release.

## Open questions

- [ ] Test setup: a Proxmox VE 9.3.1 host (kernel 7.3.9-1-pve), with the app running on CachyOS first. Does the stage 1 prototype pass there?
- [ ] Which Windows version will be used for the second round of testing?
- [ ] Is noVNC good enough day to day, or is SPICE essential?
- [ ] What should it be called?

## Sources

- [Proxmox VE API](https://pve.proxmox.com/wiki/Proxmox_VE_API): sign-in, tickets and tokens
- [Proxmox VE user management](https://pve.proxmox.com/pve-docs/chapter-pveum.html): realm types, directory sync and two-factor
- [QEMU/KVM virtual machines](https://pve.proxmox.com/pve-docs/chapter-qm.html): snapshots, clones, SPICE, clipboard and import
- [Proxmox VE user interface](https://pve.proxmox.com/pve-docs/chapter-pve-gui.html): console types, pools and tags
- [Proxmox VE firewall](https://pve.proxmox.com/pve-docs/chapter-pve-firewall.html): port numbers
- [PDC](https://github.com/gaza1994/PDC) and [DALIZO](https://github.com/bernd-spieth/DALIZO): project pages

The other projects, the VMware page and the framework comparison were checked from search results only. No client was installed or tested.

# Developer specification: desktop client for Proxmox VE

Dec 23, 2026 · @Harry

Version 0.13 specifies a Windows and Linux desktop client that lists guests, opens consoles, edits VM options and hardware, reverts snapshots and runs backups. It targets Proxmox VE 9.3 and grants each user only the privileges their tasks need.

## Scope

| In scope | Out of scope for 0.1 |
| --- | --- |
| Sign in using the host’s realm list | Creating, cloning, migrating or deleting guests |
| List VMs, containers, snapshots and backups | Creating or deleting snapshots |
| Open a console and control power | Restoring or deleting backups |
| View and change VM and container options and hardware | Host, storage, network and user administration |
| Revert to a snapshot | Scheduled backup jobs |
| Back up a guest on demand | Raw host device passthrough |

A stage 1 prototype exists for sign-in, the guest list and one console. It has been tested against a mock host only and is a reference, not a base the developer must keep.

## Window layout and navigation

The app has one primary window. See the Mock-up screens tab.

| Area | Behaviour |
| --- | --- |
| Menu bar (top) | Holds every action: File, View, Guest, Tabs and Help |
| Toolbar (second row) | Icon buttons for frequent actions only, each with a tooltip: Connect, Start, Shut down, Stop, Reboot, Snapshots, Back up, Full screen |
| Sidebar (left) | Stays visible on every tab (hidden only by View or full screen). Lists each connected server as a collapsible group of its VMs and containers |
| Tabs | Selecting a guest opens its console in a new tab, or switches to its tab if already open. Closing a tab does not stop the guest |

- Several servers can be connected at once. This is part of the first release. Each has its own sign-in, certificate check, session and permissions.
- Toolbar and Guest menu actions apply to the guest in the active tab. Confirmations name the guest and server.
- Settings, Snapshots and Backups open as dialog windows.
- Actions the user may not perform are greyed out, with the reason in a tooltip.
- A tab for a stopped guest says so and offers Start. SPICE consoles still open in their own window.
- Menus and icons work from the keyboard and have text names for screen readers.

## Languages and framework

The app is built on Electron and written in TypeScript (proposed). Electron is chosen for now, as the quickest route to a working prototype. One codebase serves Linux and Windows.

| Part | Language or tool | Licence | Credit |
| --- | --- | --- | --- |
| All application logic | TypeScript, strict mode | Apache-2.0 | Microsoft Corp. |
| Screens and layout | HTML and CSS, with React | MIT | Meta and React contributors |
| Desktop shell | Electron (Node.js and Chromium) | MIT, plus bundled notices | Electron contributors; GitHub Inc. |
| Consoles | noVNC, xterm.js, ws; virt-viewer for SPICE | See Licensing and credits | See Licensing and credits |
| SFTP transfer (later) | ssh2 | MIT | Brian White |
| ZIP read and write (later) | yazl and yauzl | MIT | Josh Wolfe |
| XML file (later) | xmlbuilder2 | MIT | Ozgur Ozcitak and contributors |
| Build and installers | Vite, electron-builder | MIT | Their respective authors, listed in the notices file |
| End-to-end tests | Playwright | Apache-2.0 | Microsoft Corporation |
| Host setup only | Shell commands, run once by an administrator | Not applicable | Not applicable |

- The screens run sandboxed with no direct Node.js access. Sign-in, API calls, files and SSH stay in the main process.
- The stage 1 prototype is plain JavaScript without React. Rewrite it in TypeScript rather than mix the two.
- Nothing is written in Perl or installed on the host.

**Alternatives considered:** Tauri (Rust with a web interface) gives much smaller installers but relies on each system’s web view, which behaves differently on Linux and Windows. Qt (C++ or Python) and Avalonia (C#) are native options but have no equally ready-made console components.

## Functional requirements

Paths are under `/api2/json`. `{guest}` means `/nodes/{node}/qemu/{vmid}` for a VM or `/nodes/{node}/lxc/{vmid}` for a container.

| ID | The app must | API calls |
| --- | --- | --- |
| F1 | Read the realm list, then sign in as user@realm | GET `/access/domains`, POST `/access/ticket` |
| F2 | List only the guests the user may see, with node, type and status | GET `/cluster/resources?type=vm` |
| F3 | Open a console, choosing the viewer automatically (see Console viewer selection) | POST `{guest}/vncproxy`, websocket `{guest}/vncwebsocket` |
| F4 | Start, shut down, stop and reboot | POST `{guest}/status/{action}` |
| F5 | Show current settings and changes still pending a restart | GET `{guest}/config`, GET `{guest}/pending` |
| F6 | Change options: name, start at boot, OS type, guest agent, protection, tags, notes | PUT `{guest}/config` |
| F7 | Change CPU, memory, network adapters, CD/DVD image and boot order | PUT `{guest}/config` |
| F8 | Add, resize, move and remove disks | PUT `{guest}/config`, PUT `{guest}/resize`, POST `move_disk` (VM) or `move_volume` (container) |
| F9 | List snapshots as a tree with date, notes and whether RAM is included | GET `{guest}/snapshot` |
| F10 | Revert to a chosen snapshot | POST `{guest}/snapshot/{name}/rollback` |
| F11 | List backup storages and a guest’s existing backups | GET `/nodes/{node}/storage`, GET `/nodes/{node}/storage/{storage}/content?content=backup` |
| F12 | Back up a guest with a chosen storage and mode (snapshot, suspend or stop) | POST `/nodes/{node}/vzdump` |
| F13 | Show progress, result and log of every task it starts | GET `/nodes/{node}/tasks/{upid}/status` and `/log` |

Behaviour that applies to these:

- F5 to F8: send only changed fields, plus the `digest` from the last read so a stale edit is rejected.
- F6 to F8: fields differ between VMs and containers. Hide or disable anything the user lacks the privilege for.
- F8, F10 and removing hardware: confirm first, naming the guest and what will be lost.
- F12: never send `prune-backups`, which needs wider storage rights. The storage’s own retention still applies.

## Sign-in with a one-time code (TOTP)

Accounts with two-factor authentication sign in in two steps. This is required in the first release.

| Step | The app sends | The host returns |
| --- | --- | --- |
| 1. Password | POST `/access/ticket` with `username`, `realm` and `password` | For a two-factor account, `NeedTFA` and a temporary challenge ticket instead of a session |
| 2. Code | POST `/access/ticket` with the same `username` and `realm`, `password` set to `totp:123456` and `tfa-challenge` set to the challenge ticket | The session ticket and CSRF token |

- Ask for the code only when the host returns `NeedTFA`. Accounts without it sign in as before.
- Offer a recovery key (`recovery:` followed by the key) when the challenge lists one as available.
- Never save codes or recovery keys. After a wrong code, show the error and do not retry automatically, because repeated failures can lock the second factor.
- Renew the session with the current ticket, so the user is not asked for a new code while the app stays signed in.
- If an account only offers a method the app does not support, such as a security key (WebAuthn), say so.

No extra permission is needed.

## Console viewer selection

The user clicks Console and the app picks the viewer. It checks the current configuration every time, because the display setting can change.

| Guest | Check | Viewer | API calls |
| --- | --- | --- | --- |
| Container | None | xterm.js, inside the app | POST `{guest}/termproxy`, then websocket `{guest}/vncwebsocket` |
| VM | GET `{guest}/status/current` returns `spice` | SPICE, in an external viewer window | POST `{guest}/spiceproxy` returns the connection file |
| VM | No `spice` flag, or SPICE cannot be opened | noVNC, inside the app | POST `{guest}/vncproxy`, then websocket `{guest}/vncwebsocket` |

- The host sets the `spice` flag for SPICE (qxl) and VirtIO-GPU displays, so the app does not need to interpret the `vga` setting itself.
- SPICE needs `remote-viewer` (from virt-viewer) installed on the user’s computer, on Linux and Windows, and access to the host on TCP 3128. Send `proxy` with the host address the user signed in to.
- If the viewer is missing or the connection file is refused, open noVNC and say why. The app cannot always tell that an external viewer failed to connect, so also offer **Open with noVNC**.
- The connection file holds a short-lived password. Write it where only the user can read it and delete it after launch.
- If the guest is stopped, say so and offer to start it when the user holds VM.PowerMgmt.

All three viewers need only VM.Console, plus VM.Audit for the status check.

## Listings

The app lists VMs, containers, snapshots and backups. Each list can be refreshed, sorted and searched.

| List | Shows | Actions from the list | Needed to see it |
| --- | --- | --- | --- |
| VMs | ID, name, node, status, tags | Console, power, settings, snapshots, backup | VM.Audit |
| Containers | ID, name, node, status, tags | Console, power, settings, snapshots, backup | VM.Audit |
| Snapshots of a VM or container | Name, date, notes, parent, current position, RAM included (VMs only) | Revert | VM.Audit |
| Backups of a VM or container | Date, size, storage, format, notes, protected flag | None in 0.1 | VM.Backup and Datastore.AllocateSpace on the backup storage |

Each action is enabled only if the user holds its privilege. Viewers and operators see guests and snapshots but not backups. An empty list must say whether nothing exists or the user lacks permission.

## Security and platform requirements

- Run on Linux (CachyOS first) and Windows.
- Validate host certificates. For an untrusted one, show the SHA-256 fingerprint, pin it once accepted and warn if it changes.
- Never save passwords in plain text. Stage 1 saves none.
- Renew the sign-in ticket before its two-hour expiry.
- Read the user’s effective privileges from GET `/access/permissions` and show only permitted actions. The host remains the authority.
- Treat a 403 reply as a permission problem and name the missing privilege.
- Work without any root@pam sign-in and without installing anything on the host.

## Further security requirements

| Area | Requirement |
| --- | --- |
| Network | Allow ports 8006, 3128 and 22 only from trusted networks or a VPN, never the open internet |
| Accounts | Require two-factor authentication for anyone who can change or back up guests; review group membership when roles change or people leave |
| Sessions | Keep tickets in memory only, sign out after an idle period and never log passwords, codes or tickets |
| App hardening | Sandboxed screens, context isolation, a content security policy and no remote web content; show guest names and notes as plain text |
| Console | Clipboard sharing is off until the user turns it on |
| Releases | Keep Electron and libraries patched, lock dependency versions, scan for known vulnerabilities, and publish signed installers or checksums |
| Audit | Keep Proxmox task logs and SFTP logs |
| Testing | Have someone other than the developer review security before public release |

## Licensing and credits

Every dependency must have a known licence, and every author must be credited.

- Use a component only if it has an identified licence that permits this use. No licence means it is not used.
- This covers libraries, their own dependencies, external programs, copied or adapted code, icons and fonts.
- Ship a third-party notices file listing each component’s name, version, author, source link, licence and full licence text.
- Show the same credits in the app, under About.
- Keep the original copyright notices in any copied or modified file.
- The build fails if a dependency has a missing or unapproved licence.
- Get approval before adding a GPL or other copyleft component.

| Component | Used for | Licence | Credit |
| --- | --- | --- | --- |
| [Electron](https://github.com/electron/electron) | Desktop app framework | MIT; also ship its bundled Chromium notices | Electron contributors; GitHub Inc. |
| [noVNC](https://github.com/novnc/noVNC) 1.7.0 | VNC console | MPL-2.0 for the core; some other files differ | The noVNC authors |
| [ws](https://github.com/websockets/ws) 8.23.4 | Websocket relay | MIT | Einar Otto Stangvik, Arnout Kazemier, Luigi Pinca and contributors |
| [xterm.js](https://github.com/xtermjs/xterm.js) (planned) | Terminal console | MIT | The xterm.js authors, SourceLair, Christopher Jeffrey |
| [virt-viewer](https://gitlab.com/virt-viewer/virt-viewer) (installed by the user) | SPICE viewer | GPL-2.0 or later | Red Hat, Inc., Daniel P. Berrange, Marc-André Lureau and contributors |

This table lists only the main components. The developer must generate the full list from each release build. virt-viewer is not bundled; bundling it would add GPL distribution duties. The stage 1 prototype does not yet include a notices file.

## Open-source release

The app will be open source: tested internally first, then published on GitHub.

**Licence.** MIT is proposed because it is short and permissive. Apache-2.0 adds an explicit patent grant. GPL-3.0 requires distributed versions of the app to stay open source. All three can work with the components above, provided each keeps its own licence.

| Stage | Repository | To move on |
| --- | --- | --- |
| 1. Internal testing | Private | Acceptance tests pass on CachyOS and Windows against a real host |
| 2. Release preparation | Private | The checklist below is complete |
| 3. Public release | Public on GitHub | Not applicable |

Release checklist:

- [ ] LICENSE, README, third-party notices, CONTRIBUTING and SECURITY (how to report a vulnerability) are in the repository.
- [ ] No passwords, tokens, certificates, hostnames, IP addresses or real usernames appear in code, screenshots or commit history. Scan the whole history, or publish from a clean one.
- [ ] Examples use made-up names.
- [ ] The app name and icon do not use Proxmox branding, and the README says the project is not affiliated with or endorsed by Proxmox Server Solutions.
- [ ] Everyone who contributed code has the right to release it under the chosen licence.

## Later feature: export and import VMs

Not in the first release, and for VMs only (containers are out of scope). The user exports a VM to one ZIP file on the local PC, choosing which disks to include, and can import that ZIP into a Proxmox VE host with a chosen VM ID and disk storage.

**ZIP contents:** one compressed qcow2 image per chosen disk, `vm-config.xml` (all hardware and options, listing included and excluded disks) and a checksum file.

### Export

1. Read the VM configuration and show its disks, all ticked. Warn if the boot disk is unticked. EFI and TPM disks stay ticked.
2. Check free space and create a temporary folder on the PC that only the user can read.
3. Back up the VM to the `transfer` storage through the API (stop mode for the most consistent copy).
4. Download the backup over SFTP into the temporary folder.
5. Extract the chosen disks and convert each to a compressed qcow2 image.
6. Write the XML and checksums, and confirm every expected file is present.
7. Build the ZIP (ZIP64, without compressing the images again). Delete the temporary folder and the host backup, also when a step fails.

Unticked disks are left out of the ZIP, but are still in the download. Streaming single disks straight from the host would need a root shell, so it is not used. The developer needs a reader for the backup format and `qemu-img` (GPL-2.0), under the licensing rules.

### Import

Import uses the API only, with no SSH and no `qm` commands.

1. Extract the ZIP to a temporary folder and verify checksums. Reject file paths outside that folder.
2. Ask for the VM ID (offer the next free one), disk storage, pool and disks.
3. Upload each image to a staging storage: POST `/nodes/{node}/storage/{storage}/upload` with content `import`.
4. Create the VM: POST `/nodes/{node}/qemu` with the settings from the XML, attaching each disk with `import-from`.
5. Report the result and delete the temporary folder.

The API does what `qm create` would, but checks each setting against the user’s permissions. Settings reserved for root are listed for the user and skipped, so import need not be limited to administrators. Missing bridges must be mapped before the VM is created. Snapshots are not carried over, and importing TPM state still needs testing.

### Permissions

| Task | Privileges | Where |
| --- | --- | --- |
| Export | VM.Audit, VM.Backup | The VM |
| Export | Datastore.AllocateSpace | `transfer` |
| Import | VM.Allocate and the VM.Config privileges for the settings used | A separate `lab-import` pool |
| Import | Datastore.AllocateSpace | Target disk storage |
| Import | Datastore.AllocateTemplate, Datastore.AllocateSpace | `import-stage` |
| Import | SDN.Use | Bridges used |

VM.Allocate also allows deleting VMs in that pool, so give importers their own group. Removing an uploaded image needs Datastore.Allocate, which also allows changing that storage’s settings. It is not granted: an administrator clears `import-stage`, which holds full copies of disks.

```bash
pvesm add dir import-stage --path /srv/import-stage --content import
pveum role add Client-Import -privs "VM.Allocate"
pveum role add Client-Upload -privs "Datastore.AllocateTemplate Datastore.AllocateSpace"
pveum pool add lab-import
pveum group add lab-importers
pveum acl modify /pool/lab-import --groups lab-importers --roles Client-Import,Client-View,Client-Options,Client-Hardware,Client-Disk
pveum acl modify /storage/import-stage --groups lab-importers --roles Client-Upload
pveum acl modify /storage/vm-store --groups lab-importers --roles Client-Storage
pveum acl modify /sdn/zones/localnetwork/vmbr0 --groups lab-importers --roles Client-Network
```

### SSH for export (not yet tested)

SSH is used only to download, with a read-only Linux account for each person. It is separate from the Proxmox VE, AD or LDAP sign-in.

```bash
pvesm add dir transfer --path /srv/transfer --content backup
groupadd pve-export
chgrp pve-export /srv/transfer/dump
chmod 750 /srv/transfer/dump
mkdir -p /etc/ssh/authorized_keys
useradd -M -g pve-export -s /usr/sbin/nologin xfer-jsmith
# put that person's public key in /etc/ssh/authorized_keys/xfer-jsmith (owned by root, mode 644)
```

Add to the end of `/etc/ssh/sshd_config`, then reload SSH:

```
Match Group pve-export
    ChrootDirectory /srv/transfer
    ForceCommand internal-sftp -R -l INFO
    AuthorizedKeysFile /etc/ssh/authorized_keys/%u
    AuthenticationMethods publickey
    DisableForwarding yes
```

- Check and pin the host key.
- Export accounts can read every backup in the folder, so empty it after each job.
- Do not let ordinary users write files to any backup storage: restoring an altered archive can apply root-only settings. Confirm this on a test host and, if confirmed, report it privately to Proxmox.
- In a cluster, connect to the node that runs the backup.
- The ZIP holds everything on the included disks, including passwords and keys. Warn the user and consider encryption. Checksums detect damage, not tampering.

## Permissions

Each function gets the narrowest privilege Proxmox VE accepts, on the narrowest path. Guest rights go on a resource pool and storage rights on named storages, never on `/`.

| Function | Privilege | Path | Role |
| --- | --- | --- | --- |
| List guests, view settings and snapshots | VM.Audit | /pool/lab-pool | Client-View |
| Console | VM.Console | /pool/lab-pool | Client-Operate |
| Power | VM.PowerMgmt | /pool/lab-pool | Client-Operate |
| Revert a snapshot | VM.Snapshot.Rollback (plus VM.PowerMgmt if the revert starts or stops the guest) | /pool/lab-pool | Client-Operate |
| Back up | VM.Backup | /pool/lab-pool | Client-Backup |
| Write and list backups | Datastore.AllocateSpace | /storage/backup-store | Client-Storage |
| Name, OS type, agent, protection, tags, notes | VM.Config.Options | /pool/lab-pool | Client-Options |
| CPU | VM.Config.CPU | /pool/lab-pool | Client-Hardware |
| Memory | VM.Config.Memory | /pool/lab-pool | Client-Hardware |
| Network adapters | VM.Config.Network | /pool/lab-pool | Client-Hardware |
| Attach a VM to a bridge or VLAN | SDN.Use | /sdn/zones/localnetwork/vmbr0 | Client-Network |
| Mount or eject an ISO | VM.Config.CDROM | /pool/lab-pool | Client-Hardware |
| List ISO images | Datastore.Audit | /storage/iso-store | Client-ISO |
| Display type, machine type, SCSI controller | VM.Config.HWType | /pool/lab-pool | Client-Hardware |
| Disks and boot order | VM.Config.Disk | /pool/lab-pool | Client-Disk |
| Add, grow or move a disk | Datastore.AllocateSpace | /storage/vm-store | Client-Storage |

`lab-pool`, `backup-store`, `iso-store`, `vm-store` and `vmbr0` are example names. For a VLAN, grant the bridge path followed by the VLAN tag.

**Deliberately not granted:** VM.Allocate (create and delete guests), VM.Snapshot (create and delete snapshots), Datastore.Allocate, Sys.Modify, and anything on `/`.

Settings that need more are shown read-only. Startup order needs Sys.Modify on `/`. Container nesting needs VM.Allocate. Raw USB or PCI passthrough and most container features need root@pam.

## Roles and setup

Give users only the roles their job needs. The built-in roles are too wide: PVEVMUser adds guest file read and write through the agent, and PVEVMAdmin allows deleting VMs.

| Profile | Roles |
| --- | --- |
| Viewer | Client-View |
| Operator | Viewer + Client-Operate |
| Backup operator | Operator + Client-Backup, Client-Storage on backup-store |
| Configurator | Operator + Client-Options, Client-Hardware, Client-Network, Client-ISO |
| Disk manager | Configurator + Client-Disk, Client-Storage on vm-store |

Run once on any node as root:

```bash
pveum role add Client-View     -privs "VM.Audit"
pveum role add Client-Operate  -privs "VM.Console VM.PowerMgmt VM.Snapshot.Rollback"
pveum role add Client-Backup   -privs "VM.Backup"
pveum role add Client-Options  -privs "VM.Config.Options"
pveum role add Client-Hardware -privs "VM.Config.CPU VM.Config.Memory VM.Config.Network VM.Config.CDROM VM.Config.HWType"
pveum role add Client-Disk     -privs "VM.Config.Disk"
pveum role add Client-Storage  -privs "Datastore.AllocateSpace"
pveum role add Client-ISO      -privs "Datastore.Audit"
pveum role add Client-Network  -privs "SDN.Use"

pveum pool add lab-pool
pveum pool modify lab-pool --vms 101,102
pveum group add lab-operators
```

Then grant each role to a group, never to single users. This example sets up a backup operator:

```bash
pveum acl modify /pool/lab-pool --groups lab-operators --roles Client-View,Client-Operate,Client-Backup
pveum acl modify /storage/backup-store --groups lab-operators --roles Client-Storage
pveum user modify jsmith@ad-realm --groups lab-operators --append 1
```

Use separate groups per profile. Groups synced from LDAP or AD carry the realm name as a suffix.

## What permissions cannot restrict

Hiding a button does not remove the right. A user can call the API directly with the same account, so decide whether these are acceptable.

| Granting | Also allows | Reduce the risk by |
| --- | --- | --- |
| VM.Backup with space on backup-store | Deleting that guest’s backups, and restoring a backup over the existing guest | Keeping an admin-owned copy elsewhere; turning on guest protection to block restore-over |
| VM.Config.Options | Turning guest protection off | Giving it only to configurators |
| VM.Config.Disk | Removing disks and their data | Giving it only to disk managers |
| Datastore.AllocateSpace | Using storage with no per-user quota | Using a dedicated storage and monitoring it |
| VM.Snapshot.Rollback | Discarding all changes since any existing snapshot | Confirming in the app and backing up first |

Keep backup-store for backups only, so space there cannot be used for disks.

## Acceptance tests

Run each with a test account holding only the listed profile.

- [ ] Viewer sees only pool guests and cannot open a console or change anything.
- [ ] Operator can use the console, power a guest and revert a snapshot, but cannot create or delete one.
- [ ] Backup operator can back up and list backups of pool guests only.
- [ ] Configurator can change memory and network but cannot add a disk.
- [ ] Disk manager can add and resize a disk on vm-store only.
- [ ] No profile can create or delete a guest.
- [ ] Each test passes for a PAM and an AD or LDAP account, on Linux and Windows.
- [ ] A TOTP account signs in with a correct code and is refused with a wrong one; an account without TOTP is never asked.
- [ ] A container opens in xterm.js, a VM with a SPICE display in the SPICE viewer, and a VM with a standard display in noVNC.
- [ ] With no SPICE viewer installed, a SPICE-capable VM opens in noVNC with an explanation.
- [ ] Every component in the release appears in the notices file and the About screen with its author and licence.

## Open decisions

- [ ] Should users also create and delete snapshots? That needs VM.Snapshot.
- [ ] Should the app restore backups? The permissions above already allow restore-over through the API.
- [ ] Do containers need disk and option editing in the first release?
- [ ] Which pool, storage and bridge names apply?
- [ ] Which open-source licence (MIT proposed), and what will the app be called?
- [ ] For export, is a read-only SFTP account on each host acceptable?
- [ ] Confirm TypeScript and React with the developer (Electron is decided).

## Change log

| Version | Date | Change |
| --- | --- | --- |
| 0.1 | 23 Dec 2026 | First draft. Privileges read from the Proxmox VE source on GitHub ([qemu-server](https://github.com/proxmox/qemu-server), [pve-container](https://github.com/proxmox/pve-container), [pve-manager](https://github.com/proxmox/pve-manager) 9.3.1, [pve-storage](https://github.com/proxmox/pve-storage), [pve-access-control](https://github.com/proxmox/pve-access-control)). Not yet tested on a host. |
| 0.2 | 23 Dec 2026 | Added the Listings section and two-step sign-in with TOTP. Permissions unchanged. |
| 0.3 | 23 Dec 2026 | Added automatic console viewer selection (xterm.js, SPICE, noVNC). Permissions unchanged. |
| 0.4 | 23 Dec 2026 | Added licensing and credit requirements with the known components. |
| 0.5 | 23 Dec 2026 | Scoped as open source: licence options, release stages and checklist. |
| 0.6 | 23 Dec 2026 | Added VM export to the local PC as a later feature. |
| 0.7 | 23 Dec 2026 | Export now uses SFTP and keeps the Proxmox archive; added import with new VM ID and storage choice. |
| 0.8 | 23 Dec 2026 | Added languages and framework. |
| 0.9 | 23 Dec 2026 | Electron chosen as the framework for now. |
| 0.10 | 23 Dec 2026 | Security review: import limited to administrators, SSH accounts tightened, further requirements added. Replaces the lab-import role setup. |
| 0.11 | 23 Dec 2026 | Added wireframes in the Mock-up screens tab. |
| 0.12 | 23 Dec 2026 | Window layout: menu bar, icon toolbar, persistent server sidebar, console tabs; multiple servers. |
| 0.13 | 23 Dec 2026 | Export with disk selection and separate qcow2 images; import through the API, no longer administrator only. |

# Mock-up screens

Plain wireframes showing layout and workflow, not final visual design. Names and values are made up. Where a screen and the Developer specification differ, the specification applies. Export and import are later features and are not drawn.

## 1. Sign-in

*Diagram: Sign in, then a code only if the account needs it (sign-in and two-factor code)*

+ Connect to Proxmox VE · Host · User name · Password · Realm
  + pve.example.local:8006
  + jsmith
  + ••••••••••
  + Active Directory (from host) · ▾
  + Sign in (highlighted)
+ Two-factor code · Shown only when the host asks · Use a recovery key
  + 123 456
  + Verify (highlighted)

## 2. Main window

*Diagram: Main window: server tree stays put, consoles open in tabs (main window)*

+ File · View · Guest · Tabs · Help
+ Search
+ ▾ pve-bunker
+ 101 web-01 · running
+ 102 win-lab · stopped
+ 201 dns-01 · running
+ ▸ pve-lab
+ ▸ pve-test
+ jsmith@ad on pve-bunker
+ web-01 · ×
+ dns-01 · ×
+ Console of web-01 · Toolbar and Guest menu act on this tab

*Diagram: Everything is in the menus; common actions also get an icon (menus and toolbar icons)*

+ File · Connect to server · Disconnect server · Preferences · Exit
+ View · Show sidebar · Full screen · Scale console · Refresh lists
+ Guest
  + Start
  + Shut down
  + Stop
  + Reboot
  + Settings
  + Snapshots
  + Backups
  + Open with noVNC
  + Send Ctrl+Alt+Del
+ Tabs · Close tab · Close all tabs
+ Help · Documentation · About and credits
+ Toolbar icons, left to right · Connect, Start, Shut down, Stop, · Reboot, Snapshots, Back up, · Full screen. Each has a tooltip.

Menus are shown side by side here; in the app one opens at a time.

## 3. VM settings

*Diagram: Settings: pick an item, edit it, then apply (VM settings)*

+ Hardware
  + Processors · 2
  + Hard disk · 32 GiB
  + CD/DVD · none
  + Network · vmbr0
  + Display · SPICE
  + Options
  + Name, tags, notes
  + Start at boot, boot order
  + Memory
  + Memory (MiB)
  + Minimum (MiB)
  + Items you may not change are greyed out with the reason
  + Memory · 4 GiB (highlighted)
  + Add
  + Remove
  + 4096
  + 2048
  + Pending: takes effect after a restart · Current value 2048, new value 4096
  + Cancel
  + Apply (highlighted)

## 4. Snapshots and backups

*Diagram: Snapshots revert with a warning; backups run on demand (snapshots and backups)*

+ Snapshots of web-01
  + clean-install · 01 Dec
  + └ You are here
  + └ before-update · 15 Dec · RAM
  + Revert web-01 to before-update? · Changes made since then will be lost.
    + Cancel
    + Revert
+ Backups of web-01
  + 20 Dec 02:00 · 6.1 GB · protected
  + 13 Dec 02:00 · 5.9 GB
  + Storage
  + Mode
  + Task running: 45%
  + View task log
  + backup-store ▾
  + Snapshot ▾
  + Back up now

## 5. Permission states

*Diagram: Users only see the actions their role allows (viewer and operator)*

+ Viewer
  + Power and console are greyed out
  + Settings (read only) · Snapshots
  + You do not have permission to · see backups.
+ Operator
  + Console · Settings (read only) · Snapshots
  + Revert is available
  + Back up is greyed out
  + Start
  + Shut down
  + Stop
  + Reboot
