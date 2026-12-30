import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { metafile: { inputs } } = await build({
  entryPoints: ['src/index.js'],
  bundle: true,
  format: 'esm',
  write: false,
  metafile: true,
});

test('Worker imports have no cycles', () => {
  const visited = new Set();
  function visit(file, parents) {
    if (visited.has(file)) return;
    const chain = [...parents, file];
    assert.ok(!parents.includes(file), chain.join(' -> '));
    for (const dependency of inputs[file].imports) visit(dependency.path, chain);
    visited.add(file);
  }
  visit('src/index.js', []);
});

test('Only adapters depend on HTTP routes or Telegram transport', () => {
  for (const [file, source] of Object.entries(inputs)) {
    if (file === 'src/index.js' || /^src\/(api|bot)\//.test(file)) continue;
    for (const { path } of source.imports) {
      assert.doesNotMatch(path, /^src\/(api\/|bot\/|integrations\/telegram\.js$)/,
        file + ' imports ' + path);
    }
  }
});

test('Storage modules do not depend on features or external clients', () => {
  for (const [file, source] of Object.entries(inputs)) {
    if (!file.startsWith('src/repositories/')) continue;
    for (const { path } of source.imports) {
      assert.doesNotMatch(path, /^src\/(features|integrations)\//, file + ' imports ' + path);
    }
  }
});
