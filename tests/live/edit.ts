/**
 * CHANGES A REAL GUEST, through the built app, then puts it back. Use one made for testing, and only
 * with its owner's agreement. It changes the notes, memory, start at boot, and a VM's CD/DVD image
 * or a container's swap. It never starts, stops or restarts anything, only ever raises memory, and
 * never touches disks or the network.
 *
 *   npm run test:live:edit -- lab 101     both the server and the guest must be named
 */
import electronPath from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import type { EditableSettings, SettingsChange } from '../../src/shared/edit.ts';
import type { Result } from '../../src/shared/types.ts';
import { connect } from './connect.ts';
import { pickServer, readServers, SERVERS_FILE, TESTING_FOLDER } from './servers.ts';

const [name, id] = process.argv.slice(2);
if (!name || !/^\d+$/.test(id ?? '')) throw new Error('Name the server and the guest, such as: lab 101');
const vmid = Number(id);
// Another file can be given to rehearse against the mock host.
const server = pickServer(readServers(process.env.TEST_SERVERS_FILE ?? SERVERS_FILE), name);
const output = path.join(TESTING_FOLDER, 'test-results');

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-live-'));
const app = await _electron.launch({
  executablePath: electronPath as unknown as string,
  args: ['.', `--user-data-dir=${profile}`],
  timeout: 20_000,
});

/** Everything the window can change. The digest differs after each save. */
const values = ({ digest: _digest, ...rest }: EditableSettings) => rest;

try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => console.log(`[page error] ${error.message}`));
  console.log(name);
  const address = await connect(page, server);
  await run(page, address);
} catch (error) {
  // Only the first line, because a longer message could hold the notes.
  console.log(`NOT PASSED: ${(error as Error).message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await app.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function run(page: Page, address: string): Promise<void> {
  const read = async () =>
    take(await page.evaluate(([a, v]) => window.api.editableSettings(a, v), [address, vmid] as const));
  const waiting = async () => {
    const all = take(await page.evaluate(([a, v]) => window.api.guestSettings(a, v), [address, vmid] as const));
    return [...all.devices, ...all.options].filter((item) => item.pending !== undefined).map((item) => item.label);
  };
  const guests = async () => take(await page.evaluate((a) => window.api.listGuests(a), address));

  const all = await guests();
  const guest = all.find((item) => item.vmid === vmid);
  if (!guest) throw new Error(`There is no guest ${vmid}.`);
  const container = guest.type === 'lxc';
  const others = all.filter((item) => item.vmid !== vmid && item.canEdit.length > 0);
  console.log(`  May change on ${vmid}: ${guest.canEdit.join(', ') || 'nothing'}. Other guests it may change: ${others.length}`);
  for (const part of ['memory', 'cd', 'options'] as const) {
    if (!(container && part === 'cd') && !guest.canEdit.includes(part)) throw new Error(`The account may not change this part: ${part}.`);
  }
  const choices = take(await page.evaluate(([a, v]) => window.api.editChoices(a, v), [address, vmid] as const));
  console.log(`  Bridges listed: ${choices.bridges.join(', ') || 'none'}. ISO images listed: ${choices.images.length}`);

  const before = await read();
  const drive = before.drives[0];
  if ((await waiting()).length > 0) throw new Error('Changes already wait for a restart, so this guest is left alone.');
  if (!container && !(drive && choices.images.includes(drive.image))) throw new Error('Its first CD/DVD drive has no ISO image that the account can put back.');

  const wanted: SettingsChange = {
    notes: `${before.notes}Changed for a moment by a Virt Workbench test.`,
    memory: before.memory + 512,
    startAtBoot: !before.startAtBoot,
    ...(container ? { swap: before.swap! + 256 } : { drives: { [drive!.id]: 'none' } }),
  };
  const dialog = page.getByRole('dialog');
  /** Fills in the window. The last part is the swap of a container, or the disc of a VM. */
  const enter = async (notes: string, memory: number, startAtBoot: boolean, last: string, picture: string) => {
    await page.locator(`[data-server="${address}"] [data-vmid="${vmid}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await dialog.locator('[name=memory]').fill(String(memory));
    if (container) await dialog.locator('[name=swap]').fill(last);
    else {
      await dialog.locator(`[data-section="${drive!.id}"]`).click();
      await dialog.locator('[name=image]').selectOption(last);
    }
    await page.screenshot({ path: path.join(output, `${name}-${vmid}-${picture}.png`) });
    await dialog.locator('[data-section=options]').click();
    await dialog.locator('[name=startAtBoot]').setChecked(startAtBoot);
    await dialog.locator('[data-section=notes]').click();
    await dialog.locator('[name=notes]').fill(notes);
    await dialog.getByRole('button', { name: 'Save' }).click();
    const alert = dialog.getByRole('alert');
    await Promise.race([dialog.waitFor({ state: 'detached' }), alert.waitFor()]).catch(() => {});
    if (await alert.isVisible()) throw new Error(`Save failed: ${await alert.textContent()}`);
  };

  try {
    await enter(wanted.notes!, wanted.memory!, wanted.startAtBoot!, container ? String(wanted.swap) : 'none', 'edit');
    const during = await read();
    assert.equal(during.memory, wanted.memory, 'The memory was not saved.');
    assert.equal(during.startAtBoot, wanted.startAtBoot, 'Start at boot was not saved.');
    if (container) assert.equal(during.swap, wanted.swap, 'The swap was not saved.');
    else assert.equal(during.drives[0]!.image, 'none', 'The disc was not taken out.');
    // The host ends notes with a new line.
    assert.equal(during.notes.trimEnd(), wanted.notes, 'The notes were not saved.');
    console.log(`  Saved: memory ${before.memory} to ${during.memory} MiB, start at boot ${before.startAtBoot} to ${during.startAtBoot}, ${container ? `swap ${before.swap} to ${during.swap} MiB` : 'disc out'}, notes.`);
    console.log(`  Waiting for a restart: ${(await waiting()).join(', ') || 'nothing'}`);
    const notice = page.getByText(/^Saved\. These change when/);
    console.log(`  The app says so: ${(await notice.count()) > 0 ? 'yes' : 'no'}`);

    await enter(before.notes, before.memory, before.startAtBoot, container ? String(before.swap) : drive!.image, 'edit-back');
  } finally {
    // If anything is still different, put it back without the window.
    let after = await read();
    if (!sameValues(after, before)) {
      const { memory, notes, startAtBoot } = before;
      const change: SettingsChange = {
        memory, notes, startAtBoot,
        ...(container ? { swap: before.swap! } : { drives: { [drive!.id]: drive!.image } }),
      };
      const saved = await page.evaluate(
        ([a, v, digest, back]) => window.api.changeSettings(a, v, digest, back),
        [address, vmid, after.digest, change] as const,
      );
      if (!saved.ok) console.log(`  COULD NOT PUT IT BACK: ${saved.error}`);
      after = await read();
    }
    const left = await waiting();
    const back = sameValues(after, before) && left.length === 0;
    console.log(back ? '  Put back: every value is as it was, and nothing waits for a restart.' : `  NOT PUT BACK. Memory ${after.memory}, start at boot ${after.startAtBoot}, swap ${after.swap}, disc ${after.drives[0]?.image}, notes the same: ${after.notes === before.notes}, waiting: ${left.join(', ')}. It was memory ${before.memory}, start at boot ${before.startAtBoot}, swap ${before.swap}, disc ${drive?.image}.`);
    if (!back) process.exitCode = 1;
  }
  const status = (await guests()).find((item) => item.vmid === vmid)!.status;
  assert.equal(status, guest.status, 'The state of the guest is different.');
  console.log(`  The guest is still ${status}.`);
  if (!process.exitCode) console.log('PASS');
}

function sameValues(a: EditableSettings, b: EditableSettings): boolean {
  return JSON.stringify(values(a)) === JSON.stringify(values(b));
}
