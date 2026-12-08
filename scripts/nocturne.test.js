// Live tests: they call the real Nocturne site and API.
// Run: node --test scripts/nocturne.test.js
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import * as esbuild from 'esbuild';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const filters = { order: { value: 'hyoka', type: 'Picker' } };
let plugin;

before(async () => {
  const { outputFiles } = await esbuild.build({
    entryPoints: [path.join(root, 'plugins/japanese/Nocturne.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    alias: {
      '@libs': path.join(root, 'src/libs'),
      '@': path.join(root, 'src'),
    },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  plugin = module.exports.default;
});

test('pages past the API limit are empty', async () => {
  assert.deepEqual(await plugin.popularNovels(101, { filters }), []);
});

test('short story has one readable chapter', async () => {
  const novel = await plugin.parseNovel('/n2666gp/');
  assert.equal(novel.chapters.length, 1);
  assert.equal(novel.status, 'Completed');
  const html = await plugin.parseChapter(novel.chapters[0].path);
  assert.ok(html.length > 200);
});

test('long serial keeps every chapter in order', async () => {
  const { chapters } = await plugin.parseNovel('/n9598df/');
  assert.ok(chapters.length >= 314);
  assert.equal(chapters[0].path, '/n9598df/1/');
  assert.equal(chapters[100].path, '/n9598df/101/');
});

test('unknown novel fails with a message', async () => {
  await assert.rejects(plugin.parseNovel('/n0000zz/'), /見つかりません/);
});

test('search term is URL encoded', async () => {
  // Unencoded "&" would cut the term short and match a different set.
  const both = await plugin.searchNovels('ハーレム&存在しない語zzqq', 1);
  assert.deepEqual(both, []);
  const found = await plugin.searchNovels('異世界 ハーレム', 1);
  assert.ok(found.length > 0);
  assert.ok(found.every(n => /^\/n\w+\/$/.test(n.path)));
});
