/** Starts the built app and signs it in to a fresh mock host. */
import electronPath from 'electron';
import { spawn } from 'node:child_process';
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
  /** The same with Ctrl+Shift. Those two go down first, one after the other, as on a real keyboard. */
  pressCtrlShift(keyCode: 'C' | 'V'): Promise<void>;
  /** Stands in for opening files on this PC, and gives the paths that were asked for. */
  catchOpenedFiles(): Promise<() => Promise<string[]>>;
  /** Stands in for the question about a link and for the browser. Gives what was asked and opened. */
  catchLinks(answer: 'Open' | 'Cancel'): Promise<() => Promise<{ asked: string[]; opened: string[] }>>;
  /**
   * Stands in for this PC's clipboard and for the questions about it, so that tests never touch the
   * real one. `answers` gives the answer to each question in turn.
   */
  catchClipboard(...answers: ('Share' | 'Paste' | 'Cancel')[]): Promise<{
    copy(text: string): Promise<void>;
    text(): Promise<string>;
    asked(): Promise<string[]>;
    /** Adds answers to later questions. Without any left, the answer is Cancel. */
    answer(...more: ('Share' | 'Paste' | 'Cancel')[]): Promise<void>;
    /** The smaller text of the last question. */
    detail(): Promise<string>;
  }>;
  minimize(): Promise<void>;
  isMinimized(): Promise<boolean>;
  /** Starts the app again with the same settings folder, and gives its exit code. */
  openSecondCopy(): Promise<number | null>;
  /** Moves the window off the screen or back, so that nobody's real mouse can reach it. */
  moveOffScreen(away: boolean): Promise<void>;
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

/**
 * `settings` is what the app finds saved from an earlier run. `folder` is this project's folder, for
 * a test that needs it spelled in another way.
 */
export async function startApp(
  prepare?: (mock: MockHost) => void,
  settings?: object,
  folder?: string,
): Promise<RunningApp> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'client-ui-'));
  fs.mkdirSync('test-results', { recursive: true });
  const mock = await startMockHost();
  prepare?.(mock);
  if (settings) fs.writeFileSync(path.join(profile, 'hosts.json'), JSON.stringify(settings));
  const app = await _electron.launch({
    executablePath: electronPath as unknown as string,
    args: ['.', `--user-data-dir=${profile}`],
    ...(folder && { cwd: folder }),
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
    const pressCtrlShift = (key: 'C' | 'V') =>
      app.evaluate(({ BrowserWindow }, letter) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents;
        const press = (type: 'keyDown' | 'keyUp', keyCode: string, ...modifiers: ('control' | 'shift')[]) =>
          contents.sendInputEvent({ type, keyCode, modifiers });
        press('keyDown', 'Control', 'control');
        press('keyDown', 'Shift', 'control', 'shift');
        press('keyDown', letter, 'control', 'shift');
        press('keyUp', letter, 'control', 'shift');
        press('keyUp', 'Shift', 'control');
        press('keyUp', 'Control');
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
    const catchLinks = async (answer: 'Open' | 'Cancel') => {
      const links = await app.evaluateHandle(({ dialog, shell }, choice) => {
        const seen = { asked: [] as string[], opened: [] as string[] };
        dialog.showMessageBox = (async (_window: unknown, { detail, buttons }: Electron.MessageBoxOptions) => {
          seen.asked.push(detail!.split('\n')[0]!);
          return { response: buttons!.indexOf(choice), checkboxChecked: false };
        }) as typeof dialog.showMessageBox;
        shell.openExternal = async (address) => void seen.opened.push(address);
        return seen;
      }, answer);
      return () => links.jsonValue();
    };
    const catchClipboard = async (...answers: ('Share' | 'Paste' | 'Cancel')[]) => {
      const stand = await app.evaluateHandle(({ clipboard, dialog }, choices) => {
        const state = { text: '', asked: [] as string[], detail: '', choices };
        clipboard.readText = async () => state.text;
        clipboard.writeText = async (text) => void (state.text = text);
        dialog.showMessageBox = (async (_window: unknown, { message, detail, buttons }: Electron.MessageBoxOptions) => {
          state.asked.push(message);
          state.detail = detail!;
          if (buttons!.length === 1) return { response: 0, checkboxChecked: false };
          return { response: buttons!.indexOf(choices.shift() ?? 'Cancel'), checkboxChecked: false };
        }) as typeof dialog.showMessageBox;
        return state;
      }, answers);
      return {
        copy: (text: string) => stand.evaluate((state, copied) => void (state.text = copied), text),
        text: () => stand.evaluate((state) => state.text),
        asked: () => stand.evaluate((state) => state.asked),
        detail: () => stand.evaluate((state) => state.detail),
        answer: (...more: string[]) => stand.evaluate((state, added) => void (state.choices as string[]).push(...added), more),
      };
    };
    const minimize = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize());
    const isMinimized = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMinimized());
    const openSecondCopy = () =>
      new Promise<number | null>((resolve, reject) => {
        const copy = spawn(electronPath as unknown as string, ['.', `--user-data-dir=${profile}`], {
          stdio: 'ignore',
        });
        const timer = setTimeout(() => {
          copy.kill();
          reject(new Error('The second copy stayed open.'));
        }, 10_000);
        copy.on('exit', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
    const moveOffScreen = (away: boolean) =>
      app.evaluate(({ BrowserWindow }, off) => {
        const appWindow = BrowserWindow.getAllWindows()[0]!;
        if (off) appWindow.setPosition(-10_000, -10_000);
        else appWindow.center();
      }, away);
    const moveMouse = () =>
      app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents;
        contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
      });
    return {
      mock,
      page,
      problems,
      picture,
      isFullScreen,
      pressCtrlAlt,
      pressCtrlShift,
      catchOpenedFiles,
      catchLinks,
      catchClipboard,
      minimize,
      isMinimized,
      openSecondCopy,
      moveOffScreen,
      moveMouse,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
