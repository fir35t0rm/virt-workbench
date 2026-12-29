# <img src="build/icon.png" alt="" width="40" height="40" align="center"> Virt Workbench

**for Proxmox Virtual Environment**

Virt Workbench is a desktop app for working with the virtual machines (VMs) and containers on your Proxmox VE servers. It lists them in a sidebar and opens their consoles in tabs, so you don't need a browser window for each one. If you have used VMware Workstation Pro, the layout will feel familiar.

> **Early version (0.2.0).** You can use it for consoles and power control, but it is still being built and has had no independent security review. Try it on a test server first and USE IT AT YOUR OWN RISK.
>
> **Made with AI.** The code was written by Claude Opus 5.6, an AI model from Anthropic. [Read more](#how-ai-was-used).

![Virt Workbench with two servers in the sidebar and a Linux desktop open in a tab](docs/images/main-window.png)

*The servers and guests in these pictures are made up.*

## What it does

- Connects to several Proxmox VE servers at once
- Opens VM screens and container terminals in tabs
- Starts, shuts down, stops and reboots guests (VMs and containers)
- Takes snapshots, and goes back to them
- Backs up guests, and lists their backups
- Keeps the list of guests and their status up to date, with a filter to find one quickly
- Shows a guest's settings, whether it is on or off
- Goes full screen, and sends Ctrl+Alt+Del to a VM
- Copies and pastes text between your computer and your guests. Copying from a VM needs some setup
- Signs in with your Proxmox VE user name and password, including accounts from a directory such as Active Directory
- Supports authenticator app codes and recovery keys
- Signs you out when you stop using it
- Has light and dark modes

**Not available yet:** SPICE consoles, moving disks to another storage, and restoring backups. Security keys (WebAuthn) and single sign-on (OpenID Connect) are not supported. PVE Cluster Environments and Proxmox Datacenter Manager platforms have not been tested. 

## What you need

- A Proxmox VE server that your computer can reach, usually on port 8006. The app is developed against version 9.3.
- An account on that server with [the right permissions](#permissions).
- A computer that meets these requirements:

| System | Version | Tested on |
| --- | --- | --- |
| Windows | Windows 10 or 11, 64-bit | Windows 11 |
| Linux | A current 64-bit version of a major distribution, such as Ubuntu, Fedora, Debian or Arch | CachyOS with KDE Plasma 6.8 |
| macOS | macOS 13 (Ventura) or later | Not tested yet. You can only [run it from the source code](#build-it-yourself) |

Allow about 400 MB of disk space for the app.

## Install

> **There is no download yet.** The first release is still being prepared, and will appear on the [Releases page](https://github.com/fir35t0rm/virt-workbench/releases). Until then, [make the program yourself](#build-it-yourself). You get the same files, so the steps below work for those too.

Choose one file:

| File | For |
| --- | --- |
| `Virt-Workbench-Setup-0.2.0-Win-x64.exe` | Windows, installed like other programs |
| `Virt-Workbench-Portable-0.2.0-Win-x64.exe` | Windows, without installing |
| `Virt-Workbench-0.2.0-Linux-x64.AppImage` | Linux |

The end of each name says which system and processor it is for. `x64` means 64-bit Intel and AMD processors, which most computers have. There is no version for ARM (`arm64`) processors yet. If you aren't sure which Windows file to use, take the installer.

The Windows programs are not signed, so Windows may show **Windows protected your PC**. If you got the file from this repository or built it yourself, select **More info**, then **Run anyway**.

### Windows installer

1. Open `Virt-Workbench-Setup-0.2.0-Win-x64.exe`.
2. Select **Next** on the welcome page. Then read the licence and select **I Agree**.
3. Choose who to install it for. If you choose only yourself, you don't need an administrator.
4. Choose the folder and select **Install**. If you are installing for everyone, Windows asks for an administrator at this point.
5. When it has finished, open **Virt Workbench** from its folder in the Start menu.

To remove it, go to **Settings > Apps > Installed apps**. You can also right-click it in the Start menu and select **Uninstall**. The installer adds an uninstall shortcut too, but Windows 11 may not show it.

### Windows portable version

Put `Virt-Workbench-Portable-0.2.0-Win-x64.exe` in any folder and open it. It unpacks itself each time, so it takes longer to start than the installed version.

It keeps its settings beside it, in a folder called `Virt-Workbench-Portable-Data`. To move it to another place or computer, move both. The folder holds your server addresses, accepted certificates and any remembered user names, but never passwords. Look after it as you would the servers' details.

To remove it, delete the file and the folder.

### Linux AppImage

1. Open a terminal in the folder that holds the file.
2. Allow the file to run, then open it:

   ```bash
   chmod +x Virt-Workbench-0.2.0-Linux-x64.AppImage
   ./Virt-Workbench-0.2.0-Linux-x64.AppImage
   ```

An AppImage does not add itself to your app menu. To remove it, delete the file. If it doesn't start, see [If something goes wrong](#if-something-goes-wrong).

### Update

The app doesn't update itself. Close it first, then:

- **Windows installer:** open the new installer. It replaces the old version and keeps your settings.
- **Windows portable version:** put the new file in the same folder as `Virt-Workbench-Portable-Data`, and delete the old file.
- **Linux AppImage:** delete the old file and use the new one. Allow the new one to run, as in the steps above.

### Open it once

Only one copy of the app can be open at a time. If you open it again, you go back to the window you already have. On some Linux desktops, that window is highlighted in the taskbar instead. You can connect to several servers in that window. The installed and portable versions count as separate apps.

### Your settings

The installed version and the AppImage keep their settings in your user account, so they stay when you update or remove the app. To clear them, close the app and delete this folder:

- Windows: `%APPDATA%\Virt Workbench`
- Linux: `~/.config/Virt Workbench`

The Windows portable version uses its own `Virt-Workbench-Portable-Data` folder instead. If it can't save there, such as on a read-only drive, it uses the Windows folder above.

## Build it yourself

You can use the source code in two ways. Both start with the same steps.

- **[Run it](#run-it-from-the-source-code)** straight from the source code. This is the quickest way to try the app.
- **[Make a program](#make-a-program)** that you can install, or copy to another computer.

### Get ready

1. **Install [Node.js](https://nodejs.org), version 22.18 or later.** On Linux, the version that comes with your distribution may be too old. Check yours with `node --version`.
2. **Get the source code** in one of these ways:
   - On GitHub, select **Code > Download ZIP**. Then unzip the file.
   - With Git 2.42 or later:

     ```bash
     git clone https://github.com/fir35t0rm/virt-workbench.git
     ```

3. **Open a terminal in the project folder.** That is the folder with `package.json` in it. On Windows, use **Command Prompt**: open the folder in File Explorer, type `cmd` in the address bar and press Enter. PowerShell normally [refuses to run npm](#if-something-goes-wrong).
4. **Download the parts that the app is made from:**

   ```bash
   npm install
   ```

   It may show warnings about a deprecated package and about install scripts. You can ignore both.

On Linux and macOS, don't use `sudo` for any of these commands. It isn't needed, and it can stop later builds from working.

### Run it from the source code

```bash
npm start
```

This builds the app and opens it. The first time, it also downloads Electron, which can take a few minutes. Leave the terminal open while you use the app.

It works the same way on Windows, Linux and macOS, but nobody has tested it on macOS. Allow about 1 GB of disk space.

It shares its settings with the installed version and the AppImage. If one of those is already open, close it first. Otherwise you only go back to that window.

### Make a program

Build on the same kind of system that the program is for. You can't make the Windows files on Linux, or the other way round. Allow about 2 GB of disk space.

| System | Command | Makes |
| --- | --- | --- |
| Windows | `npm run dist` | `Virt-Workbench-Setup-0.2.0-Win-x64.exe` and `Virt-Workbench-Portable-0.2.0-Win-x64.exe` |
| Linux | `npm run dist:linux` | `Virt-Workbench-0.2.0-Linux-x64.AppImage` |
| macOS | Not set up yet | [Run it from the source code](#run-it-from-the-source-code) instead |

When the command has finished, the files are in the `release` folder. Follow the steps under [Install](#install) to use them. You don't need anything else in that folder.

Before you build again, close the installer and any copy of the app that you opened from the `release` folder. New files replace old ones with the same name.

To use your own icon, replace `build/icon.png` with a picture of 512 by 512 pixels before you build.

### Get a newer version of the source code

If you used Git, run these in the project folder. If you downloaded a ZIP file, download it again and start from step 3.

```bash
git pull
npm install
```

Then run the app or make the program again.

## Use it

### Connect to a server

1. Select **Connect to a server**.
2. Enter the server's address, such as `pve.example.local`. Add the port if it is not 8006.
3. If the app can't verify the server's certificate, it shows the fingerprint. [Compare it with the server's](#check-a-certificate), then select **Accept and remember**.
4. Enter your user name without the realm, so `jsmith` and not `jsmith@pve`. Enter your password and choose your realm. If you enter `root` in the `pam` realm, the app suggests using an account with [only the privileges you need](#permissions). You can still sign in.
5. To keep the server in the sidebar for next time, tick **Remember this server and my user name**. Your password is never saved.
6. Select **Sign in**. If your account uses two-factor authentication, enter your code when asked.

To add another server, choose **File > Connect to server**.

![The certificate check, which shows the server's fingerprint](docs/images/check-certificate.png)

### Work with guests

- **Open a console:** select a running guest in the sidebar. Each guest opens in its own tab.
- **Find a guest:** type part of its name, ID or a tag in the box at the top of the sidebar. Press Esc to clear it.
- **Sort the guests:** choose ID, name, status or type at the top of the sidebar. The app remembers your choice.
- **Resize the sidebar:** drag its edge. Double-click the edge to go back to the normal width.
- **Start, shut down, stop or reboot:** right-click the guest in the sidebar. For the guest in the open tab, you can also use the toolbar or the **Guest** menu. **Shut down** asks the guest to close cleanly. **Stop** cuts the power, so unsaved work may be lost.
- **See a guest's settings:** select a guest that is off, and its tab shows them. For a running guest, select **Show or hide console view** in the toolbar, or **View > Console view**. You see its settings beside a dimmed picture of its screen, which ignores your keyboard and mouse. Select **Show console** to go back.
- **Change a guest's settings:** right-click the guest and select **Settings**, or select **Change settings** beside its devices. You can change its memory, processors, network, tags, options and notes. You can also change a VM's CD/DVD image and boot order, and a container's swap, IP addresses, host name and DNS. Nothing is sent until you select **Save**. Some changes to a running guest wait until it next starts, and the app says which. Others apply at once, such as a running container's memory and addresses.
- **Start a VM from a CD image:** open **Settings** and choose the image under the CD/DVD drive. Then open **Boot order**, tick the drive and move it to the top. The new order counts from when the VM next starts. Shut it down and start it, because restarting from inside the VM is not enough.
- **Tag a guest:** open **Settings**, then **Options**, and enter tags separated by spaces. They show in the sidebar, in the same colours as on the Proxmox VE web page. An administrator can choose those colours, and limit which tags you may use.
- **Enlarge a disk:** open **Settings**, select the disk and enter its new size. A disk can't be made smaller again. A container can use the new space straight away. For a VM, also enlarge the partition in its own operating system.
- **Add a disk:** open **Settings** and select **Add disk**. Choose a storage and a size. For a container, also enter the folder where the disk appears. Backups include a container's new disk unless you untick that.
- **Remove a disk:** this takes two steps. In **Settings**, select the disk and then **Detach this disk**. The guest loses it, but its data stays on the storage as an unused disk. From there, you can select **Attach it again**, or **Delete it for good**. The app asks you to confirm both detaching and deleting. Only a backup can bring back a deleted disk. The app doesn't detach a container's root disk, or a VM's disk while it is in the boot order. And disks can't be moved to another storage yet.
- **Read a guest's notes:** they are below its devices, with their Markdown or HTML layout. Pictures from the internet are not loaded, so you see their description instead. A link shows its full address and asks before it opens in your browser.
- **Take a snapshot:** right-click the guest and select **Snapshots**, or use the camera button in the toolbar. Then select **Take snapshot**. For a running VM, you can include its memory, so that reverting carries on from that moment.
- **Revert to a snapshot:** open **Snapshots**, select one and then **Revert to this**. The guest's disks and settings go back, and everything since then is lost. Only its notes stay as they are. A running guest is cut off without shutting down. If the snapshot has no memory, choose whether the guest starts again afterwards.
- **Delete a snapshot:** open **Snapshots**, select one and then **Delete**. The guest and its other snapshots stay as they are. Snapshots are on the same storage as the guest, so they don't replace backups.
- **Back up a guest:** right-click it and select **Backups**, or use the box button in the toolbar. Select **Back up now**, then choose a storage and a mode. **Snapshot** keeps the guest running. **Stop** shuts it down first and starts it again. The app shows the server's log, and warns you about disks that are left out. You can close the window while a backup runs.
- **See a guest's backups:** open **Backups** and select one for its size, storage and notes. The app doesn't restore or delete backups. Use the Proxmox VE web page for that.
- **Close a tab:** this closes only the console. The guest keeps running.
- **Disconnect from a server:** right-click its name in the sidebar, or use the **File** menu. A server you chose to have remembered stays in the sidebar as disconnected, and is still there when you next open the app. Select it to sign in again. The app doesn't contact it until you do.
- **Remove a server from the sidebar:** right-click its name and select **Remove from sidebar**. The app forgets its address, your user name and the certificate you accepted. Nothing changes on the server.

![The right-click menu of a guest: Open console, Start, Shut down, Stop and Reboot](docs/images/guest-menu.png)

The settings of a running VM, with its screen dimmed:

![A VM's memory, processors, disks, network and notes, beside a dimmed picture of its desktop](docs/images/settings.png)

Containers open as a text terminal:

![A container's terminal open in a tab](docs/images/container.png)

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Alt+Enter | Enter or leave full screen |
| Ctrl+Alt+Ins | Send Ctrl+Alt+Del to the VM |
| Ctrl+Shift+C | Copy the selected text from a container or VM |
| Ctrl+Shift+V | Paste into a container or VM |

These are also in the app, under **Help > Quick guide**.

### Copy and paste with a container

Select text with the mouse and press Ctrl+Shift+C, or select **Guest > Copy from container**. To paste, press Ctrl+Shift+V, or select **Guest > Paste into container**. Only the menu asks before it pastes.

- Without Shift, Ctrl+C goes to the container and stops the program that is running.
- Some programs, such as `htop`, use the mouse themselves. Hold Shift while you select text in those.

### Copy and paste with a VM

Use the same keys as for a container: Ctrl+Shift+C to copy and Ctrl+Shift+V to paste. Both are for text only. Pasting works straight away, but copying needs **Share clipboard**, which is explained below.

Some programs in a VM use these keys themselves, such as web browsers and terminals. To let the VM have them, go to **File > Preferences** and turn off **Copy and paste in VMs with Ctrl+Shift+C and Ctrl+Shift+V**. You can still use the **Guest** menu.

**Paste into VM** types the text on your clipboard into the VM, key by key. It needs nothing in the VM, so it also works with a text login. Click where the text should go first. The app asks before it types more than one line, or if you use the menu.

- It can type up to 5,000 characters, at about 30 a second. **Stop pasting** ends it early.
- It types what a US keyboard can, so the VM must use a US keyboard layout. The app tells you if the text has other characters, such as curly quotes or accented letters.
- In a command line, each new line in the text runs a command, as if you pressed Enter.
- An editor that indents or closes brackets by itself does that with typed text too.

**Share clipboard** copies in both directions, but you need to set the VM up. It is off until you turn it on. The VM needs a graphical desktop, so it doesn't work with a server that shows only a text login. Set the VM up once:

1. Install the SPICE agent in the VM. On Debian and Ubuntu, run `sudo apt install spice-vdagent`. On Windows, install the [SPICE guest tools](https://www.spice-space.org/download.html).
2. In the app, right-click the VM and select **Settings**, then **Display**. Tick **Let consoles share their clipboard with this VM** and save.
3. Shut the VM down and start it again. Restarting from inside the VM is not enough.
4. Open its console, then select **Guest > Share clipboard** and confirm.

After that, the VM gets the text you last copied when you go to its console. Text that you copy in the VM goes to your computer. "Clipboard shared" shows above the screen while this is on.

On most Linux desktops, selecting text is enough. It then replaces what is on your computer's clipboard, even if you don't copy it. The VM doesn't tell the app which of the two you did.

**Only turn this on for a VM you trust.** The VM gets whatever text you last copied, even if it is a password. Anyone else who has the VM's console open at the same time can get it too.

To copy without using the VM's own keys or menus, select the text in the VM, then press Ctrl+Shift+C or select **Guest > Copy from VM**. This presses Ctrl+Insert in the VM, which most programs treat as copy. In a terminal, unlike Ctrl+C, it doesn't stop the program that is running. The keys go to whatever has the focus in the VM, so select the text last. If no text arrives, use the program's own copy command.

While the clipboard is shared, the menu also asks only when the text has more than one line.

The app remembers your choice for each VM. To stop sharing, select **Guest > Share clipboard** again. The app doesn't share texts over 512 KB, and tells you when that happens.

### Automatic sign-out

The app signs out after 30 minutes without keyboard or mouse input. To choose from 5 minutes to 4 hours, go to **File > Preferences**. Your guests keep running.

### Light and dark mode

The app starts with the same mode as your computer. To always use one, go to **File > Preferences** and change **Appearance** to **Light** or **Dark**.

## Permissions

The app can only do what your Proxmox VE account allows. Your account needs these privileges on each guest:

| Privilege | Lets you |
| --- | --- |
| `VM.Audit` | See the guest in the list, and its settings and notes |
| `VM.Console` | Open its console |
| `VM.PowerMgmt` | Start, shut down, stop and reboot it |

To change a guest's settings, it also needs the ones for the parts you want to change:

| Privilege | Lets you change |
| --- | --- |
| `VM.Config.Memory` | Memory, and a container's swap |
| `VM.Config.CPU` | Processors |
| `VM.Config.Disk` | Disks, and a VM's boot order. To add, enlarge or delete one, it also needs `Datastore.AllocateSpace` on their storage |
| `VM.Config.CDROM` | A VM's CD/DVD image. To see ISO images, it also needs `Datastore.Audit` on their storage |
| `VM.Config.Network` | Network adapters, and a container's host name and DNS. For an adapter, it also needs `SDN.Use` on the bridge, such as `/sdn/zones/localnetwork/vmbr0` |
| `VM.Config.HWType` | A VM's display, which has the setting for copy and paste. In Proxmox VE, it also covers other hardware options, such as the machine type |
| `VM.Config.Options` | Start at boot, protection and notes, and a VM's name, operating system and guest agent |

To use snapshots and backups, it needs these:

| Privilege | Lets you |
| --- | --- |
| `VM.Backup` | Back up the guest, and see its backups. It also needs `Datastore.AllocateSpace` on the storage for backups |
| `VM.Snapshot.Rollback` | Revert to a snapshot. If that starts or stops the guest, it also needs `VM.PowerMgmt` |
| `VM.Snapshot` | Take and delete snapshots, change their notes, and revert |

An administrator can create roles with only these privileges and give them to a user. Run these examples as root on a Proxmox VE node.

To let `jsmith@pve` use guest 101, but not change its settings:

```bash
pveum role add VirtWorkbenchUser -privs "VM.Audit VM.Console VM.PowerMgmt"
pveum acl modify /vms/101 --users jsmith@pve --roles VirtWorkbenchUser
```

To let them change the settings of guest 102 too, with ISO images from the storage `local`, disks on `local-lvm` and the bridge `vmbr0`:

```bash
pveum role add VirtWorkbenchEdit -privs "VM.Audit VM.Console VM.PowerMgmt VM.Config.Memory VM.Config.CPU VM.Config.Disk VM.Config.CDROM VM.Config.Network VM.Config.HWType VM.Config.Options"
pveum role add VirtWorkbenchISO -privs "Datastore.Audit"
pveum role add VirtWorkbenchDisk -privs "Datastore.AllocateSpace"
pveum role add VirtWorkbenchNet -privs "SDN.Use"
pveum acl modify /vms/102 --users jsmith@pve --roles VirtWorkbenchEdit
pveum acl modify /storage/local --users jsmith@pve --roles VirtWorkbenchISO
pveum acl modify /storage/local-lvm --users jsmith@pve --roles VirtWorkbenchDisk
pveum acl modify /sdn/zones/localnetwork/vmbr0 --users jsmith@pve --roles VirtWorkbenchNet
```

A role given on one guest replaces the ones the user has from higher up, such as on `/vms`. That is why the second role repeats the first three privileges.

Proxmox VE has no limit on how much of a storage one user can fill. Leave out `VirtWorkbenchDisk` and `VM.Config.Disk` for people who don't need to change disks. With both, a user can also delete the disks of guests they may change.

Avoid using `root@pam` for everyday work.

## Security

- Passwords, codes and sign-in tickets are never saved to disk.
- The app does save server addresses, the realm you last used, accepted fingerprints and your preferences. It saves your user name only if you tick **Remember this server and my user name**. It also saves which VMs you share your clipboard with. **Remove from sidebar** deletes everything it has saved about that server.
- A VM can't reach your computer's clipboard until you turn on **Share clipboard** for it and confirm. It then gets text only when you go to its console. **Paste into VM** and **Paste into container** send the text once, after you confirm or press Ctrl+Shift+V.
- It sends nothing to a server until it has verified the certificate or you have accepted its fingerprint. It warns you if an accepted certificate changes later.
- It verifies certificates against its own built-in list of public certificate authorities, not your computer's list. If your organisation runs its own authority, you will be asked to check the fingerprint, even if your web browser accepts the certificate.

### Check a certificate

Many Proxmox VE servers use a certificate that the app can't verify. To check that you have reached the right server:

1. Open the Proxmox VE web page, from a computer and network you trust.
2. Select the node, then **System > Certificates**.
3. Find `pveproxy-ssl.pem`, or `pve-ssl.pem` if the first is not listed.
4. Compare its fingerprint with the one in the app. Accept it only if they match exactly.

## If something goes wrong

| Problem | What to try |
| --- | --- |
| The server cannot be reached | Check the address and port, and any VPN or firewall. Try the IP address instead of the name. |
| No guests are listed | Ask your administrator for `VM.Audit` on the guests you need. |
| A power button is greyed out | Point to it to see the reason. |
| The console is black | The guest's display may be asleep. Select the console and press a key. |
| Windows: "npm.ps1 cannot be loaded because running scripts is disabled" | PowerShell blocks scripts unless you change its settings. Use Command Prompt instead, or type `npm.cmd` in place of `npm`. |
| "npm" is not recognised or not found | Install [Node.js](https://nodejs.org), then open a new terminal. |
| Building stops with `Unknown file extension ".ts"` | Your Node.js is too old. Install version 22.18 or later. |
| Linux: the AppImage mentions FUSE | Install your distribution's `fuse3` package. Or start the file with `--appimage-extract-and-run` after its name. |
| Linux: the app says it cannot start safely | Your system is blocking the sandbox that protects your computer. Ubuntu 24.04 and later do this by default. Ask whoever manages the computer to allow "unprivileged user namespaces" for the app. |
| The app says the certificate has changed | It may have been renewed. Check with whoever runs the server before you accept it. |

## For developers

The app is built with Electron, TypeScript and React.

```bash
npm run typecheck
npm test
npm run test:ui
```

These tests use a mock server, so you don't need a real one. They do need `openssl`, which comes with Git for Windows and most Linux systems.

`npm run screenshots` takes the pictures on this page again, also from mock servers. Port 8006 must be free on your computer.

There is also a view-only test for real servers. The steps are in [`tests/live/test-servers.example.yaml`](tests/live/test-servers.example.yaml). Your copy of that file holds real passwords, so keep it outside this folder and never upload it.

| Folder | Holds |
| --- | --- |
| `src/main` | Certificate checks, sign-in, API calls and console connections |
| `src/preload` | The small set of functions the screens may call |
| `src/renderer` | The screens, which run sandboxed |
| `tests` | Automated tests and the real-server test |
| `scripts` | Writes the third-party notices. Run `npm run notices` after changing a component |
| `docs` | The original [concept draft](docs/concept-draft.md), and the [changes since then](docs/changes-from-draft.md) |

## How AI was used

- **Harry Cox** came up with the idea, made the design decisions and tested the app on real Proxmox VE servers.
- **Claude Sonnet 5.6** was used to discuss the idea and develop it into the [concept draft](docs/concept-draft.md).
- **Claude Opus 5.6**, working through Claude Code, wrote the code, the automated tests and this page, and made the pictures.

AI-written code can contain mistakes that are easy to miss. Look through the code before you rely on it, and please report anything that looks wrong.

## Licence and credits

© 2026 Harry Cox ([fir35t0rm](https://github.com/fir35t0rm)). Released under the [MIT License](LICENSE): you may use, change and share the code if you keep the copyright and licence notice. The components below keep their own licences.

Virt Workbench uses [Electron](https://www.electronjs.org), [noVNC](https://novnc.com), [xterm.js](https://xtermjs.org), [React](https://react.dev), [Marked](https://marked.js.org) and [ws](https://github.com/websockets/ws). Their versions, licences and authors are listed in the app under **Help > About and credits**, and their full licences are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). That file also covers the small program from the [AppImage](https://appimage.org) project that starts the Linux version.

The app icon ([build/icon.png](build/icon.png)) was made by Harry Cox from two open-source icons, found through [Iconstack](https://iconstack.io). Both were resized, recoloured and joined together:

| Part | Original | From | Licence |
| --- | --- | --- | --- |
| Monitor | [computer-desktop](https://github.com/tailwindlabs/heroicons/blob/v2.2.0/optimized/24/solid/computer-desktop.svg) (solid) | [Heroicons](https://heroicons.com) by Tailwind Labs | MIT |
| Bench | [bench](https://pictogrammers.com/library/mdi/icon/bench/), also made thicker | [Material Design Icons](https://pictogrammers.com/library/mdi/) by Pictogrammers | Apache 2.0 |

The MIT License for Virt Workbench does not replace these licences. If you reuse the icon, keep both notices.

This project is not affiliated with or endorsed by Proxmox Server Solutions GmbH. Proxmox is a registered trademark of Proxmox Server Solutions GmbH.
