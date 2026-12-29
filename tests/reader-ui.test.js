const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('src/reader/index.njk', 'utf8').replace(/^---[\s\S]*?---\s*/, '');
const script = fs.readFileSync('src/assets/reader/reader.js', 'utf8');
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(r => setTimeout(r, 5)); }
  throw new Error('UI did not reach the expected state');
}
function setup(handler) {
  const dom = new JSDOM(html, { url: 'https://reader.example/reader/', runScripts: 'outside-only' });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.fetch = async (url, options) => {
    const result = await handler(JSON.parse(options.body));
    return { ok: (result.status || 200) < 400, status: result.status || 200, json: async () => result.body };
  };
  w.eval(script);
  return { dom, w, $: id => w.document.getElementById(id), submit: form => form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })) };
}
const existing = { id: 'book', edited: 'version', title: '<img src=x onerror=alert(1)>', authors: ['Author'], position: 12, total: 100, format: 'PAPERBACK', start: '2026-12-01', finish: '', own: true };

test('sign in loads books and progress form saves the absolute page', async t => {
  const requests = [];
  const ui = setup(async input => {
    requests.push(input);
    if (input.action === 'session') return { status: 401, body: { error: 'Sign in' } };
    if (input.action === 'list') return { body: { books: [existing] } };
    return { body: { ok: true, book: existing } };
  }); t.after(() => ui.dom.window.close());
  const { $, submit } = ui;
  await until(() => requests.length === 1);
  $('access-key').value = 'test-private-key'; submit($('login-form'));
  await until(() => $('book-list').querySelector('button'));
  assert.equal($('library-panel').hidden, false);
  assert.equal($('book-list').querySelector('h3').textContent, existing.title);
  assert.equal($('book-list').querySelector('h3 img'), null);
  await until(() => !$('login-form').querySelector('button').disabled);
  $('book-list').querySelector('button').click();
  assert.equal($('book-dialog').open, true);
  $('update-form').elements.position.value = '42';
  $('update-form').elements.position.dispatchEvent(new ui.w.Event('input', { bubbles: true }));
  assert.equal($('progress-percent').textContent, '42%');
  assert.equal($('book-progress').value, 42);
  assert.equal($('update-form').elements.total.readOnly, true);
  submit($('update-form'));
  await until(() => requests.some(r => r.action === 'read'));
  const write = requests.find(r => r.action === 'read'); assert.equal(write.position, 42); assert.equal(write.edited, 'version');
  await until(() => !$('save-update').disabled);
  assert.equal($('book-dialog').open, false);
});

test('single lookup fills the form without creating; finish preserves a known audio total', async t => {
  const requests = [];
  const ui = setup(async input => {
    requests.push(input);
    if (input.action === 'list') return { body: { books: [{ ...existing, format: 'AUDIO', total: 610 }] } };
    if (input.action === 'lookup') return { body: { books: [{ title: 'New book', authors: 'Writer', publishers: 'Example Press', isbn: '9780306406157', total: 300, format: 'PAPERBACK' }], duplicates: [], warnings: [] } };
    return { body: { ok: true, book: { title: 'New book' } } };
  }); t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  w.document.querySelector('[data-action="new"]').click();
  assert.equal(w.document.activeElement, $('query'));
  $('query').value = '9780306406157'; submit($('lookup-form'));
  await until(() => !$('new-form').hidden);
  assert.equal($('lookup-results').hidden, true);
  assert.equal(requests.some(r => r.action === 'create'), false);
  assert.equal($('new-form').hidden, false); assert.equal(requests.some(r => r.action === 'create'), false);
  submit($('new-form'));
  await until(() => requests.some(r => r.action === 'create'));
  assert.equal(requests.find(r => r.action === 'create').title, 'New book');
  assert.equal(requests.find(r => r.action === 'create').publishers, 'Example Press');
  await until(() => !$('new-form').querySelector('[type="submit"]').disabled);
  assert.equal(w.document.activeElement, $('query'));
  w.document.querySelector('[data-action="finish"]').click();
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click();
  assert.equal($('update-form').elements.total.readOnly, true);
  assert.equal($('progress-percent').textContent, '100%');
  assert.equal($('progress-label').textContent, 'On finish');
  $('update-form').elements.rating.value = '5'; submit($('update-form'));
  await until(() => requests.some(r => r.action === 'finish'));
  assert.equal(requests.find(r => r.action === 'finish').total, 610);
  await until(() => !$('save-update').disabled);
});

test('failed saves retain inputs and offer refresh instead of reporting success', async t => {
  const ui = setup(async input => {
    if (input.action === 'list') return { body: { books: [existing] } };
    if (input.action === 'read') return { status: 409, body: { error: 'Book changed. Refresh before saving.' } };
    return { body: { ok: true } };
  }); t.after(() => ui.dom.window.close());
  const { $, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click(); $('update-form').elements.position.value = '55'; submit($('update-form'));
  await until(() => !$('dialog-error').hidden);
  assert.equal($('book-dialog').open, true); assert.equal($('update-form').elements.position.value, '55');
  assert.equal($('reload-book').hidden, false);
  await until(() => !$('save-update').disabled);
});

test('a new lookup clears the previous form, multiple matches need selection, and old responses cannot overwrite it', async t => {
  const pending = new Map();
  const ui = setup(async input => {
    if (input.action === 'list') return { body: { books: [] } };
    if (input.action === 'lookup') return new Promise(resolve => pending.set(input.query, resolve));
    return { body: { ok: true } };
  }); t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  const result = books => ({ body: { books, duplicates: [], warnings: [] } });
  const first = { title: 'First book', authors: 'First author', format: 'PAPERBACK' };
  await until(() => $('list-count').textContent === '0 books');
  w.document.querySelector('[data-action="new"]').click();
  assert.equal(w.document.activeElement, $('query'));
  $('query').value = 'first'; submit($('lookup-form'));
  await until(() => pending.has('first'));
  pending.get('first')(result([first]));
  await until(() => !$('new-form').hidden);
  assert.equal($('new-form').elements.title.value, 'First book');
  $('query').value = 'second'; submit($('lookup-form'));
  assert.equal($('new-form').hidden, true);
  assert.equal($('new-form').elements.title.value, '');
  assert.equal($('lookup-results').hidden, true);
  await until(() => pending.has('second'));
  pending.get('second')(result([{ ...first, title: 'Second edition A' }, { ...first, title: 'Second edition B' }]));
  await until(() => $('lookup-results').children.length === 2);
  assert.equal($('new-form').hidden, true);
  $('lookup-results').lastElementChild.click();
  assert.equal($('new-form').elements.title.value, 'Second edition B');
  assert.equal($('lookup-results').hidden, true);

  $('query').value = 'slow'; submit($('lookup-form'));
  await until(() => pending.has('slow'));
  $('query').value = 'latest'; submit($('lookup-form'));
  await until(() => pending.has('latest'));
  pending.get('latest')(result([{ ...first, title: 'Latest book' }]));
  await until(() => $('new-form').elements.title.value === 'Latest book');
  pending.get('slow')(result([first]));
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal($('new-form').elements.title.value, 'Latest book');
  $('scan').click();
  assert.equal($('new-form').hidden, true);
  assert.equal($('lookup-results').hidden, true);
  assert.equal($('new-form').elements.title.value, '');
});

test('modal shows cover, handles missing cover and allows entering an unknown total', async t => {
  const requests = [];
  const ui = setup(async input => {
    requests.push(input);
    if (input.action === 'list') return { body: { books: [{ ...existing, format: 'AUDIO', total: null, cover: 'https://example.com/cover.jpg' }] } };
    return { body: { ok: true } };
  }); t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  w.document.querySelector('[data-action="finish"]').click();
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click();
  assert.equal($('book-cover').getAttribute('src'), 'https://example.com/cover.jpg');
  assert.equal($('book-cover').hidden, false);
  $('book-cover').dispatchEvent(new w.Event('error'));
  assert.equal($('book-cover-fallback').hidden, false);
  assert.equal($('progress-percent').textContent, '—');
  assert.equal($('update-form').elements.total.readOnly, false);
  $('update-form').elements.total.value = '10:30';
  $('update-form').elements.total.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal($('progress-percent').textContent, '100%');
  assert.equal($('progress-position').textContent, '630 / 630 minutes');
  submit($('update-form'));
  await until(() => requests.some(r => r.action === 'finish'));
  assert.equal(requests.find(r => r.action === 'finish').total, 630);
  await until(() => !$('save-update').disabled);
});
