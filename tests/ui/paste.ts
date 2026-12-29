/** Paste into VM and Copy from VM, in the built app against the mock host: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Page } from 'playwright';
import type {} from '../../src/renderer/global.d.ts';
import { copyInGuest, type MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

let running: RunningApp;
let mock: MockHost;
let page: Page;
let pc: Awaited<ReturnType<RunningApp['catchClipboard']>>;

const guest = (vmid: number) => page.locator(`[data-vmid="${vmid}"]`);
const panel = (vmid: number) => page.locator(`[data-panel="${vmid}"]`);
const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
const title = async (name: string) => (await item(name).getAttribute('title')) ?? '';

/** What a PC keyboard sends for each key, row by row from the place in front, and what a US one types. */
const ROWS: [number, string, string][] = [
  [0x02, '1234567890-=', '!@#$%^&*()_+'],
  [0x0f, '\tqwertyuiop[]\n', '\tQWERTYUIOP{}\n'],
  [0x1e, "asdfghjkl;'`", 'ASDFGHJKL:"~'],
  [0x2b, '\\zxcvbnm,./', '|ZXCVBNM<>?'],
  [0x39, ' ', ' '],
];
const [SHIFT, CONTROL, INSERT, CAPS] = [0x2a, 0x1d, 0xd2, 0x3a];

/** What the VM's own keyboard driver makes of the keys. */
function typedIn(vmid: number): string {
  let [text, shift] = ['', false];
  const caps = mock.capsLock.get(vmid);
  for (const { place, down } of mock.places.filter((press) => press.vmid === vmid)) {
    if (place === SHIFT) shift = down;
    else if (down) {
      const [from, plain, shifted] = ROWS.findLast(([first]) => place >= first)!;
      const char = plain[place - from]!;
      text += (caps && /[a-z]/.test(char) ? !shift : shift) ? shifted[place - from] : char;
    }
  }
  assert.equal(shift, false, 'Shift is up at the end');
  return text;
}

/**
 * Without the Ctrl and Shift that the user held before the typing began, and the Caps Lock that
 * noVNC pressed to make the VM's the same as this PC's.
 */
function typedIn104(): string {
  const first = mock.places.findIndex(({ place, down }) => down && ![CONTROL, SHIFT, CAPS].includes(place));
  const from = first > 0 && mock.places[first - 1]!.place === SHIFT && mock.places[first - 1]!.down ? first - 1 : first;
  const all = mock.places;
  mock.places = first < 0 ? [] : all.slice(from);
  const held = all.slice(0, Math.max(from, 0)).reduce((keys, { place, down }) => (down ? keys.add(place) : (keys.delete(place), keys)), new Set<number>());
  assert.deepEqual([...held], [], 'nothing is held when the typing begins');
  try {
    return typedIn(104);
  } finally {
    mock.places = all;
  }
}

async function open(vmid: number): Promise<void> {
  await guest(vmid).click();
  await panel(vmid).locator('[data-state=connected]').waitFor();
}
async function menu(): Promise<void> {
  await page.getByRole('menuitem', { name: 'Guest', exact: true }).click();
  await item('Paste into VM').waitFor();
}
async function choose(name: string): Promise<void> {
  await menu();
  await item(name).click();
}
async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 160; tries++) {
    if (await check()) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`Did not happen: ${what}`);
}
const pasting = (vmid: number) => panel(vmid).getByRole('button', { name: 'Stop pasting' });
const pasted = (vmid: number, length: number) =>
  until(async () => typedLength(vmid) >= length && !(await pasting(vmid).count()), 'the text is typed');
const typedLength = (vmid: number) =>
  mock.places.filter((press) => press.vmid === vmid && press.down && press.place !== SHIFT).length;

before(async () => {
  running = await startApp((host) => {
    host.settings.get(101)!.push(
      { key: 'vga', value: 'std,clipboard=vnc' },
      { key: 'smbios1', value: 'uuid=11111111-0000-4000-8000-000000000101' },
    );
    host.capsLock.set(101, false);
    host.capsLock.set(104, true);
    for (const entry of host.guests) if (entry.vmid === 104) entry.status = entry.listed = 'running';
  });
  ({ mock, page } = running);
  pc = await running.catchClipboard('Cancel', 'Paste', 'Paste', 'Paste', 'Paste', 'Share', 'Cancel');
});
beforeEach(() => {
  mock.places.length = 0;
});
after(() => running?.stop());

test('asks before it types, and Cancel types nothing', async () => {
  await pc.copy('secret');
  await open(101);
  await choose('Paste into VM');
  await until(async () => (await pc.asked()).length === 1, 'the question');
  await page.waitForTimeout(300);
  assert.deepEqual(await pc.asked(), ['Paste into 101 web-01?']);
  assert.match(await pc.detail(), /: 6 characters\. It goes wherever/);
  assert.deepEqual(mock.places, []);
});

test('types every character of a US keyboard, no faster than QEMU takes them', async () => {
  const all = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).join('');
  await pc.copy(`${all}\r\n\tend\r\n`);
  await choose('Paste into VM');
  await pasting(101).waitFor();
  await running.picture('pasting');
  const text = `${all}\n\tend\n`;
  await pasted(101, text.length);
  assert.equal(typedIn(101), text);
  assert.match(await pc.detail(), /101 characters, with Enter pressed 2 times\. In a command line/);
  const { places } = mock;
  assert.ok((places.at(-1)!.at - places[0]!.at) / places.length >= 10);
  // The VM's screen has the keyboard again.
  mock.places.length = 0;
  await page.keyboard.press('a');
  await until(() => typedIn(101) === 'a', 'the next key reaches the VM');
});

test('types the right letters while Caps Lock is on in the VM', async () => {
  await pc.copy('Hello World_1');
  await open(104);
  await choose('Paste into VM');
  await pasted(104, 13);
  assert.equal(typedIn(104), 'Hello World_1');
});

test('keeps the user\'s own keys out, and can be stopped', async () => {
  await open(101);
  mock.places.length = 0;
  await pc.copy('B'.repeat(1000));
  await choose('Paste into VM');
  await pasting(101).waitFor();
  await page.keyboard.press('z');
  await menu();
  assert.equal(await title('Paste into VM'), 'The app is still pasting.');
  await page.keyboard.press('Escape');
  await pasting(101).click();
  await pasting(101).waitFor({ state: 'detached' });
  const { length } = mock.places;
  await page.waitForTimeout(300);
  assert.equal(mock.places.length, length);
  assert.match(typedIn(101), /^B{1,900}$/);
});

test('stops when the console closes, and works after connecting again', async () => {
  await pc.copy('C'.repeat(1000));
  await choose('Paste into VM');
  await pasting(101).waitFor();
  mock.screens.findLast((screen) => screen.vmid === 101)!.peer.close();
  await panel(101).getByRole('button', { name: 'Reconnect' }).click();
  await panel(101).locator('[data-state=connected]').waitFor();
  assert.equal(await pasting(101).count(), 0);
  const { length } = mock.places;
  await page.waitForTimeout(300);
  assert.equal(mock.places.length, length);
});

test('says why it cannot type a text', async () => {
  for (const [text, reason] of [
    ['', /There is no text/],
    ['caf\u00e9', /"\u00e9" \(U\+00E9\).*Share clipboard/s],
    ['x'.repeat(5001), /5,001 characters/],
  ] as const) {
    const asked = (await pc.asked()).length;
    await pc.copy(text);
    await choose('Paste into VM');
    await until(async () => (await pc.asked()).length > asked, 'the reason');
    assert.equal((await pc.asked()).at(-1), "The app can't paste this");
    assert.match(await pc.detail(), reason);
  }
  assert.deepEqual(mock.places, []);
});

test('copying needs the clipboard to be shared', async () => {
  await menu();
  assert.equal(await title('Copy from VM'), 'Turn on Share clipboard first.');
  await pc.copy('before');
  await page.getByRole('menuitemcheckbox', { name: 'Share clipboard' }).click();
  await panel(101).getByText('Clipboard shared').waitFor();
});

test('copies what is selected in the VM', async () => {
  await choose('Copy from VM');
  await panel(101).getByText('The VM sent no text').waitFor();
  assert.equal(await pc.text(), 'before');
  mock.places.length = 0;

  await choose('Copy from VM');
  await until(() => mock.places.length >= 4, 'the keys');
  assert.deepEqual(
    mock.places.map(({ place, down }) => [place, down]),
    [[CONTROL, true], [INSERT, true], [INSERT, false], [CONTROL, false]],
  );
  copyInGuest(mock, 101, 'selected');
  await panel(101).getByText('Copied from the VM').waitFor();
  assert.equal(await pc.text(), 'selected');
  await running.picture('copied');
  await panel(101).getByText('Clipboard shared').waitFor();

  await choose('Copy from VM');
  await panel(101).getByText('already on your clipboard').waitFor();
  assert.equal(await pc.text(), 'selected');
});

test('pastes a single line without a question once the clipboard is shared', async () => {
  const asked = (await pc.asked()).length;
  await pc.copy('one line');
  await choose('Paste into VM');
  await pasted(101, 8);
  assert.equal(typedIn(101), 'one line');
  assert.equal((await pc.asked()).length, asked);
  mock.places.length = 0;
  await pc.copy('rm\n');
  await choose('Paste into VM');
  await until(async () => (await pc.asked()).length > asked, 'the question about several lines');
  await page.waitForTimeout(300);
  assert.match(await pc.detail(), /with Enter pressed once/);
  assert.deepEqual(mock.places, []);
});

test('the keys work in a VM as in a container', async () => {
  const asked = (await pc.asked()).length;
  await open(101);
  await panel(101).locator('canvas').click();
  await page.waitForTimeout(300);
  mock.places.length = 0;
  await running.pressCtrlShift('C');
  await until(() => mock.places.some(({ place, down }) => place === INSERT && down), 'the VM is told to copy');
  // Neither Shift, which would make it another key, nor the C reaches the VM.
  const held = new Set<number>();
  for (const { place, down } of mock.places) {
    if (place === INSERT && down) assert.deepEqual([...held], [CONTROL]);
    if (down) held.add(place);
    else held.delete(place);
  }
  assert.deepEqual([...held], []);
  assert.ok(!mock.places.some(({ place }) => place === 0x2e));
  copyInGuest(mock, 101, 'by key');
  await until(async () => (await pc.text()) === 'by key', 'the text reaches this PC');

  // The user has not agreed to share the clipboard with this one.
  await open(104);
  await panel(104).locator('canvas').click();
  mock.places.length = 0;
  await pc.copy('Pasted by key');
  await running.pressCtrlShift('V');
  await until(() => typedIn104().endsWith('key'), 'the text is typed');
  assert.equal(typedIn104(), 'Pasted by key');
  await pasting(104).waitFor({ state: 'detached' });
  await running.pressCtrlShift('C');
  await panel(104).getByText('To copy from this VM, set up Share clipboard').waitFor();
  await running.picture('copy-key-hint');
  assert.equal((await pc.asked()).length, asked, 'the user pressed the keys, so there is no question');

  await pc.copy('two\nlines');
  await running.pressCtrlShift('V');
  await until(async () => (await pc.asked()).length > asked, 'the question about several lines');
});

test('the keys go to the VM if the user wants that', async () => {
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Preferences' }).click();
  await page.locator('[name=vmCopyKeys]').uncheck();
  await running.picture('preferences-keys');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await panel(104).locator('canvas').click();
  mock.places.length = 0;
  await running.pressCtrlShift('V');
  await until(() => mock.places.some(({ place }) => place === 0x2f), 'the V reaches the VM');
  assert.equal(await pasting(104).count(), 0);

  // A press only counts for a moment, so later requests for the text ask again.
  await page.waitForTimeout(500);
});

const inContainer = async (name: string) => {
  await page.getByRole('menuitem', { name: 'Guest', exact: true }).click();
  await page.getByRole('menuitem', { name: `${name} container` }).click();
};

test('copies what is selected in a container', async () => {
  await open(201);
  const line = panel(201).locator('.xterm-rows').getByText('dns-01 login:');
  await line.waitFor();
  await pc.copy('before');
  await inContainer('Copy from');
  await panel(201).getByText('Nothing is selected in the container').waitFor();
  assert.equal(await pc.text(), 'before');
  const box = (await line.boundingBox())!;
  await page.mouse.dblclick(box.x + 10, box.y + box.height / 2);
  await inContainer('Copy from');
  await panel(201).getByText('Copied from the container').waitFor();
  assert.equal(await pc.text(), 'dns-01');
  await running.picture('container-copied');
  await pc.copy('before');
  await page.keyboard.press('Control+Shift+C');
  await until(async () => (await pc.text()) === 'dns-01', 'the shortcut copies too');
});

test('pastes any text into a container at once, after a question', async () => {
  const terminal = mock.terminals.at(-1)!;
  terminal.typed = '';
  await pc.answer('Paste', 'Paste');
  await pc.copy('caf\u00e9 \u201c\u6f22\u201d');
  await inContainer('Paste into');
  await until(() => terminal.typed !== '', 'the text arrives');
  assert.equal(terminal.typed, 'caf\u00e9 \u201c\u6f22\u201d');
  assert.equal((await pc.asked()).at(-1), 'Paste into 201 dns-01?');
  assert.match(await pc.detail(), /The container gets .*: 8 characters\. It goes/);
  // The terminal has the keyboard again.
  await page.keyboard.press('x');
  await until(() => terminal.typed.endsWith('x'), 'the next key arrives');

  terminal.typed = '';
  const long = `${'line \u00fc\r\n'.repeat(3000)}end`;
  await pc.copy(long);
  await inContainer('Paste into');
  await until(() => terminal.typed.endsWith('end'), 'a long text arrives');
  assert.ok(terminal.typed === long.replaceAll('\r\n', '\r'));
  assert.match(await pc.detail(), /Enter pressed 3000 times\. In a command line, each Enter can run/);

  terminal.typed = '';
  await inContainer('Paste into');
  await page.waitForTimeout(300);
  assert.equal(terminal.typed, '', 'Cancel pastes nothing');
});

test('the screens get no text on their own', async () => {
  const result = await page.evaluate(async () => {
    const { server } = document.querySelector<HTMLElement>('[data-server]')!.dataset;
    const opened = await window.api.openConsole(server!, 201);
    if (!opened.ok) throw new Error(opened.error);
    return [await window.api.pasteText(opened.value.id), await window.api.pasteText('made up')];
  });
  assert.deepEqual(result, [null, null]);
  assert.deepEqual(running.problems, []);
});
