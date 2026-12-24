/** Starts the built app and signs it in to a fresh mock host. */
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type Page } from 'playwright';
import { PASSWORD, startMockHost, type MockHost } from '../mockHost.ts';

export interface RunningApp {
  mock: MockHost;
  page: Page;
  /** Errors the screens have logged. */
  problems: string[];
  picture(name: string): Promise<unknown>;
  isFullScreen(): Promise<boolean>;
  /** Presses Ctrl+Alt and a key in the window. Playwright's own keys go to the page only. */
  pressCtrlAlt(keyCode: 'Enter' | 'Insert'): Promise<void>;
  /** Stands in for opening files on this PC, and gives the paths that were asked for. */
  catchOpenedFiles(): Promise<() => Promise<string[]>>;
  /** Moves the mouse a little, as real input to the window. */
  moveMouse(): Promise<void>;
  stop(): Promise<void>;
}

/** Fills in the connect dialog, once it is open. */
export async function signIn(page: Page, mock: MockHost): Promise<void> {
  await page.fill('input[name=host]', `127.0.0.1:${mock.target.port}`);
  await page.click('button[type=submit]');
  await page.getByRole('button', { name: 'Accept and remember' }).click();
  await page.fill('input[name=username]', 'tester');
  await page.fill('input[name=password]', PASSWORD);
  await page.click('button[type=submit]');
}

/** `settings` is what the app finds saved from an earlier run. */
export async function startApp(
  prepare?: (mock: MockHost) => void,
  settings?: object,
): Promise<RunningApp> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-ui-'));
  fs.mkdirSync('test-results', { recursive: true });
  const mock = await startMockHost();
  prepare?.(mock);
  if (settings) fs.writeFileSync(path.join(profile, 'hosts.json'), JSON.stringify(settings));
  const app = await _electron.launch({
    executablePath: electronPath as unknown as string,
    args: ['.', `--user-data-dir=${profile}`],
    timeout: 20_000,
    // Otherwise Playwright shows every page in light colours.
    colorScheme: null,
  });
  const stop = async () => {
    await app.close();
    mock.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    await page.getByRole('button', { name: 'Connect to a server' }).click();
    await signIn(page, mock);

    await page.locator('[data-vmid="101"]').waitFor();
    const picture = (name: string) =>
      page.screenshot({ path: path.join('test-results', `${name}.png`) });
    const isFullScreen = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen());
    const pressCtrlAlt = (key: 'Enter' | 'Insert') =>
      app.evaluate(({ BrowserWindow }, keyCode) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents;
        for (const type of ['keyDown', 'keyUp'] as const) {
          contents.sendInputEvent({ type, keyCode, modifiers: ['control', 'alt'] });
        }
      }, key);
    const catchOpenedFiles = async () => {
      const files = await app.evaluateHandle(({ shell }) => {
        const paths: string[] = [];
        shell.openPath = async (file) => {
          paths.push(file);
          return '';
        };
        return paths;
      });
      return () => files.jsonValue();
    };
    const moveMouse = () =>
      app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents;
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
      });
    return { mock, page, problems, picture, isFullScreen, pressCtrlAlt, catchOpenedFiles, moveMouse, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
