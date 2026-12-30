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
  w.eval(fs.readFileSync('src/assets/js/book-cover.js', 'utf8'));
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
  assert.equal(requests.find(r => r.action === 'finish').position, 610);
  assert.equal(requests.find(r => r.action === 'finish').total, undefined);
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

test('Read shows cover, handles missing cover and allows entering an unknown total', async t => {
  const requests = [];
  const ui = setup(async input => {
    requests.push(input);
    if (input.action === 'list') return { body: { books: [{ ...existing, format: 'AUDIO', total: null, cover: 'https://example.com/cover.jpg' }] } };
    return { body: { ok: true } };
  }); t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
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
  assert.equal($('progress-percent').textContent, '2%');
  assert.equal($('progress-position').textContent, '12 / 630 minutes');
  submit($('update-form'));
  await until(() => requests.some(r => r.action === 'read'));
  assert.equal(requests.find(r => r.action === 'read').total, 630);
  await until(() => !$('save-update').disabled);
});

test('audio progress converts percentage, elapsed and remaining time into minutes', async t => {
  for (const [mode, value, expected] of [['percent', '25.5', 153], ['position', '2:30', 150], ['remaining', '2:30', 450], ['remaining', '0', 600], ['percent', '0', 0], ['percent', '100', 600]]) {
    const requests = [];
    const ui = setup(async input => { requests.push(input); return { body: input.action === 'list' ? { books: [{ ...existing, format: 'AUDIO', total: 600 }] } : { ok: true } }; });
    t.after(() => ui.dom.window.close());
    const { $, w, submit } = ui;
    await until(() => $('book-list').querySelector('button'));
    $('book-list').querySelector('button').click();
    const form = $('update-form'); form.elements.progressMode.value = mode;
    form.elements.progressMode.dispatchEvent(new w.Event('change'));
    assert.equal(form.elements.position.value, '');
    form.elements.position.value = value;
    form.elements.position.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal($('progress-position').textContent, `${expected} / 600 minutes`);
    submit(form); await until(() => requests.some(r => r.action === 'read'));
    assert.equal(requests.find(r => r.action === 'read').position, expected);
    await until(() => !$('save-update').disabled);
  }
});

test('invalid percentages and remaining times do not save', async t => {
  const requests = [];
  const ui = setup(async input => { requests.push(input); return { body: input.action === 'list' ? { books: [{ ...existing, format: 'AUDIO', total: 600 }] } : { ok: true } }; });
  t.after(() => ui.dom.window.close());
  const { $, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click();
  const form = $('update-form');
  for (const [mode, value] of [['percent', '101'], ['percent', '-1'], ['percent', ''], ['remaining', '10:01'], ['remaining', '1:90']]) {
    form.elements.progressMode.value = mode; form.elements.position.value = value; submit(form);
    assert.equal($('dialog-error').hidden, false);
  }
  assert.equal(requests.some(r => r.action === 'read'), false);
});

test('Start uses a read-only total, ebook percentage, and backdrop dismissal', async t => {
  const requests = [];
  const ui = setup(async input => { requests.push(input); return { body: input.action === 'list' ? { books: [{ ...existing, format: 'EBOOK', start: '', total: 320 }] } : { ok: true } }; });
  t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  w.document.querySelector('[data-action="start"]').click();
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click();
  const form = $('update-form'), dialog = $('book-dialog');
  assert.equal(form.elements.total.readOnly, true);
  assert.equal($('position-fields').hidden, false);
  dialog.getBoundingClientRect = () => ({ left: 10, right: 100, top: 10, bottom: 100 });
  for (const type of ['pointerdown', 'click']) dialog.dispatchEvent(new w.MouseEvent(type, { clientX: 50, clientY: 50 }));
  assert.equal(dialog.open, true);
  for (const type of ['pointerdown', 'click']) dialog.dispatchEvent(new w.MouseEvent(type, { clientX: 1, clientY: 1 }));
  assert.equal(dialog.open, false);
  $('book-list').querySelector('button').click();
  form.elements.progressMode.value = 'percent'; form.elements.position.value = '12.5'; submit(form);
  await until(() => requests.some(r => r.action === 'start'));
  assert.equal(requests.find(r => r.action === 'start').position, 40);
  assert.equal(requests.find(r => r.action === 'start').total, undefined);
  await until(() => !$('save-update').disabled);
});

test('Finish hides position fields, requires rating and date, and cannot invent missing totals', async t => {
  const requests = [];
  let total = 100;
  const ui = setup(async input => { requests.push(input); return { body: input.action === 'list' ? { books: [{ ...existing, total }] } : { ok: true } }; });
  t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('book-list').querySelector('button'));
  w.document.querySelector('[data-action="finish"]').click();
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click();
  const form = $('update-form');
  assert.equal($('position-fields').hidden, true);
  assert.equal($('progress-mode-label').hidden, true);
  assert.equal(form.elements.rating.required, true);
  assert.equal(form.elements.date.required, true);
  submit(form); assert.equal($('dialog-error').hidden, false);
  form.elements.rating.value = '4'; form.elements.date.value = ''; submit(form);
  assert.equal(requests.some(r => r.action === 'finish'), false);
  $('close-dialog').click(); total = null; $('refresh').click();
  await until(() => $('book-list').querySelector('button'));
  $('book-list').querySelector('button').click(); form.elements.rating.value = '4'; submit(form);
  assert.match($('dialog-error').textContent, /missing total/);
  assert.equal(requests.some(r => r.action === 'finish'), false);
});

test('changing a lookup to audio keeps its page count separate from duration', async t => {
  const requests = [];
  const ui = setup(async input => {
    requests.push(input);
    if (input.action === 'list') return { body: { books: [] } };
    if (input.action === 'lookup') return { body: { books: [{ title: 'Audio book', authors: 'Writer', total: 320, format: 'PAPERBACK' }], warnings: [], duplicates: [] } };
    return { body: { ok: true, book: { title: 'Audio book' } } };
  }); t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('list-count').textContent === '0 books');
  w.document.querySelector('[data-action="new"]').click(); $('query').value = 'Audio book'; submit($('lookup-form'));
  await until(() => !$('new-form').hidden);
  const form = $('new-form'); form.elements.format.value = 'AUDIO'; form.elements.format.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(form.elements.total.value, '320'); assert.equal($('new-minutes-label').hidden, false);
  form.elements.minutesTotal.value = '10:00'; submit(form);
  await until(() => requests.some(r => r.action === 'create'));
  const write = requests.find(r => r.action === 'create');
  assert.equal(write.total, 600); assert.equal(write.pageTotal, 320);
  await until(() => !form.querySelector('[type=submit]').disabled);
});

test('audio Read can add print pages and previews proportional page credit', async t => {
  const requests = [];
  const ui = setup(async input => { requests.push(input); return { body: input.action === 'list' ? { books: [{ ...existing, format: 'AUDIO', total: 600, pageTotal: null }] } : { ok: true } }; });
  t.after(() => ui.dom.window.close());
  const { $, w, submit } = ui;
  await until(() => $('book-list').querySelector('button')); $('book-list').querySelector('button').click();
  const form = $('update-form');
  assert.equal($('audio-pages-label').hidden, false); assert.equal(form.elements.pageTotal.readOnly, false);
  form.elements.pageTotal.value = '320'; form.elements.progressMode.value = 'percent'; form.elements.position.value = '50';
  form.elements.position.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal($('progress-position').textContent, '300 / 600 minutes · 160 / 320 pages');
  submit(form); await until(() => requests.some(r => r.action === 'read'));
  const write = requests.find(r => r.action === 'read'); assert.equal(write.pageTotal, 320); assert.equal(write.position, 300);
  await until(() => !$('save-update').disabled);
  w.document.querySelector('[data-action="start"]').click(); await until(() => $('book-list').querySelector('button')); $('book-list').querySelector('button').click();
  assert.equal(form.elements.pageTotal.readOnly, true);
  $('close-dialog').click(); w.document.querySelector('[data-action="finish"]').click(); await until(() => $('book-list').querySelector('button')); $('book-list').querySelector('button').click();
  assert.equal($('audio-pages-label').hidden, true);
});

test('shared 3D covers and percentage remain usable across saved list/grid views', async t => {
  const ui = setup(async input => ({ body: input.action === 'list' ? { books: [{ ...existing, title: 'Audio example', format: 'AUDIO', cover: 'https://example.com/cover.jpg', start: input.state === 'unstarted' ? '' : existing.start }] } : { ok: true } }));
  t.after(() => ui.dom.window.close());
  const { $, w } = ui;
  await until(() => $('book-list').querySelector('button'));
  const grid = w.document.querySelector('[data-view="grid"]');
  assert.equal($('book-list').querySelector('.card-percent').textContent, '12%');
  assert.ok($('book-list').querySelector('.book-cover-box-side'));
  assert.ok($('book-list').querySelector('.audiobook-badge'));
  assert.equal($('book-list').querySelector('a'), null);
  const img = $('book-list').querySelector('img'); img.dispatchEvent(new w.Event('error'));
  assert.equal(img.hidden, true); assert.equal($('book-list').querySelector('.book-cover-fallback').hidden, false);
  grid.click(); assert.equal(grid.getAttribute('aria-pressed'), 'true');
  assert.equal($('book-list').classList.contains('grid-view'), true);
  assert.equal(w.localStorage.getItem('reader-book-view'), 'grid');
  $('filter').value = 'no match'; $('filter').dispatchEvent(new w.Event('input'));
  assert.equal($('book-list').querySelectorAll('.book-card').length, 0);
  for (const action of ['finish', 'start', 'read']) {
    w.document.querySelector(`[data-action="${action}"]`).click();
    await until(() => $('book-list').querySelector('button'));
    assert.equal($('book-list').classList.contains('grid-view'), true);
    assert.equal($('book-list').querySelector('.card-percent')?.textContent, action === 'start' ? undefined : '12%');
    $('book-list').querySelector('button').click(); assert.equal($('book-dialog').open, true);
    assert.ok($('modal-cover-container').querySelector('.book-cover-box-side'));
    $('close-dialog').click();
  }
  w.document.querySelector('[data-view="list"]').click();
  assert.equal($('book-list').classList.contains('grid-view'), false);
});
