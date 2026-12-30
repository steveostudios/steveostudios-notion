const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const cover = require('../src/assets/js/book-cover');
const shortcode = require('../src/utils/shortcodes/book-cover');

test('shared cover escapes metadata and keeps links out of Reader buttons', () => {
  const book = { title: '<img onerror="alert(1)">', cover: 'https://example.com/cover.jpg?x=" onerror="alert(1)', format: 'AUDIO', pageTotal: 300, slug: 'example' };
  const dom = new JSDOM(cover.box(book));
  assert.equal(dom.window.document.querySelectorAll('img').length, 1);
  assert.equal(dom.window.document.querySelector('img').getAttribute('onerror'), null);
  assert.equal(dom.window.document.querySelector('img').alt, book.title);
  assert.equal(dom.window.document.querySelector('a'), null);
  assert.ok(dom.window.document.querySelector('.audiobook-badge'));
  const publicCover = new JSDOM(shortcode(book));
  assert.equal(publicCover.window.document.querySelector('a').getAttribute('href'), '/book/example');
  const missing = new JSDOM(cover.box({ title: 'Missing', cover: 'javascript:alert(1)' }));
  assert.equal(missing.window.document.querySelector('img').hidden, true);
  assert.equal(missing.window.document.querySelector('.book-cover-fallback').hidden, false);
  dom.window.close(); publicCover.window.close(); missing.window.close();
});
