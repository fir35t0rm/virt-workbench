/**
 * Takes the pictures for README.md from the built app. Every server, guest and
 * desktop in them is made up: they come from mock hosts on this PC.
 *
 *   npm run screenshots
 */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import { PASSWORD, startMockHost, type MockGuest, type MockHost, type Picture } from './mockHost.ts';

const OUTPUT = path.resolve('docs/images');
/** Loopback addresses that stand in for the servers' names. */
const SERVERS = { 'pve1.example.local': '127.0.0.1', 'pve2.example.local': '127.0.0.2' };
const ALL = { 'VM.Audit': 1, 'VM.Console': 1, 'VM.PowerMgmt': 1, 'VM.Config.Memory': 1 };
const SCREEN = { width: 920, height: 600 };

const DESKTOP = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:920px;height:600px;overflow:hidden;font:13px "Segoe UI","Noto Sans",sans-serif;color:#e8ecf4;background:linear-gradient(#1c2a52,#6b5b95 55%,#f0a58f 80%)}
svg.hills{position:absolute;inset:auto 0 0 0}
.bar{position:absolute;inset:0 0 auto 0;height:28px;background:#0e1424d9;display:flex;gap:20px;align-items:center;padding:0 14px}
.bar b{font-weight:600}.bar span:last-child{margin-left:auto}
.win{position:absolute;border-radius:8px;overflow:hidden;box-shadow:0 14px 40px #0008}
.title{height:30px;display:flex;align-items:center;gap:7px;padding:0 12px;font-size:12px}
.title i{width:11px;height:11px;border-radius:50%;background:#7a869e}.title em{font-style:normal;margin:auto}
.term{left:330px;top:88px;width:540px;height:390px;background:#121826}.term .title{background:#232c40}
pre{font:12.5px/1.55 Consolas,"DejaVu Sans Mono",monospace;padding:12px 14px;color:#cdd6e6}
.g{color:#7ed491}.b{color:#7fb2ff}.y{color:#f2cc7d}
.files{left:46px;top:150px;width:340px;height:300px;background:#f6f7fa;color:#283044}.files .title{background:#e3e7ee}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px 10px;padding:22px 14px;text-align:center;font-size:12px}
.grid div::before{content:"";display:block;width:50px;height:38px;margin:0 auto 7px;border-radius:5px;background:linear-gradient(#8fb4f0 24%,#6d97de 24%)}
</style>
<svg class="hills" width="920" height="240" viewBox="0 0 920 240"><path d="M0 120Q170 20 340 110T700 70T920 100V240H0z" fill="#4a3f6b"/><path d="M0 180Q210 90 430 170T920 150V240H0z" fill="#2c2a4d"/></svg>
<div class="bar"><b>Applications</b><span>Places</span><span>10:42</span></div>
<div class="win files"><div class="title"><i></i><i></i><i></i><em>Home</em></div><div class="grid"><div>Documents</div><div>Downloads</div><div>Music</div><div>Pictures</div><div>Projects</div><div>Videos</div></div></div>
<div class="win term"><div class="title"><i></i><i></i><i></i><em>Terminal</em></div><pre><span class="g">sam@desktop-01</span>:<span class="b">~/projects</span>$ ls
notes.md  photos  website
<span class="g">sam@desktop-01</span>:<span class="b">~/projects</span>$ ping -c 3 web-01
64 bytes from web-01: icmp_seq=1 time=0.41 ms
64 bytes from web-01: icmp_seq=2 time=0.38 ms
64 bytes from web-01: icmp_seq=3 time=0.40 ms

3 packets sent, 3 received, <span class="g">0% packet loss</span>
<span class="g">sam@desktop-01</span>:<span class="b">~/projects</span>$ df -h /
Filesystem  Size  Used  Avail  Use%  Mounted on
/dev/sda2    63G   18G    42G   <span class="y">30%</span>  /
<span class="g">sam@desktop-01</span>:<span class="b">~/projects</span>$ █</pre></div>`;

const bar = (used: number, colour: number) =>
  `[\x1b[${colour}m${'|'.repeat(used)}\x1b[0m${' '.repeat(30 - used)}]`;
const TERMINAL = [
  '\x1b[2J\x1b[H\x1b[1;32mroot@dns-01\x1b[0m:\x1b[1;34m~\x1b[0m# uptime -p',
  'up 3 weeks, 2 days, 4 hours',
  '\x1b[1;32mroot@dns-01\x1b[0m:\x1b[1;34m~\x1b[0m# ./usage.sh',
  '',
  `  CPU     ${bar(4, 32)}  12%`,
  `  Memory  ${bar(11, 33)}  188 MB of 512 MB`,
  `  Disk    ${bar(8, 36)}  2.1 GB of 8 GB`,
  '',
  '  \x1b[7m SERVICE      STATE      SINCE        \x1b[0m',
  '   dns          \x1b[32mrunning\x1b[0m    3 weeks ago',
  '   ssh          \x1b[32mrunning\x1b[0m    3 weeks ago',
  '   cron         \x1b[32mrunning\x1b[0m    3 weeks ago',
  '',
  '\x1b[1;32mroot@dns-01\x1b[0m:\x1b[1;34m~\x1b[0m# ',
].join('\r\n');

const guest = (vmid: number, name: string, status = 'running', type: MockGuest['type'] = 'qemu'): MockGuest => ({
  vmid, name, type, status, listed: status, node: 'n1',
});

async function connect(page: Page, name: string, beforeAccept?: () => Promise<void>): Promise<void> {
  await page.fill('input[name=host]', name);
  await page.click('.card button[type=submit]');
  const accept = page.getByRole('button', { name: 'Accept and remember' });
  await accept.waitFor();
  await beforeAccept?.();
  await accept.click();
  await page.fill('input[name=username]', 'jsmith');
  await page.fill('input[name=password]', PASSWORD);
  await page.click('.card button[type=submit]');
  await page.locator(`[data-server="${name}:8006"] [data-vmid]`).first().waitFor();
}

const hosts: MockHost[] = [];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-pictures-'));
fs.mkdirSync(OUTPUT, { recursive: true });
// The same look whatever this PC uses.
fs.writeFileSync(path.join(profile, 'hosts.json'), JSON.stringify({ theme: 'light' }));
let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
try {
  for (const [name, host] of Object.entries(SERVERS)) {
    const mock = await startMockHost({ name, host, port: 8006 });
    mock.permissions = { '/': ALL };
    hosts.push(mock);
  }
  const [first, second] = hosts as [MockHost, MockHost];
  first.guests = [
    guest(110, 'desktop-01'), guest(111, 'web-01'), guest(112, 'windows-lab', 'stopped'),
    guest(201, 'dns-01', 'running', 'lxc'), guest(202, 'wiki', 'running', 'lxc'),
  ];
  second.guests = [guest(110, 'db-01'), guest(111, 'build-server'), guest(210, 'backup-test', 'stopped', 'lxc')];

  app = await _electron.launch({
    executablePath: electronPath as unknown as string,
    // Two pixels for each point, so the pictures stay sharp.
    args: ['.', `--user-data-dir=${profile}`, '--force-device-scale-factor=2'],
    timeout: 20_000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  await app.evaluate(({ BrowserWindow }, servers: Record<string, string>) => {
    BrowserWindow.getAllWindows()[0]!.setContentSize(1200, 760);
    // Sends the made-up names to the mock hosts, inside this copy of the app only.
    const dns = process.getBuiltinModule('node:dns');
    const lookup = dns.lookup as (...args: unknown[]) => void;
    dns.lookup = ((name: string, ...rest: unknown[]) => lookup(servers[name] ?? name, ...rest)) as typeof dns.lookup;
  }, SERVERS);

  const drawn = await app.evaluate(async ({ BrowserWindow }, { html, width, height }) => {
    const window = new BrowserWindow({
      show: false, frame: false, useContentSize: true, width, height, webPreferences: { offscreen: true },
    });
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const image = await window.webContents.capturePage();
    window.destroy();
    return image.toPNG().toString('base64');
  }, { html: DESKTOP, ...SCREEN });
  // The page can turn a PNG into plain pixels without another library.
  const { width, height, data } = await page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let text = '';
    for (let i = 0; i < pixels.length; i += 32_768) {
      text += String.fromCharCode(...pixels.subarray(i, i + 32_768));
    }
    return { width: bitmap.width, height: bitmap.height, data: btoa(text) };
  }, drawn);
  const picture: Picture = { width, height, pixels: Buffer.from(data, 'base64') };
  console.log(`Desktop drawn at ${width}x${height}.`);
  first.pictures.set(110, picture);
  first.settings.set(110, [
    { key: 'memory', value: '8192' }, { key: 'cores', value: 4 }, { key: 'vga', value: 'virtio' },
    { key: 'scsi0', value: 'local-lvm:vm-110-disk-0,size=64G' }, { key: 'ide2', value: 'none,media=cdrom' },
    { key: 'net0', value: 'virtio=02:00:00:00:01:10,bridge=vmbr0', pending: 'virtio=02:00:00:00:01:10,bridge=vmbr0,tag=20' },
    { key: 'ostype', value: 'l26' }, { key: 'agent', value: 1 }, { key: 'onboot', value: 1 },
    { key: 'boot', value: 'order=scsi0;ide2' }, { key: 'meta', value: 'creation-qemu=9.2.0,ctime=1764550000' },
    { key: 'description', value: 'Desktop for testing.\nUpdates are installed on Fridays.' },
  ]);

  const save = async (name: string) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUTPUT, `${name}.png`) });
    console.log(`Saved docs/images/${name}.png`);
  };
  for (const item of first.guests) {
    const tag = ({ 110: 'desktop', 201: 'network' } as Record<number, string>)[item.vmid];
    if (tag) item.tags = tag;
  }
  const row = (vmid: number, server = 'pve1.example.local') =>
    page.locator(`[data-server="${server}:8006"] [data-vmid="${vmid}"]`);

  await page.getByRole('button', { name: 'Connect to a server' }).click();
  await connect(page, 'pve1.example.local', () => save('check-certificate'));
  await page.getByRole('toolbar').getByRole('button', { name: 'Connect to server' }).click();
  await connect(page, 'pve2.example.local');

  await row(201).click();
  await page.locator('[data-panel="201"] [data-state=connected]').waitFor();
  first.terminals[0]!.peer.send(Buffer.from(TERMINAL));
  await row(110).click();
  await page.locator('[data-panel="110"] [data-state=connected]').waitFor();
  await page.waitForTimeout(1000);
  await save('main-window');
  await page.getByRole('button', { name: 'Show or hide console view' }).click();
  await page.locator('[data-panel="110"] [data-setting=net0]').waitFor();
  await page.mouse.move(600, 740);
  await save('settings');
  await page.getByRole('button', { name: 'Show console' }).click();
  await row(111).click({ button: 'right' });
  await save('guest-menu');
  await page.keyboard.press('Escape');
  await row(201).click();
  await save('container');
} finally {
  await app?.close();
  for (const mock of hosts) mock.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
