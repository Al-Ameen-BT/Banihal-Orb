// Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// push-client.ts touches browser APIs and its one import (the API client, which Node
// cannot resolve) only inside functions, so its pure helpers load fine without it.
const src = readFileSync(new URL('../src/lib/push-client.ts', import.meta.url), 'utf8')
  .replace("import api from '@/lib/api';", '');
const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { sameKey, urlBase64ToUint8Array } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

// VAPID public keys are 65-byte uncompressed P-256 points, served base64url.
const OLD = Buffer.alloc(65, 1).toString('base64url');
const NEW = Buffer.alloc(65, 2).toString('base64url');

test('keeps a subscription made with the current VAPID key', () => {
  const key = urlBase64ToUint8Array(NEW);
  assert.equal(sameKey(key.buffer.slice(0), key), true);
});

test('drops a subscription made with a rotated-out VAPID key', () => {
  assert.equal(sameKey(urlBase64ToUint8Array(OLD).buffer, urlBase64ToUint8Array(NEW)), false);
});

test('keeps the subscription when the browser does not expose its key', () => {
  assert.equal(sameKey(null, urlBase64ToUint8Array(NEW)), true);
});
