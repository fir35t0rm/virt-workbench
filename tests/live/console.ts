/**
 * Drives the built app against real hosts, all in one window, and opens their
 * consoles in tabs. View only: it never clicks or types in a console and
 * changes nothing on a host.
 *
 *   npm run test:live                            every server in the file
 *   npm run test:live -- lab                     one server
 *   npm run test:live -- lab 101 102 other 205   chosen servers and guests
 *
 * Servers come from ../virt-workbench-testing/test-servers.yaml, beside the project
 * folder. See test-servers.example.yaml. Pictures are saved there too.
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import { formatAddress, parseHostAddress } from '../../src/main/address.ts';
import { pickServer, readServers, TESTING_FOLDER, type TestServer } from './servers.ts';

const CODE_WAIT_MS = 90_000;

/** Names start a server. The numbers after a name replace its guests from the file. */
function chooseServers(args: string[]): TestServer[] {
  const known = readServers();
  if (args.length === 0) return known;
  const chosen: { server: TestServer; vmids: number[] }[] = [];
  for (const arg of args) {
    if (!/^\d+$/.test(arg)) chosen.push({ server: pickServer(known, arg), vmids: [] });
    else if (chosen.length > 0) chosen.at(-1)!.vmids.push(Number(arg));
    else throw new Error('Give the server name before the guest IDs.');
  }
  return chosen.map(({ server, vmids }) => (vmids.length ? { ...server, vmids } : server));
}

/** Connects and signs in through the screens. Returns the address the app now lists. */
async function connect(page: Page, server: TestServer): Promise<string> {
  const add = page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' });
  await add.click();
  const alert = page.locator('.card [role=alert]');
  const signInForm = page.locator('input[name=password]');
  const fingerprint = page.locator('.card dd.mono').first();

  let address = '';
  for (const host of server.hosts) {
    await page.fill('input[name=host]', host);
    await page.locator('.card button[type=submit]').click();
    await signInForm.or(fingerprint).or(alert).first().waitFor();
    if (await alert.isVisible()) {
      console.log(`  ${host}: ${await alert.textContent()}`);
      continue;
    }
    console.log(`  ${host}: reached`);
    address = formatAddress(parseHostAddress(host));
    break;
  }
  if (!address) throw new Error('No address of this server could be reached.');

  if (await fingerprint.isVisible()) {
    const shown = await fingerprint.textContent();
    if (shown !== server.fingerprint) {
      throw new Error(
        `The certificate does not match test-servers.yaml, so nothing was sent. It shows ${shown}`,
      );
    }
    console.log('  Certificate matches the fingerprint in the file.');
    await page.getByRole('button', { name: 'Accept and remember' }).click();
  }

  await signInForm.waitFor();
  const realms = await page
    .locator('select[name=realm] option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  // Realm IDs are case-sensitive, so use the server's own spelling.
  const alike = realms.filter((id) => id.toLowerCase() === server.realm.toLowerCase());
  const realm = alike.includes(server.realm) ? server.realm : alike[0];
  if (!realm || (alike.length > 1 && realm !== server.realm)) {
    throw new Error(`There is no realm "${server.realm}". It has: ${realms.join(', ')}.`);
  }
  await page.fill('input[name=username]', server.username);
  await signInForm.fill(server.password);
  await page.selectOption('select[name=realm]', realm);
  await page.locator('.card button[type=submit]').click();

  const guests = page.locator(`[data-server="${address}"] [data-vmid]`);
  const code = page.locator('input[name=code]');
  await guests.first().or(code).or(alert).first().waitFor();
  if (await code.isVisible()) {
    // Typed by a person, so that no code or secret passes through this test.
    console.log(`  Waiting ${CODE_WAIT_MS / 1000} seconds for you to type the code in the app window.`);
    await guests.first().or(alert).first().waitFor({ timeout: CODE_WAIT_MS });
  }
  // One attempt only: repeated failures can lock a directory account.
  if (await alert.isVisible()) throw new Error(`Sign-in failed: ${await alert.textContent()}`);
  console.log(`  Signed in to realm ${realm}. Guests listed: ${await guests.count()}`);
  return address;
}

const servers = chooseServers(process.argv.slice(2));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-live-'));
const output = path.join(TESTING_FOLDER, 'test-results');
fs.mkdirSync(output, { recursive: true });

const app = await _electron.launch({
  executablePath: electronPath as unknown as string,
  args: ['.', `--user-data-dir=${profile}`],
  timeout: 20_000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('console', (message) => console.log(`[page ${message.type()}] ${message.text()}`));
  page.on('pageerror', (error) => console.log(`[page error] ${error.message}`));

  const opened: { label: string; id: string }[] = [];
  let failures = 0;
  for (const server of servers) {
    console.log(`${server.name}`);
    let address: string;
    try {
      address = await connect(page, server);
    } catch (error) {
      failures++;
      console.log(`  FAILED: ${(error as Error).message.split('\n')[0]}`);
      // Close the dialog, ready for the next server.
      if (await page.locator('dialog.card').isVisible()) await page.keyboard.press('Escape');
      continue;
    }

    for (const vmid of server.vmids) {
      const guest = page.locator(`[data-server="${address}"] [data-vmid="${vmid}"]`);
      if ((await guest.count()) === 0) {
        console.log(`  ${vmid}: FAILED. Not listed: it may not exist, or need VM.Audit.`);
        failures++;
        continue;
      }
      const started = Date.now();
      await guest.click();
      const id = `${address}/${vmid}`;
      const panel = page.locator(`[id="panel-${id}"]`);
      const connected = panel.locator('[data-state=connected]');
      const reason = panel.locator('.empty p');
      await connected.or(reason).first().waitFor();
      if (await connected.isVisible()) {
        console.log(`  ${vmid}: connected in ${Date.now() - started} ms.`);
        opened.push({ label: `${server.name}-${vmid}`, id });
      } else {
        // No console was tried if the panel has no connection state, such as for a stopped VM.
        const tried = (await panel.locator('[data-state]').count()) > 0;
        if (tried) failures++;
        console.log(`  ${vmid}: ${tried ? 'FAILED' : 'skipped'}. ${await reason.textContent()}`);
      }
    }
  }

  // Give the first full frames time to arrive, then look at each console again.
  await page.waitForTimeout(3000);
  if (opened.length > 0) console.log('All together');
  for (const { label, id } of opened) {
    await page.click(`[id="tab-${id}"]`);
    const panel = page.locator(`[id="panel-${id}"]`);
    if ((await panel.locator('[data-state=connected]').count()) === 0) {
      console.log(`  ${label}: FAILED. It did not stay connected.`);
      failures++;
      continue;
    }
    await page.screenshot({ path: path.join(output, `${label}.png`) });
    const rows = panel.locator('.xterm-rows');
    if ((await rows.count()) > 0) {
      const text = (await rows.innerText()).trim();
      const note = text ? '' : ' It is empty until a key is pressed, which this test never does.';
      console.log(`  ${label}: still connected, terminal.${note}`);
      continue;
    }
    const picture = await panel.locator('.screen canvas').first().evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const colours = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4) {
        colours.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
      }
      return { width: canvas.width, height: canvas.height, colours: colours.size };
    });
    const note = picture.colours > 1 ? '' : ' The screen is blank, so its display may be asleep.';
    console.log(`  ${label}: still connected, ${picture.width}x${picture.height}.${note}`);
  }

  const file = path.join(profile, 'hosts.json');
  const saved = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (servers.some(({ password }) => saved.includes(password))) {
    throw new Error('A password was written to disk.');
  }
  console.log(`Passwords saved to disk: none. Consoles open together: ${opened.length}`);
  const passed = failures === 0 && opened.length > 0;
  console.log(passed ? 'PASS' : `NOT PASSED: ${failures} failed.`);
  if (!passed) process.exitCode = 1;
} finally {
  await app.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
