const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Content-specific filenames prevent cached Reader scripts from running against
// a newer page. Keep the original assets for older open pages and the public site.
function readerAssets(root = path.resolve(__dirname, '../..')) {
  const urls = [
    '/assets/css/tokens.css', '/assets/css/typography.css', '/assets/css/book-cover.css',
    '/assets/reader/reader.css', '/assets/js/book-cover.js', '/assets/reader/reader.js',
    '/assets/reader/scanner.js',
  ];
  const versions = {}, copies = {};
  for (const url of urls) {
    const source = url.endsWith('/scanner.js') ? 'node_modules/@zxing/browser/umd/zxing-browser.min.js' : `src${url}`;
    const hash = createHash('sha256').update(fs.readFileSync(path.join(root, source))).digest('hex').slice(0, 16);
    const ext = path.extname(url);
    const versioned = `${url.slice(0, -ext.length)}.${hash}${ext}`;
    versions[url] = versioned;
    copies[source] = versioned.slice(1);
  }
  return { versions, copies };
}
module.exports = { readerAssets };
