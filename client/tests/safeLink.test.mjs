// Run: npm run test:unit  (node --test; no extra test framework)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Compile the real source with the project's own TypeScript rather than relying on
// Node's type stripping, which distro-built Node binaries may lack.
const src = readFileSync(new URL('../src/lib/safeLink.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { safeLinkHref } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

test('accepts absolute http(s) links', () => {
  assert.equal(safeLinkHref('https://docs.example.com/vpn'), true);
  assert.equal(safeLinkHref('http://intranet.example.com'), true);
  assert.equal(safeLinkHref('HTTPS://EXAMPLE.COM'), true);
});

test('rejects script-bearing and non-http schemes (audit F-07)', () => {
  for (const href of [
    'javascript:alert(1)',
    'javascript:alert%281%29',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ]) assert.equal(safeLinkHref(href), false, href);
});

test('rejects relative and malformed links', () => {
  for (const href of ['/settings', '//evil.example.com', 'not a url', '']) assert.equal(safeLinkHref(href), false, href);
});
