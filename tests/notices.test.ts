import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { buildInstallerText, buildNotices, INSTALLER_FILE, NOTICES_FILE } from '../scripts/notices.ts';

test('the third-party notices match the components the app ships', () => {
  const saved = fs.readFileSync(NOTICES_FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(saved === buildNotices(), 'Out of date. Run: npm run notices');
  for (const part of ['Mozilla Public License', 'Widget Workshop', 'Jef Poskanzer', 'Vitaly Puzrin', 'Microsoft', 'Meta Platforms', 'Luigi Pinca', 'John Gruber', 'Johannes Passing', 'Tailwind Labs', 'Pictogrammers', 'Apache License', 'Miklos Szeredi', 'GNU LESSER GENERAL PUBLIC LICENSE', 'Dave Vasilevsky', 'Mark Adler', 'Daan Leijen', 'Rich Felker', 'Simon Peter']) {
    assert.ok(saved.includes(part), part);
  }
});

test('the installer shows the current licence', () => {
  const saved = fs.readFileSync(INSTALLER_FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(saved === buildInstallerText(), 'Out of date. Run: npm run notices');
  assert.ok(saved.includes(fs.readFileSync('LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()));
  // The installer would show anything else as the wrong letters.
  assert.match(saved, /^[\x20-\x7e\n]*$/);
});
