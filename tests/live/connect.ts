/** Signs in to a real host through the app's screens, for the live tests. */
import type { Page } from 'playwright';
import { formatAddress, parseHostAddress } from '../../src/main/address.ts';
import type { TestServer } from './servers.ts';

const CODE_WAIT_MS = 90_000;

/** Connects and signs in through the screens. Returns the address the app now lists. */
export async function connect(page: Page, server: TestServer): Promise<string> {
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
