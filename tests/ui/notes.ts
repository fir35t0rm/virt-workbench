/** Guests' notes, which other people can write, in the built app: npm run test:ui */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import type { MockHost } from '../mockHost.ts';
import { startApp, type RunningApp } from './startApp.ts';

/** Laid out like the notes that popular container scripts leave. */
const SCRIPT_NOTES = `<div align='center'>
  <a href='https://scripts.example.com' target='_blank' rel='noopener noreferrer'>
    <img src='https://pictures.example.com/logo.png' alt='Logo' style='width:81px;height:112px;'/>
  </a>

  <h2 style='font-size: 24px; margin: 20px 0;'>Wiki LXC</h2>

  <p style='margin: 16px 0;'>
    <a href='https://scripts.example.com/wiki' target='_blank'>
      <img src='https://pictures.example.com/badge/open' alt='Open script page' />
    </a>
  </p>

  <span style='margin: 0 10px;'>
    <i class="fa fa-github fa-fw" style="color: #f5f5f5;"></i>
    <a href='https://code.example.com/wiki' style='color: #00617f;'>Code</a>
  </span>
</div>
`;
const MARKDOWN = `# Setup
First line
second line

- one
- **two**

| Port | Use |
| --- | --- |
| 80 | web |

\`systemctl restart wiki\`

[Guide](https://guide.example.com/a?b=1) and <https://plain.example.com/>
`;
const HOSTILE = `Before<script>document.title = 'changed'</script>
<img src="https://track.example.com/pixel.png" onerror="document.title = 'changed'">
<iframe src="https://track.example.com/frame"></iframe>
<svg onload="document.title = 'changed'"><script>document.title = 'changed'</script></svg>
<form action="https://track.example.com/"><input name="password" value="typed"><button>Sign in again</button></form>
<style>.app { display: none }</style><link rel="stylesheet" href="https://track.example.com/x.css">
<p id="root" class="toolbar" style="position:fixed;inset:0" onclick="document.title = 'changed'">Styled</p>
<a href="javascript:document.title = 'changed'">Script link</a>
<a href="file:///C:/Windows/System32/calc.exe">File link</a>
<a href="ms-settings:about">Program link</a>
<a href="https://bank.example.com@evil.example.com/">Disguised link</a>
<unknown-thing>After</unknown-thing>
${'<div>'.repeat(300)}deep${'</div>'.repeat(300)}
`;

let running: RunningApp;
let mock: MockHost;
let page: Page;
const requests: string[] = [];

const notes = () => page.locator('.panel.active .notes');
const link = (name: string) => notes().getByRole('button', { name, exact: true });

/** Opens a stopped guest with these notes. */
async function show(vmid: number, text: string): Promise<void> {
  mock.settings.set(vmid, [{ key: 'memory', value: 512 }, { key: 'description', value: text }]);
  await page.locator(`[data-vmid="${vmid}"]`).click();
  await page.locator(`[data-panel="${vmid}"] .notes`).waitFor();
}

before(async () => {
  running = await startApp((host) => {
    for (const item of host.guests) item.status = item.listed = 'stopped';
  });
  ({ mock, page } = running);
  page.on('request', (request) => requests.push(request.url()));
});

after(() => running?.stop());

test('shows the notes of container scripts as a page, not as HTML', async () => {
  await show(201, SCRIPT_NOTES);
  assert.doesNotMatch(await notes().innerText(), /[<>]|style=|href=/);
  assert.equal(await notes().getByRole('heading').textContent(), 'Wiki LXC');
  // Pictures on the internet are not loaded, so their descriptions stand in for them.
  for (const name of ['Logo', 'Open script page', 'Code']) assert.equal(await link(name).count(), 1, name);
  assert.equal(await notes().locator('img').count(), 0);
  await running.picture('notes-script');
});

test('shows Markdown, and keeps separate lines apart', async () => {
  await show(104, MARKDOWN);
  assert.equal(await notes().getByRole('heading').textContent(), 'Setup');
  assert.match(await notes().innerText(), /First line\nsecond line/);
  assert.deepEqual(await notes().locator('li').allTextContents(), ['one', 'two']);
  assert.deepEqual(await notes().locator('td').allTextContents(), ['80', 'web']);
  assert.equal(await notes().locator('code').textContent(), 'systemctl restart wiki');
  await running.picture('notes-markdown');
});

test('a link asks first, with its full address, and opens in the browser', async () => {
  const cancelled = await running.catchLinks('Cancel');
  await link('Guide').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await cancelled(), { asked: ['https://guide.example.com/a?b=1'], opened: [] });

  const opened = await running.catchLinks('Open');
  await link('https://plain.example.com/').click();
  await page.waitForTimeout(200);
  assert.deepEqual(await opened(), { asked: ['https://plain.example.com/'], opened: ['https://plain.example.com/'] });
});

test('hostile notes cannot run, load, disguise or cover anything', async () => {
  const title = await page.title();
  await show(101, HOSTILE);
  const text = await notes().innerText();
  for (const word of ['Before', 'After', 'Styled', 'Script link', 'File link', 'Program link', 'Disguised link']) {
    assert.ok(text.includes(word), word);
  }
  assert.doesNotMatch(text, /changed|display: none/);
  // Only harmless elements, with none of the notes' own attributes.
  const found = await notes().locator('*').evaluateAll((all) => all.map((element) => ({
    tag: element.localName, attributes: element.getAttributeNames(),
  })));
  for (const { tag, attributes } of found) {
    assert.ok(['p', 'br', 'div', 'button'].includes(tag), tag);
    assert.deepEqual(attributes, [], tag);
  }
  assert.equal(await notes().getByRole('button').count(), 0);
  assert.equal(await page.title(), title);
  assert.ok(await page.getByRole('toolbar').isVisible());
});

test('the app opens only web links, even if a screen asks for more', async () => {
  const seen = await running.catchLinks('Open');
  for (const address of ['file:///C:/x.exe', 'ms-settings:about', 'javascript:1', 'https://a:b@example.com/']) {
    await page.evaluate((text) => (window as unknown as { api: { openNoteLink(a: string): Promise<void> } }).api.openNoteLink(text), address);
  }
  assert.deepEqual(await seen(), { asked: [], opened: [] });
});

test('nothing was loaded from the internet', () => {
  assert.deepEqual(requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:')), []);
  assert.deepEqual(running.problems, []);
});
