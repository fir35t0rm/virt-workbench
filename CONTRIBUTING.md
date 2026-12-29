# Contributing to Virt Workbench

Thank you for helping. Bug reports, ideas, documentation fixes and code are all welcome.

**Found a security problem?** Don't open an issue. Follow [SECURITY.md](SECURITY.md) instead.

## Report a bug

Open an issue and include:

- what you did, what you expected and what happened
- the app version, from **Help > About and credits**
- your operating system and Proxmox VE version
- whether the guest is a VM or a container

Before you post, remove passwords, server addresses, user names and certificate fingerprints from your text and pictures. Check what is showing in the console too.

## Suggest a feature

Check the [concept draft](docs/concept-draft.md) and the [changes since then](docs/changes-from-draft.md) first, because it may already be planned. Then open an issue that describes what you are trying to do. VMware Workstation Pro is the guide for how the app should behave, so say if it does the same thing there.

For anything bigger than a small fix, please open an issue before you write the code. That way you won't spend time on something that doesn't fit.

## Set up the project

You need [Node.js](https://nodejs.org) 22.18 or later, Git and `openssl`. Git for Windows and most Linux systems include `openssl`.

```bash
git clone https://github.com/fir35t0rm/virt-workbench.git
cd virt-workbench
git switch develop
npm install
npm start
```

New work goes on the `develop` branch. `main` holds the last release.

The repository uses Git's SHA-256 format, so you need Git 2.42 or later. On Windows, run these in Command Prompt or Git Bash, because PowerShell normally [refuses to run npm](README.md#troubleshooting).

## Test your change

```bash
npm run typecheck
npm test
npm run test:ui
```

All three must pass. They use a mock server, so you don't need a real one. Add or update a test when you change how something works.

`npm run screenshots` takes the README's pictures again, also from mock servers. Port 8006 must be free on your computer.

If you change how the app is packaged, also run these. On Linux, use `npm run dist:linux` instead of `npm run dist`.

```bash
npm run dist
node tests/packaged.ts
```

### Testing with a real server

`npm run test:live` signs in to a real server and opens a console. It does not start, stop or change guests. The steps are in [`tests/live/test-servers.example.yaml`](tests/live/test-servers.example.yaml).

`npm run test:live:edit -- <server> <guest>` does change a real guest: its notes, memory, start at boot, and a VM's CD/DVD image or a container's swap. It then puts them back. Use it only on a guest made for testing, with its owner's agreement.

`npm run test:live:power -- <server> <guests>` starts guests that are off, checks their consoles and shuts them down again. It never forces one to stop. This also needs the owner's agreement.

`npm run test:live:snapshots -- <server> <guests>` takes snapshots of guests, reverts to them and deletes them. Anything that happens in a guest in between is lost, so use it only on guests made for testing.

`npm run test:live:backups -- <server> <storage> <guests>` makes a backup of each guest and leaves it on the storage. It never deletes one. Add `suspend` or `stop` at the end to try those modes, which interrupt the guest.

`npm run test:live:network -- <server> <guests>` changes a VM's VLAN, or a container's host name and DNS, and then puts them back. The VM is cut off for a moment.

- Use a server that you own or have permission to test on, and an account with only [the privileges the app needs](README.md#permissions).
- **Never commit `test-servers.yaml`.** It holds real passwords. Keep it outside the project folder. If it is ever pushed, change those passwords straight away.

## Rules for code

- **Protect secrets.** Passwords, codes and sign-in tickets must never be written to disk, logged or shown in an error message. The session ticket stays in the main process (`src/main`). A screen only gets the password for the VM console it is opening.
- **Check the certificate first.** Send nothing to a server until the app has verified its certificate or the user has accepted its fingerprint.
- **Keep the screens locked down.** Don't loosen the sandbox, context isolation or content security policy. Only add to `src/preload` what a screen really needs.
- **Treat text from the server as plain text.** Guest names and messages must never be used as HTML. Notes are the one exception, because Proxmox VE lets them hold Markdown and HTML. `src/renderer/Notes.tsx` makes its own elements from a short list, and never puts HTML from the server into the page. Keep it that way.
- **Leave the concept draft as it is.** It is the original plan. If your change differs from it or adds to it, add a row to [the list of changes](docs/changes-from-draft.md).
- **Keep changes small.** One fix or feature for each pull request makes it easier to review.

## Adding a component or picture

Ask in an issue before you add a package. The app is under the MIT License, so each component's licence has to work with it. GPL and other copyleft components need approval first.

If it is approved:

1. Give its exact version in `package.json`.
2. Add it to `scripts/notices.ts` if it ships with the app.
3. Run `npm run notices` and commit the updated `THIRD-PARTY-NOTICES.txt`.

The `overrides` in `package.json` make electron-builder use newer versions of three packages, because the ones it asks for have known security problems. Only the build uses them, not the app. When you update electron-builder, check with `npm audit` whether they are still needed. They would stop npm from compiling native add-ons, which this project does not have.

For icons and pictures, say where they came from and which licence they use. Don't use the Proxmox logo.

## Using AI

This app was [made with AI](README.md#how-ai-was-used), and you may use it too. In your pull request, say which tool you used and what for. Read, understand and test the code yourself before you send it.

## Send a pull request

1. Fork the repository and create a branch.
2. Make your change and run the tests.
3. Open a pull request that says what changed, why, and how you tested it. Add a picture if the change can be seen.

By sending a pull request, you confirm that you have the right to share the work, and you agree to release it under the [MIT License](LICENSE).
