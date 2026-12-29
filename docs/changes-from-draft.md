# Changes since the concept draft

The [concept draft](concept-draft.md) is the original plan, version 0.13 of 23 December 2026. It is kept as it was written and is not edited. This page records what has been decided, added or left out since then. Where the two differ, this page applies.

*Made with AI: the decisions are Harry Cox's. Claude Opus 5.6, an AI model from Anthropic, wrote this page.*

**To add a change:** put a new row at the bottom of the right table, with the date. If a decision changes again, add another row and leave the old one, so that the history stays. When something in the last table is built, take it out of there.

The only thing added to the draft after it was finished is the line at the top that credits Claude Sonnet 5.6.

## Questions the draft left open

| Date | Question | Decision |
| --- | --- | --- |
| 24 Dec 2026 | What will the app be called? | Virt Workbench, with "for Proxmox Virtual Environment" as a separate line, because Proxmox does not allow its trademarks in product names |
| 24 Dec 2026 | Which open-source licence? | MIT |
| 24 Dec 2026 | Are TypeScript and React confirmed? | Yes, both |
| 24 Dec 2026 | Do containers need disk and option editing in the first release? | No. Container settings will be read-only in the first release. Consoles and power control work for both |
| 24 Dec 2026 | Which Windows version is used for testing? | Windows 11 |
| 28 Dec 2026 | Should users also create and delete snapshots? | Yes, if their account has `VM.Snapshot`. With only `VM.Snapshot.Rollback`, they can just revert. VMware Workstation Pro does all three |

## Changed from the draft

| Date | The draft said | Now | Why |
| --- | --- | --- | --- |
| 24 Dec 2026 | Test on CachyOS first, then Windows | Windows came first. CachyOS followed on the same day | Development is on a Windows PC |
| 24 Dec 2026 | A session starts with **Connect to server** | The app opens to an empty workspace and never forces a sign-in | VMware Workstation Pro works this way |
| 24 Dec 2026 | Validate host certificates | The same, but only against the app's own built-in list of authorities, not the computer's. For any other certificate, the user compares the fingerprint | This is how it was built. Using the computer's list as well could come later |
| 24 Dec 2026 | Show the node of each guest in the lists | The sidebar shows it only when a server has guests on more than one node | With one node, it says nothing new |
| 28 Dec 2026 | Settings open as a dialog window | They show in the guest's own tab, beside its screen. They can only be read for now | VMware Workstation Pro works this way |
| 28 Dec 2026 | Change options, CPU, memory, network adapters and the CD/DVD image, for VMs and containers | Built for VMs, in a settings window. Containers stay read-only. Tags, boot order, and adding or removing devices are not included yet | Starts with the changes that cannot lose data |
| 28 Dec 2026 | The first release leaves containers read-only, as decided on 24 Dec | Container settings can be changed too: memory, swap, processors, network with IP addresses, host name, DNS, options and notes | Requested once changing VMs worked. It uses the same window |
| 28 Dec 2026 | A backup made in the app follows the storage's own retention, which can delete older backups | The app always tells the server to keep older backups. If the storage has a limit and it is reached, the server refuses and says so | A button called "Back up now" should not delete anything |
| 28 Dec 2026 | Show guest names and notes as plain text | Names are still plain text. Notes show their Markdown and HTML layout, made from a short list of safe elements. Scripts, forms and pictures from the internet are left out, and links ask before they open | Container scripts leave notes in HTML, which nobody can read as plain text |

## Added since the draft

| Date | Added | Why |
| --- | --- | --- |
| 24 Dec 2026 | Ctrl+Alt+Enter for full screen, and Ctrl+Alt+Ins to send Ctrl+Alt+Del | Same keys as VMware Workstation Pro |
| 24 Dec 2026 | Status checks twice a second while a power action runs | A guest that was rebooting looked stopped |
| 24 Dec 2026 | A choice of 5 minutes to 4 hours for the automatic sign-out. The normal time is 30 minutes | The draft asks for a sign-out, but gives no time |
| 24 Dec 2026 | Light, dark and system appearance | User preference |
| 24 Dec 2026 | A sidebar that can be resized | Long guest names |
| 24 Dec 2026 | An app icon, made from two open-source icons | The first choice of icon could not be used as a logo |
| 24 Dec 2026 | Statements that the app was made with AI | Transparency |
| 24 Dec 2026 | Linux AppImage. Flatpak is left for later | Simpler to build and to run |
| 24 Dec 2026 | Windows installer and a portable version. The installer can install for one user or for everyone, and the uninstaller can also delete the user's settings | The draft mentions installers without details |
| 24 Dec 2026 | Only one copy of the app can be open | Two copies shared one settings folder. The second was slow to start, and each could overwrite the other's settings |
| 24 Dec 2026 | A packaged app stops if its sandbox is off | Linux can turn the sandbox off without saying so |
| 24 Dec 2026 | The portable version keeps its settings in a folder beside it, separate from the installed version | They should move with it, and not be left behind on other computers |
| 25 Dec 2026 | Six Linux libraries that the build tool adds to the AppImage are left out | The app does not use them, and two are under the GPL, which the draft says needs approval |
| 25 Dec 2026 | Credits for the program that starts the AppImage. One part of it, libfuse, is under the LGPL | Every AppImage has it. It runs separately, so the app stays under the MIT License |
| 28 Dec 2026 | A button that shows or hides the console view. While a running guest's settings show, its screen is dimmed and ignores the keyboard, the mouse and Ctrl+Alt+Ins | Same idea as VMware Workstation Pro. The guest cannot be used by accident |
| 28 Dec 2026 | Advice on the sign-in screen when someone enters `root` in the `pam` realm: use an account with only the privileges needed. It does not stop them signing in | That account has full control of the server, and the app needs only three privileges |
| 28 Dec 2026 | Servers the user chose to have remembered stay in the sidebar as disconnected, also after a restart. Expanding one opens its sign-in screen. **Remove from sidebar** forgets a server, its accepted certificate included | Going back to a server took too many steps, and a saved server could not be deleted |
| 28 Dec 2026 | The app's icon on the welcome screen | User preference |
| 28 Dec 2026 | After a save, the app says which changes wait for a restart, and that restarting from inside the VM is not enough | Proxmox VE keeps them until the VM is started again, which is easy to miss |
| 28 Dec 2026 | A container's new disk is included in backups unless the user turns that off | Proxmox VE leaves extra disks out of a container's backups by default, which is easy to miss |
| 28 Dec 2026 | Removing a disk takes two steps: detach it, which keeps its data, then delete it. The app does not detach the disk a guest starts from | A detached disk can be attached again. Proxmox VE takes a detached disk out of a VM's start order and does not put it back, so the VM would not start |
| 28 Dec 2026 | A warning that names the disks a backup leaves out | Proxmox VE leaves out a container's extra disks unless told otherwise, and says so only in the log |
| 29 Dec 2026 | Clipboard sharing with VMs, for text. The user turns it on for each VM, and the app asks first. A VM gets the text only when the user goes to its console | VMware Workstation Pro shares it in the same way, but has it on from the start. The draft wants it off until the user turns it on |
| 29 Dec 2026 | The clipboard choice belongs to the VM's own UUID, not just its number | Proxmox VE can give the number of a deleted VM to a new one, which should not get the clipboard |
| 29 Dec 2026 | **Paste into VM** types the text on the clipboard as key presses, and **Copy from VM** copies what is selected there | Sharing the clipboard needs a desktop and an agent in the VM. Typing also works with a text login |
| 29 Dec 2026 | **Copy from container** and **Paste into container** in the **Guest** menu, and a **Quick guide** in the **Help** menu | The keys for a container's terminal are not the usual ones, so people need to see them somewhere |
| 29 Dec 2026 | Ctrl+Shift+C and Ctrl+Shift+V also copy and paste in VMs. A preference gives the keys back to the VM | The same keys work in every console. VMware Workstation Pro passes them on to the VM |
| 29 Dec 2026 | Tags have the colours of the Proxmox VE web page, with those an administrator has chosen. The app works them out with its own code | People see the same colour in both places. The web page's code is under the AGPL, so none of it is used |
| 29 Dec 2026 | The names of the finished programs end with the system and processor, such as `Win-x64` and `Linux-x64` | People can tell which file they need, also if there are ARM versions later |
| 29 Dec 2026 | A disk can be detached once it is out of the boot order. Before, the app refused this for every disk the VM could start from | The boot order can now be changed in the app |

## Not considered in the draft

| Date | Subject | Where it stands |
| --- | --- | --- |
| 24 Dec 2026 | Proxmox VE clusters. The draft mentions them, but not how the app should behave | Not tested on a real cluster. Automated tests use a pretend two-node cluster. They cover the guest list, consoles, power actions, a guest that has moved and a node that is down |
| 24 Dec 2026 | Proxmox Datacenter Manager | Not tested, and not expected to work. It is a separate product |
| 24 Dec 2026 | macOS | Not tested. The app can only be run from the source code there, and nobody has tried it |

### Known and expected gaps with clusters

- If you connect to two nodes of the same cluster, every guest is listed twice.
- If the node you signed in to goes down, the connection is lost, even if other nodes are still running.
- After a guest moves to another node, its console is expected to close. **Reconnect** then works once the list has been refreshed, which happens every 5 seconds.

## In the draft, but not built yet

| Item | Draft section |
| --- | --- |
| SPICE consoles. Left for a later version on 29 Dec 2026, because copy and paste works without them | Console viewer selection |
| Move disks to another storage, and add or remove other devices | F6 to F8 |
| Restoring and deleting backups | An open question in the draft. The app does neither for now |
| Logs of tasks other than backups | F13. The app waits for them and shows errors, but not the log |
| Independent security review | Further security requirements |
| Export and import of VMs, and OpenID Connect sign-in | Planned for after the first release |
