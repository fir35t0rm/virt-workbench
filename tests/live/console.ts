/**
 * Drives the built app against real hosts, all in one window, and opens their
 * consoles in tabs. It also looks at each guest's settings. View only: it never
 * clicks or types in a console and changes nothing on a host.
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
import { _electron, type Locator, type Page } from 'playwright';
import { connect } from './connect.ts';
import { pickServer, readServers, TESTING_FOLDER, type TestServer } from './servers.ts';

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

/** Lists the settings on screen, and checks that the notes show no code. */
async function readSettings(page: Page, panel: Locator, label: string): Promise<boolean> {
  const memory = panel.locator('[data-setting=memory] dd');
  const alert = panel.locator('.summary [role=alert]');
  await memory.or(alert).first().waitFor();
  if (await alert.isVisible()) {
    console.log(`  ${label}: FAILED. ${await alert.textContent()}`);
    return false;
  }
  for (const line of await panel.locator('[data-setting]').all()) {
    console.log(`    ${await line.locator('dt').innerText()}: ${(await line.locator('dd').innerText()).replace('\n', '. ')}`);
  }
  // People keep passwords in notes, so they are never printed, and are covered in the picture.
  const notes = panel.locator('.notes');
  const text = await notes.innerText();
  const code = /<\/?[a-z][^>]*>/i.test(text);
  const [headings, links] = [await notes.locator('h3, h4, h5, h6').count(), await notes.locator('.link').count()];
  console.log(`    Notes: ${text.length} characters, not shown here. Headings: ${headings}, links: ${links}, HTML code on screen: ${code ? 'YES' : 'no'}`);
  await page.screenshot({ path: path.join(output, `${label}-settings.png`), mask: [notes] });
  return !code;
}

/** Shows a guest's settings and goes back to its console, which must stay connected. */
async function lookAtSettings(page: Page, panel: Locator, label: string): Promise<boolean> {
  await page.getByRole('button', { name: 'Show or hide console view' }).click();
  const read = await readSettings(page, panel, label);
  if (!read && (await panel.locator('.summary [role=alert]').isVisible())) return false;
  const connected = await panel.locator('[data-state=connected]').count();
  await panel.getByRole('button', { name: 'Show console' }).click();
  if (connected === 0) console.log(`  ${label}: FAILED. Its console did not stay connected.`);
  return read && connected > 0;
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
      const reason = panel.locator('.empty p, .blank-screen p');
      await connected.or(reason).first().waitFor();
      if (await connected.isVisible()) {
        console.log(`  ${vmid}: connected in ${Date.now() - started} ms.`);
        opened.push({ label: `${server.name}-${vmid}`, id });
        if (!(await lookAtSettings(page, panel, `${server.name}-${vmid}`))) failures++;
      } else {
        // No console was tried if the panel has no connection state, such as for a stopped VM.
        const tried = (await panel.locator('[data-state]').count()) > 0;
        console.log(`  ${vmid}: ${tried ? 'FAILED' : 'no console'}. ${await reason.first().textContent()}`);
        if (tried || !(await readSettings(page, panel, `${server.name}-${vmid}`))) failures++;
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
