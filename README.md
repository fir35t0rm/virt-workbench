<div align="center">

<img src="build/icon.png" alt="" width="128" height="128">

# Virt Workbench

**for Proxmox Virtual Environment**

</div>

Virt Workbench is a desktop app for working with the virtual machines (VMs) and containers on your Proxmox VE servers. It lists them in a sidebar and opens their consoles in tabs, much like VMware Workstation Pro.

> **Early version (0.2.0).** It is still being built and has had no independent security review. Try it on a test server first and USE IT AT YOUR OWN RISK.
>
> **Made with AI.** The code was written by Claude Opus 5.6, an AI model from Anthropic. [Read more](#how-ai-was-used).

![Virt Workbench with two servers in the sidebar and a Linux desktop open in a tab](docs/images/main-window.png)

*The servers and guests in these pictures are made up.*

## Features

- Several Proxmox VE servers at once, with VM screens and container terminals in tabs
- Power control, snapshots and backups
- A guest's settings: memory, processors, disks, network, boot order, tags, notes and more
- A guest list that stays up to date, with sorting and a filter
- Copy and paste, full screen, and Ctrl+Alt+Del
- Proxmox VE, PAM and directory accounts, with authenticator codes and recovery keys
- Automatic sign-out, and light and dark modes

**Not available yet:** SPICE consoles, moving disks to another storage, and restoring backups.

**Not supported:** security keys (WebAuthn) and OpenID Connect.

**Not tested:** Proxmox VE clusters and Proxmox Datacenter Manager.

## Requirements

- A Proxmox VE server. The app is developed against version 9.3.
- An account with [the right permissions](#permissions).

| System | Supported | Tested on |
| --- | --- | --- |
| Windows | 10 and 11, x64 | Windows 11 |
| Linux | Current x64 distributions | CachyOS with KDE Plasma 6.8 |
| macOS | 13 or later, [from source code](#run-from-source-code) only | Not tested |

## Install

> **There is no download yet.** The first release will appear on the [Releases page](https://github.com/fir35t0rm/virt-workbench/releases). Until then, [build it](#build-from-source-code).

| File | For |
| --- | --- |
| `Virt-Workbench-Setup-0.2.0-Win-x64.exe` | Windows installer |
| `Virt-Workbench-Portable-0.2.0-Win-x64.exe` | Windows, without installing |
| `Virt-Workbench-0.2.0-Linux-x64.AppImage` | Linux |

There is no ARM version yet.

The Windows programs are not signed, so Windows may show **Windows protected your PC**. If you got the file from this repository or built it yourself, select **More info**, then **Run anyway**.

### Windows installer

It only needs an administrator if you install for everyone.

### Windows portable

It unpacks itself each time, so it starts more slowly than the installed version. Keep it together with `Virt-Workbench-Portable-Data`, the folder it makes for its [settings](#settings).

### Linux AppImage

```bash
chmod +x Virt-Workbench-0.2.0-Linux-x64.AppImage
./Virt-Workbench-0.2.0-Linux-x64.AppImage
```

### Update

The app doesn't update itself. Close it, then run the new installer or replace the old file. Your settings stay.

### Settings

| Version | Folder |
| --- | --- |
| Windows installer | `%APPDATA%\Virt Workbench` |
| Windows portable | `Virt-Workbench-Portable-Data`, beside the program |
| Linux AppImage | `~/.config/Virt Workbench` |

If the portable version can't save beside itself, it uses the installer's folder.

## Build from source code

### Prerequisites

- [Node.js](https://nodejs.org) 22.18 or later
- Git 2.42 or later, or the ZIP file from **Code > Download ZIP**
- 1 GB of disk space to run the app, or 2 GB to build the programs

```bash
git clone https://github.com/fir35t0rm/virt-workbench.git
cd virt-workbench
npm install
```

On Windows, use Command Prompt, because PowerShell [blocks npm by default](#troubleshooting). On Linux and macOS, don't use `sudo`, because it can stop later builds from working.

### Run from source code

```bash
npm start
```

The first start also downloads Electron. The app uses the same settings as an installed version, and only one of them can be open at a time.

### Build the programs

Build on the system that the program is for. The files go in the `release` folder.

| System | Command |
| --- | --- |
| Windows | `npm run dist` |
| Linux | `npm run dist:linux` |

Before you build again, close any program that you opened from that folder.

## Use

### Connect to a server

Select **Connect to a server** and enter its address, with the port if it is not 8006.

- If the app can't verify the certificate, it shows the fingerprint. [Compare it with the server's](#check-a-certificate) before you accept it.
- Enter your user name without the realm: `jsmith`, not `jsmith@pve`.
- Tick **Remember this server and my user name** to keep the server in the sidebar. Your password is never saved.

![The certificate check, which shows the server's fingerprint](docs/images/check-certificate.png)

### Work with guests

Select a guest to open it in a tab, or right-click it for power, snapshots, backups and settings.

![The right-click menu of a guest: Open console, Start, Shut down, Stop and Reboot](docs/images/guest-menu.png)

- **Settings of a running guest:** **View > Console view** shows them beside a dimmed picture of its screen. Some changes wait until the guest is shut down and started, and the app says which.
- **Disks:** a disk can't be made smaller again. After you enlarge a VM's disk, enlarge the partition inside the VM too. Removing a disk takes two steps: detaching it keeps its data, and deleting it does not. To detach a disk that a VM starts from, first take it out of the boot order and save.
- **Tags:** they have the same colours as on the Proxmox VE web page. An administrator can choose the colours, and limit which tags you may use.
- **Notes:** Markdown and HTML both work, but pictures from the internet are not loaded.
- **Snapshots:** reverting loses everything since the snapshot, apart from the notes. A running guest is cut off without shutting down.
- **Backups:** the app warns you about disks that are left out. It can't restore or delete backups, so use the Proxmox VE web page for that.
- **Remove from sidebar:** right-click a server to make the app forget its address, your user name and the accepted certificate. Nothing changes on the server.

![A VM's memory, processors, disks, network and notes, beside a dimmed picture of its desktop](docs/images/settings.png)

![A container's terminal open in a tab](docs/images/container.png)

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Alt+Enter | Enter or leave full screen |
| Ctrl+Alt+Ins | Send Ctrl+Alt+Del to a VM |
| Ctrl+Shift+C | Copy the selected text from a guest |
| Ctrl+Shift+V | Paste into a guest |

If programs in your VMs need the last two, turn them off for VMs under **File > Preferences**. The **Guest** menu can do the same.

### Copy and paste

This works for text only.

**Containers** need no setup. In programs that use the mouse, such as `htop`, hold Shift while you select text.

**Pasting into a VM** works with a US keyboard layout, even with a text login. The app types the text as key presses, up to 5,000 characters. In a command line, each new line runs a command, so the app asks first if there is more than one line.

**Copying from a VM** needs a graphical desktop and this setup:

1. In the VM, install `spice-vdagent` on Linux, or the [SPICE guest tools](https://www.spice-space.org/download.html) on Windows.
2. In the app, open the VM's **Settings > Display** and tick **Let consoles share their clipboard with this VM**.
3. Shut the VM down and start it. Restarting from inside the VM is not enough.
4. Open its console and select **Guest > Share clipboard**.

The VM's own copy and paste keys then work with your computer too. On most Linux desktops, just selecting text in the VM replaces what is on your computer's clipboard. Texts over 512 KB are not shared.

> **Only share your clipboard with a VM you trust.** The VM gets the text you last copied each time you go to its console, even if it is a password. So can anyone else who has that console open.

### Automatic sign-out

The app signs out after 30 minutes without input. You can choose from 5 minutes to 4 hours under **File > Preferences**.

## Permissions

Your account needs these privileges on each guest:

| Privilege | Lets you |
| --- | --- |
| `VM.Audit` | See the guest in the list, and its settings and notes |
| `VM.Console` | Open its console |
| `VM.PowerMgmt` | Start, shut down, stop and reboot it |

To change a guest's settings, it also needs:

| Privilege | Lets you change |
| --- | --- |
| `VM.Config.Memory` | Memory, and a container's swap |
| `VM.Config.CPU` | Processors |
| `VM.Config.Disk` | Disks, and a VM's boot order. To add, enlarge or delete one, it also needs `Datastore.AllocateSpace` on their storage |
| `VM.Config.CDROM` | A VM's CD/DVD image. To see ISO images, it also needs `Datastore.Audit` on their storage |
| `VM.Config.Network` | Network adapters, and a container's host name and DNS. For an adapter, it also needs `SDN.Use` on the bridge, such as `/sdn/zones/localnetwork/vmbr0` |
| `VM.Config.HWType` | Clipboard sharing with a VM. In Proxmox VE, it also covers other hardware options, such as the machine type |
| `VM.Config.Options` | Tags, notes, start at boot and protection, and a VM's name, operating system and guest agent |

For snapshots and backups, it needs:

| Privilege | Lets you |
| --- | --- |
| `VM.Backup` | Back up the guest, and see its backups. It also needs `Datastore.AllocateSpace` on the storage for backups |
| `VM.Snapshot.Rollback` | Revert to a snapshot. If that starts or stops the guest, it also needs `VM.PowerMgmt` |
| `VM.Snapshot` | Take and delete snapshots, change their notes, and revert |

### Example roles

Run these commands as root on a Proxmox VE node. **Change everything in <a href="#example-roles"><i>blue italics</i></a> to suit your server:**

| Placeholder | Change it to |
| --- | --- |
| <a href="#example-roles"><i>jsmith@pve</i></a> | The user, with their realm |
| <a href="#example-roles"><i>101</i></a> and <a href="#example-roles"><i>102</i></a> | The IDs of the guests |
| <a href="#example-roles"><i>local</i></a> | The storage with your ISO images |
| <a href="#example-roles"><i>local-lvm</i></a> | The storage for the guest's disks |
| <a href="#example-roles"><i>vmbr0</i></a> | The bridge for the guest's network |

To let the user work with a guest, but not change its settings, make the role and then give it to them:

```bash
pveum role add VirtWorkbenchUser -privs "VM.Audit VM.Console VM.PowerMgmt"
```

<pre>
pveum acl modify /vms/<a href="#example-roles"><i>101</i></a> --users <a href="#example-roles"><i>jsmith@pve</i></a> --roles VirtWorkbenchUser
</pre>

To let them change a guest's settings too:

```bash
pveum role add VirtWorkbenchEdit -privs "VM.Audit VM.Console VM.PowerMgmt VM.Config.Memory VM.Config.CPU VM.Config.Disk VM.Config.CDROM VM.Config.Network VM.Config.HWType VM.Config.Options"
pveum role add VirtWorkbenchISO -privs "Datastore.Audit"
pveum role add VirtWorkbenchDisk -privs "Datastore.AllocateSpace"
pveum role add VirtWorkbenchNet -privs "SDN.Use"
```

<pre>
pveum acl modify /vms/<a href="#example-roles"><i>102</i></a> --users <a href="#example-roles"><i>jsmith@pve</i></a> --roles VirtWorkbenchEdit
pveum acl modify /storage/<a href="#example-roles"><i>local</i></a> --users <a href="#example-roles"><i>jsmith@pve</i></a> --roles VirtWorkbenchISO
pveum acl modify /storage/<a href="#example-roles"><i>local-lvm</i></a> --users <a href="#example-roles"><i>jsmith@pve</i></a> --roles VirtWorkbenchDisk
pveum acl modify /sdn/zones/localnetwork/<a href="#example-roles"><i>vmbr0</i></a> --users <a href="#example-roles"><i>jsmith@pve</i></a> --roles VirtWorkbenchNet
</pre>

A role given on one guest replaces the ones the user has from higher up, such as on `/vms`. That is why the second role repeats the first three privileges.

Leave out `VirtWorkbenchDisk` and `VM.Config.Disk` for people who don't need to change disks. With both, a user can fill the storage, and delete the disks of guests they may change.

Avoid using `root@pam` for everyday work.

## Security

- Passwords, codes and sign-in tickets are never saved to disk.
- The app does save server addresses, the realm you last used, accepted fingerprints and your preferences. It saves your user name only if you tick **Remember this server and my user name**. It also saves which VMs you share your clipboard with. **Remove from sidebar** deletes everything it has saved about that server.
- A VM can't reach your computer's clipboard until you turn on **Share clipboard** for it and confirm. It then gets text only when you go to its console. **Paste into VM** and **Paste into container** send the text once, after you confirm or press Ctrl+Shift+V.
- It sends nothing to a server until it has verified the certificate or you have accepted its fingerprint. It warns you if an accepted certificate changes later.
- It verifies certificates against its own built-in list of public certificate authorities, not your computer's list. If your organisation runs its own authority, you will be asked to check the fingerprint, even if your web browser accepts the certificate.

### Check a certificate

1. Open the Proxmox VE web page, from a computer and network you trust.
2. Select the node, then **System > Certificates**.
3. Compare the fingerprint of `pveproxy-ssl.pem` with the one in the app. If that file is not listed, use `pve-ssl.pem`. Accept it only if they match exactly.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| No guests are listed | Your account needs `VM.Audit` on them. |
| The console is black | The guest's display may be asleep. Select the console and press a key. |
| The app says the certificate has changed | It may have been renewed. Check with whoever runs the server before you accept it. |
| Windows: "npm.ps1 cannot be loaded because running scripts is disabled" | Use Command Prompt, or type `npm.cmd` in place of `npm`. |
| Building stops with `Unknown file extension ".ts"` | Update Node.js to 22.18 or later. |
| Linux: the AppImage mentions FUSE | Install your distribution's `fuse3` package, or add `--appimage-extract-and-run` to the command. |
| Linux: the app says it cannot start safely | Your system blocks the app's sandbox, as Ubuntu 24.04 and later do by default. Allow unprivileged user namespaces for the app. |

## Development

The app is built with Electron, TypeScript and React. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to test and send a change.

| Folder | Holds |
| --- | --- |
| `src/main` | Certificate checks, sign-in, API calls and console connections |
| `src/preload` | The functions that the screens may call |
| `src/renderer` | The screens, which run sandboxed |
| `tests` | Automated tests with a mock server, and tests for real servers |
| `scripts` | Writes the third-party notices, and checks the AppImage |
| `docs` | The original [concept draft](docs/concept-draft.md), and the [changes since then](docs/changes-from-draft.md) |

## How AI was used

- **Harry Cox** came up with the idea, made the design decisions and tested the app on real Proxmox VE servers.
- **Claude Sonnet 5.6** was used to discuss the idea and develop it into the [concept draft](docs/concept-draft.md).
- **Claude Opus 5.6**, working through Claude Code, wrote the code, the automated tests and this page, and made the pictures.

AI-written code can contain mistakes that are easy to miss. Look through the code before you rely on it, and please report anything that looks wrong.

## Licence and credits

© 2026 Harry Cox ([fir35t0rm](https://github.com/fir35t0rm)). Released under the [MIT License](LICENSE). The components below keep their own licences.

Virt Workbench uses [Electron](https://www.electronjs.org), [noVNC](https://novnc.com), [xterm.js](https://xtermjs.org), [React](https://react.dev), [Marked](https://marked.js.org) and [ws](https://github.com/websockets/ws). Their versions, licences and authors are listed in the app under **Help > About and credits**, and their full licences are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). That file also covers the small program from the [AppImage](https://appimage.org) project that starts the Linux version.

The app icon ([build/icon.png](build/icon.png)) was made by Harry Cox from two open-source icons, found through [Iconstack](https://iconstack.io). Both were resized, recoloured and joined together:

| Part | Original | From | Licence |
| --- | --- | --- | --- |
| Monitor | [computer-desktop](https://github.com/tailwindlabs/heroicons/blob/v2.2.0/optimized/24/solid/computer-desktop.svg) (solid) | [Heroicons](https://heroicons.com) by Tailwind Labs | MIT |
| Bench | [bench](https://pictogrammers.com/library/mdi/icon/bench/), also made thicker | [Material Design Icons](https://pictogrammers.com/library/mdi/) by Pictogrammers | Apache 2.0 |

The MIT License for Virt Workbench does not replace these licences. If you reuse the icon, keep both notices.

This project is not affiliated with or endorsed by Proxmox Server Solutions GmbH. Proxmox is a registered trademark of Proxmox Server Solutions GmbH.
