import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVersion, setVersion, validVersion } from './version.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'b2b-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'VERSION'), 'v-01-12-26\n');
  for (const component of ['client', 'server']) {
    mkdirSync(join(root, component));
    writeFileSync(join(root, component, 'package.json'), JSON.stringify({ name: component, version: 'v-01-12-26', dependencies: { example: '^3.0.0' } }));
    writeFileSync(join(root, component, 'package-lock.json'), JSON.stringify({ version: 'v-01-12-26', packages: { '': { version: 'v-01-12-26' }, 'node_modules/example': { version: '3.0.0' } } }));
  }
  mkdirSync(join(root, 'server/src'));
  writeFileSync(join(root, 'server/src/product-version.json'), '{"version":"v-01-12-26"}\n');
  return root;
}

test('accepts v-nn-nn-YY format and rejects invalid formats', () => {
  for (const value of ['v-00-01-26', 'v-01-12-26', 'v-15-09-27']) assert.equal(validVersion(value), true);
  for (const value of ['2.0.0', 'v1-12-26', 'v-1-12-26', 'v-01-2-26', 'v-01-12-2026', '01-12-26']) assert.equal(validVersion(value), false);
});

test('updates product and package metadata while preserving dependencies', t => {
  const root = fixture(t);
  setVersion(root, 'v-02-12-26');
  assert.equal(checkVersion(root), 'v-02-12-26');
  assert.equal(JSON.parse(readFileSync(join(root, 'client/package-lock.json'))).packages['node_modules/example'].version, '3.0.0');
  assert.equal(JSON.parse(readFileSync(join(root, 'server/package.json'))).dependencies.example, '^3.0.0');
});

test('detects drift and mismatched Git release tags', t => {
  const root = fixture(t);
  assert.throws(() => checkVersion(root, 'v-02-12-26'), /tag/);
  assert.equal(checkVersion(root, 'v-01-12-26'), 'v-01-12-26');
  writeFileSync(join(root, 'server/src/product-version.json'), '{"version":"v-09-12-26"}');
  assert.throws(() => checkVersion(root), /product-version/);
});

test('invalid versions or incomplete metadata fail before writing', t => {
  const root = fixture(t);
  assert.throws(() => setVersion(root, '2.0.0'), /Invalid/);
  rmSync(join(root, 'client/package-lock.json'));
  assert.throws(() => setVersion(root, 'v-02-12-26'));
  assert.equal(readFileSync(join(root, 'VERSION'), 'utf8'), 'v-01-12-26\n');
  assert.equal(JSON.parse(readFileSync(join(root, 'server/package.json'))).version, 'v-01-12-26');
});
