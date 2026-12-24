import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { buildNotices, NOTICES_FILE } from '../scripts/notices.ts';

test('the third-party notices match the components the app ships', () => {
  const saved = fs.readFileSync(NOTICES_FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(saved === buildNotices(), 'Out of date. Run: npm run notices');
  for (const part of ['Mozilla Public License', 'Widget Workshop', 'Jef Poskanzer', 'Vitaly Puzrin', 'Microsoft', 'Meta Platforms', 'Luigi Pinca', 'Johannes Passing', 'Tailwind Labs', 'Pictogrammers', 'Apache License']) {
    assert.ok(saved.includes(part), part);
  }
});
