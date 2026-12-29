# Security

Virt Workbench handles sign-ins to servers, so security reports are very welcome.

## Report a problem

**Please don't report security problems in a public issue.** Report them privately:

1. Open the [Security page](https://github.com/fir35t0rm/virt-workbench/security) of this repository.
2. Select **Report a vulnerability**.

If you can't see that button, open an issue that only asks for a private way to get in touch. Don't include any details of the problem.

### What to include

- what someone could do with the problem
- the steps to make it happen, on a test server if you can
- the app version, your operating system and your Proxmox VE version

Leave out real passwords, sign-in tickets, two-factor codes and server addresses.

### What happens next

This is a small project run in spare time, so there is no guaranteed reply time. You will be told whether the problem is confirmed and when a fix is ready. Please keep the details private until then. You will be credited for the find, unless you would rather not be.

## Supported versions

Only the latest version gets security fixes.

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## What to report here

Examples of problems in this app:

- a password, code or sign-in ticket is saved to disk, logged or sent to the wrong place
- something is sent to a server before the app has verified its certificate or you have accepted the fingerprint
- a changed certificate is not noticed
- a server, guest name, note or console can run code in the app or on your computer
- a guest's notes can load something from the internet, or open anything without asking
- a VM gets text from your clipboard, or changes it, although you have not turned on **Share clipboard** for it or pasted into it
- a screen can do something that the app should not allow

Report these somewhere else:

- **Problems in Proxmox VE itself:** report them to Proxmox. This project is not affiliated with Proxmox.
- **Problems in Electron, noVNC or another component:** report them to that project. Tell us too if they affect this app.

## Known limits

- The app has had no independent security review.
- The code was written by AI and may contain mistakes that are easy to miss. [Read more](README.md#how-ai-was-used).
- The programs are not signed, so your system can't confirm who made them. Only use a copy from this repository, or build it yourself.
- Server addresses, realms and accepted fingerprints are saved on your computer without encryption. So is your user name, if you choose to have it remembered. **Remove from sidebar** deletes these for one server.
- The Windows portable version keeps those details in a folder beside it. Anyone who can change that folder could also change which certificates the app accepts, so don't keep it where other people can write to it.
- The app verifies certificates against its own built-in list of public certificate authorities, not your computer's list. For any other certificate, it relies on you to compare the fingerprint.
- Anyone with `VM.Audit` on a guest can read its notes in Proxmox VE, and the app shows them on screen. Don't keep passwords there.
- With **Share clipboard** on, a VM gets the text you last copied each time you go to its console, even if it is a password. Proxmox VE also offers that text to anyone else who has the VM's console open.
- **Paste into VM** and **Paste into container** send whatever is on your clipboard. In a command line, text with several lines runs as commands, so the app asks first, except when you press Ctrl+Shift+V in a container. It doesn't show you the text, because that could be a password.
- The app can do anything your Proxmox VE account allows. Use an account with only [the privileges it needs](README.md#permissions), not `root@pam`.

The [Security section of the README](README.md#security) explains how the app protects your sign-in and how to check a certificate.
