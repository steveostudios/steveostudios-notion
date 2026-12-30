const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readerAssets } = require('../lib/reader/assets');

test('Reader fingerprints every script and stylesheet and copies the matching contents', t => {
  const { versions, copies } = readerAssets();
  const html = fs.readFileSync('src/reader/index.njk', 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="({{ '[^']+' \| readerAsset }})"/g)];
  assert.equal(assets.length, Object.keys(versions).length);
  for (const [url, versioned] of Object.entries(versions)) {
    assert.ok(html.includes(`'${url}' | readerAsset`));
    assert.match(versioned, /\.[a-f0-9]{16}\.(js|css)$/);
    assert.ok(Object.values(copies).includes(versioned.slice(1)));
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-assets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const source of Object.keys(copies)) {
    fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
    fs.copyFileSync(source, path.join(root, source));
  }
  fs.appendFileSync(path.join(root, 'src/assets/reader/reader.js'), '\n// changed release\n');
  const changed = readerAssets(root);
  assert.notEqual(changed.versions['/assets/reader/reader.js'], versions['/assets/reader/reader.js']);
  assert.equal(changed.versions['/assets/reader/reader.css'], versions['/assets/reader/reader.css']);
});
