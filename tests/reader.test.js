const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isbn13, isbn10, createBookProperties, updateProperties, makeBooksService, bookFromPage } = require('../lib/reader/books');
const { createHandler } = require('../lib/reader/api');
const { createLookup } = require('../lib/reader/lookup');
const db = '11111111-1111-1111-1111-111111111111';
const id = '22222222-2222-2222-2222-222222222222';
const base = { title: 'A book', authors: 'Author One; Author Two', isbn: '0-306-40615-2', format: 'PAPERBACK', total: 300, cover: 'https://covers.openlibrary.org/b/id/1-L.jpg' };
const book = { format: 'PAPERBACK', start: '2026-12-01', finish: '', total: 300 };
const page = (overrides = {}) => ({ id, parent: { database_id: db }, last_edited_time: '2026-12-01T00:00:00Z', properties: {
  Title: { title: [{ plain_text: 'A book' }] }, Format: { select: { name: 'PAPERBACK' } },
  'Date Start': { date: { start: '2026-12-01' } }, 'Date Finish': { date: null },
  'Page Total': { number: 300 }, ISBN: { type: 'number', number: 9780306406157 },
}, ...overrides });

test('ISBNs validate check digits and normalize ten-digit editions to thirteen', () => {
  assert.equal(isbn13('0-306-40615-2'), '9780306406157');
  assert.equal(isbn10('9780306406157'), '0306406152');
  assert.equal(isbn13('080442957X'), '9780804429573');
  for (const invalid of ['9780306406158', '0306406153', '123', 'not an ISBN', '9770306406158']) assert.throws(() => isbn13(invalid));
});
test('new book creates existing Notion fields without starting it', () => {
  const { properties } = createBookProperties(base);
  assert.equal(properties.ISBN.number, 9780306406157);
  assert.deepEqual(properties['Author(s)'].multi_select, [{ name: 'Author One' }, { name: 'Author Two' }]);
  assert.equal(properties.Own.checkbox, true);
  assert.equal(properties['Date Start'], undefined);
  assert.equal(properties.Cover, undefined);
  assert.equal(createBookProperties(base).cover, base.cover);
  assert.deepEqual(createBookProperties({ ...base, publishers: 'Example, Inc.; Second Press' }).properties.Publishers.multi_select, [{ name: 'Example Inc.' }, { name: 'Second Press' }]);
  assert.equal(createBookProperties({ ...base, format: 'AUDIO', total: 610 }).properties['Minutes Total'].number, 610);
  assert.equal(createBookProperties(base, 'rich_text').properties.ISBN.rich_text[0].text.content, '9780306406157');
  assert.throws(() => createBookProperties({ ...base, cover: 'file:///etc/passwd' }));
  assert.throws(() => createBookProperties({ ...base, authors: 'Last, First' }));
});
test('start, read, finish and audio updates target the correct fields', () => {
  const started = updateProperties('start', { position: 12, date: '2026-12-02' }, { ...book, start: '' });
  assert.equal(started['Date Start'].date.start, '2026-12-02'); assert.equal(started['Pages Read'].number, 12);
  assert.deepEqual(updateProperties('read', { position: 50 }, book), { 'Pages Read': { number: 50 } });
  const finished = updateProperties('finish', { date: '2026-12-29', rating: 4 }, book);
  assert.equal(finished['Pages Read'].number, 300); assert.equal(finished.Stars.select.name, '⭐⭐⭐⭐');
  const audio = updateProperties('finish', { date: '2026-12-29', total: 999, rating: 3 }, { ...book, format: 'AUDIO', total: 640 });
  assert.equal(audio['Minutes Read'].number, 640); assert.equal(audio['Minutes Total'], undefined); assert.equal(audio.Stars.select.name, '⭐⭐⭐');
});
test('invalid reading transitions and dates cannot write', () => {
  for (const [action, input, existing] of [
    ['finish', { date: '2026-12-29', rating: '' }, book], ['finish', { rating: 4 }, book],
    ['finish', { date: '2026-12-29', rating: 2.5 }, book],
    ['read', { position: 301 }, book], ['read', { position: -1 }, book],
    ['read', { position: 5 }, { ...book, start: '' }], ['start', { position: 0, date: '2026-12-29' }, book],
    ['finish', { date: '2026-11-30' }, book], ['finish', { date: '2026-02-30' }, book],
    ['finish', { date: '2026-12-29', rating: 6 }, book], ['finish', { date: '2026-12-29' }, { ...book, total: null }],
    ['read', { position: 3 }, { ...book, finish: '2026-12-20' }],
  ]) assert.throws(() => updateProperties(action, input, existing));
});
test('service enforces database ownership and freshness, then performs one update', async () => {
  let current = page(); const updates = [];
  const service = makeBooksService({ databaseId: db, wait: async () => {}, client: { pages: { retrieve: async () => current } }, writeClient: { pages: { update: async args => { updates.push(args); return current; } } } });
  await assert.rejects(service.update('read', { id, edited: 'old', position: 1 }), /changed/);
  current = page({ parent: { database_id: 'another-database' } });
  await assert.rejects(service.update('read', { id, edited: current.last_edited_time, position: 1 }), /not found/);
  current = page({ archived: true });
  await assert.rejects(service.update('read', { id, edited: current.last_edited_time, position: 1 }), /not found/);
  current = page();
  await service.update('finish', { id, edited: current.last_edited_time, date: '2026-12-29', rating: 5 });
  assert.equal(updates.length, 1); assert.equal(updates[0].properties['Pages Read'].number, 300);
});
test('duplicate ISBN prevents creation; list pagination includes the complete result', async () => {
  let created = 0; let calls = 0;
  const service = makeBooksService({ databaseId: db, wait: async () => {}, client: {
    databases: { retrieve: async () => ({ properties: { ISBN: { type: 'number' } } }), query: async args => { calls++; return { results: [page()], has_more: !args.start_cursor, next_cursor: args.start_cursor ? null : 'next' }; } },
    pages: { create: async () => { created++; return page(); } },
  } });
  await assert.rejects(service.create(base), /already in your library/); assert.equal(created, 0);
  calls = 0; const books = await service.list('reading'); assert.equal(books.length, 2); assert.equal(calls, 2);
  assert.equal(bookFromPage(page()).isbn, '9780306406157');
});
const env = { BOOKS_APP_KEY: 'a'.repeat(43), BOOKS_APP_ORIGIN: 'https://reader.example' };
const event = (body, cookie = '', headers = {}) => ({ httpMethod: 'POST', headers: { origin: env.BOOKS_APP_ORIGIN, 'x-reader-request': '1', 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(body) });
test('API requires a signed session, correct origin and explicit JSON request', async () => {
  let reads = 0; const handler = createHandler({ env, service: { list: async () => { reads++; return []; } } });
  assert.equal((await handler(event({ action: 'list', state: 'reading' }))).statusCode, 401);
  assert.equal((await handler(event({ action: 'login', key: 'wrong' }))).statusCode, 401);
  assert.equal((await handler(event({ action: 'login', key: env.BOOKS_APP_KEY }, '', { origin: 'https://evil.example' }))).statusCode, 403);
  const login = await handler(event({ action: 'login', key: env.BOOKS_APP_KEY }));
  assert.equal(login.statusCode, 200); assert.match(login.headers['Set-Cookie'], /HttpOnly; SameSite=Strict/); assert.match(login.headers['Set-Cookie'], /Secure/);
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  assert.equal((await handler(event({ action: 'list', state: 'reading' }, cookie))).statusCode, 200); assert.equal(reads, 1);
  assert.equal((await handler(event({ action: 'list' }, cookie, { 'x-reader-request': '' }))).statusCode, 403);
  assert.equal((await handler(event({ action: 'list' }, cookie + 'tampered'))).statusCode, 401);
  assert.equal((await handler(event({ action: 'logout' }, cookie))).headers['Set-Cookie'].includes('Max-Age=0'), true);
});
test('API is closed without configuration, expired sessions fail, provider errors are safe', async () => {
  assert.equal((await createHandler({ env: {} })(event({ action: 'session' }))).statusCode, 503);
  const issued = createHandler({ env, now: () => 0 });
  const login = await issued(event({ action: 'login', key: env.BOOKS_APP_KEY }));
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  assert.equal((await createHandler({ env })(event({ action: 'session' }, cookie))).statusCode, 401);
  const handler = createHandler({ env, service: { list: async () => { const e = new Error('private internal data'); e.code = 'restricted_resource'; throw e; } } });
  const fresh = await handler(event({ action: 'login', key: env.BOOKS_APP_KEY }));
  const result = await handler(event({ action: 'list' }, fresh.headers['Set-Cookie'].split(';')[0]));
  assert.equal(result.statusCode, 403); assert.doesNotMatch(result.body, /private internal data/);
});
test('lookup caches exact ISBN metadata and allows manual entry when providers fail', async () => {
  let calls = 0;
  const lookup = createLookup({ fetcher: async () => { calls++; return { ok: true, json: async () => ({ 'ISBN:9780306406157': { title: 'A book', authors: [{ name: 'Author' }], publishers: [{ name: 'Example Press' }], number_of_pages: 300 } }) }; } });
  assert.equal((await lookup('0306406152')).books[0].isbn, '9780306406157');
  assert.equal((await lookup('9780306406157')).books[0].publishers, 'Example Press'); assert.equal(calls, 1);
  const fallback = createLookup({ fetcher: async () => { throw new Error(); } });
  const result = await fallback('9780306406157'); assert.deepEqual(result.books, []); assert.equal(result.warnings.length, 1);
});

test('read-only connection performs every read; only explicit saves use the writer', async () => {
  const readCalls = []; const writes = [];
  const reader = {
    databases: {
      retrieve: async () => { readCalls.push('schema'); return { properties: { ISBN: { type: 'number' } } }; },
      query: async () => { readCalls.push('query'); return { results: [], has_more: false }; },
    },
    pages: { retrieve: async () => { readCalls.push('page'); return page(); } },
  };
  const writer = { fileUploads: { create: async () => ({ id: 'upload', status: 'uploaded', content_type: 'image/jpeg', filename: 'cover.jpg' }) }, pages: {
    create: async args => { writes.push({ type: 'create', args }); return page(); },
    update: async args => { writes.push({ type: 'update', args }); return page(); },
  } };
  const service = makeBooksService({ databaseId: db, client: reader, writeClient: writer, wait: async () => {} });
  await service.list('reading'); await service.duplicates(base.isbn);
  assert.equal(writes.length, 0);
  await service.create(base);
  await service.update('read', { id, edited: page().last_edited_time, position: 50 });
  assert.deepEqual(writes.map(w => w.type), ['create', 'update']);
  assert.equal(writes[0].args.parent.database_id, db);
  assert.ok(readCalls.includes('schema')); assert.ok(readCalls.includes('page'));
});

test('missing write token keeps reads available and never falls back to the read token', async () => {
  const client = {
    databases: {
      retrieve: async () => ({ properties: { ISBN: { type: 'number' } } }),
      query: async () => ({ results: [], has_more: false }),
    },
    pages: {
      retrieve: async () => page(),
      create: async () => assert.fail('Read-only client must never create'),
      update: async () => assert.fail('Read-only client must never update'),
    },
  };
  const service = makeBooksService({ databaseId: db, client, wait: async () => {} });
  assert.deepEqual(await service.list('reading'), []);
  await assert.rejects(service.create(base), e => e.status === 503 && /write connection/.test(e.message));
  await assert.rejects(service.update('read', { id, edited: page().last_edited_time, position: 20 }), e => e.status === 503);
});

test('cover is imported before creating a book and saved as a Notion file upload', async () => {
  const operations = []; let created;
  const reader = { databases: {
    retrieve: async () => ({ properties: { ISBN: { type: 'number' } } }),
    query: async () => ({ results: [], has_more: false }),
  } };
  const writer = {
    fileUploads: {
      create: async args => { operations.push('import'); assert.equal(args.external_url, base.cover); assert.equal(args.mode, 'external_url'); return { id: 'upload-id', status: 'pending' }; },
      retrieve: async () => { operations.push('upload-status'); return { id: 'upload-id', status: 'uploaded', content_type: 'image/jpeg', filename: 'cover.jpg' }; },
    },
    pages: { create: async args => { operations.push('create'); created = args; return page(); } },
  };
  const service = makeBooksService({ databaseId: db, client: reader, writeClient: writer, wait: async () => {} });
  await service.create({ ...base, publishers: 'Example Press' });
  assert.deepEqual(operations, ['import', 'upload-status', 'create']);
  assert.deepEqual(created.properties.Cover.files, [{ name: 'cover.jpg', type: 'file_upload', file_upload: { id: 'upload-id' } }]);
  assert.equal(created.properties.Publishers.multi_select[0].name, 'Example Press');
});

test('failed, unfinished and non-image cover imports never create a book', async () => {
  for (const upload of [
    { status: 'failed' }, { status: 'pending' }, { status: 'uploaded', content_type: 'application/pdf' },
  ]) {
    const reader = { databases: { retrieve: async () => ({ properties: { ISBN: { type: 'number' } } }), query: async () => ({ results: [], has_more: false }) } };
    const writer = { fileUploads: { create: async () => ({ id: 'upload', ...upload }), retrieve: async () => ({ id: 'upload', ...upload }) }, pages: { create: async () => assert.fail('Book must not be created on import failure') } };
    const service = makeBooksService({ databaseId: db, client: reader, writeClient: writer, wait: async () => {} });
    await assert.rejects(service.create(base), /No book was added/);
  }
});

test('Google Books fallback includes publisher; title search avoids ambiguous editions', async () => {
  const google = createLookup({ googleKey: 'test', fetcher: async url => ({ ok: true, json: async () => url.includes('googleapis') ? { items: [{ volumeInfo: { title: 'A book', authors: ['Writer'], publisher: 'Google Press' } }] } : {} }) });
  assert.equal((await google('9780306406157')).books[0].publishers, 'Google Press');
  const search = createLookup({ fetcher: async () => ({ ok: true, json: async () => ({ docs: [{ title: 'One publisher', publisher: ['Single Press'] }, { title: 'Multiple editions', publisher: ['One', 'Two'] }] }) }) });
  const result = await search('book title');
  assert.equal(result.books[0].publishers, 'Single Press');
  assert.equal(result.books[1].publishers, '');
});

test('audiobooks keep independent page and minute totals and credit pages from listening progress', () => {
  const { properties } = createBookProperties({ ...base, format: 'AUDIO', total: 600, pageTotal: 301 });
  assert.equal(properties['Minutes Total'].number, 600);
  assert.equal(properties['Page Total'].number, 301);
  assert.throws(() => createBookProperties({ ...base, format: 'AUDIO', pageTotal: -1 }));
  const audio = { ...book, format: 'AUDIO', total: 600, pageTotal: 301 };
  for (const [minutes, pages] of [[0, 0], [150, 75], [300, 151], [600, 301]]) {
    const props = updateProperties('read', { position: minutes }, audio);
    assert.equal(props['Minutes Read'].number, minutes);
    assert.equal(props['Pages Read'].number, pages);
    assert.equal(props['Page Total'], undefined);
  }
  const started = updateProperties('start', { position: 300, date: '2026-12-29', pageTotal: 999 }, { ...audio, start: '' });
  assert.equal(started['Pages Read'].number, 151);
  assert.equal(started['Page Total'], undefined);
  const finished = updateProperties('finish', { date: '2026-12-29', rating: 5 }, audio);
  assert.equal(finished['Minutes Read'].number, 600);
  assert.equal(finished['Pages Read'].number, 301);
  const added = updateProperties('read', { position: 300, pageTotal: 320 }, { ...audio, pageTotal: null });
  assert.equal(added['Page Total'].number, 320);
  assert.equal(added['Pages Read'].number, 160);
  assert.equal(updateProperties('read', { position: 300 }, { ...audio, pageTotal: null })['Pages Read'], undefined);
  assert.equal(updateProperties('read', { position: 300 }, { ...audio, total: null })['Pages Read'], undefined);
  assert.equal(updateProperties('read', { position: 300, pageTotal: '' }, audio)['Pages Read'].number, null);
  const saved = bookFromPage(page({ properties: { Format: { select: { name: 'AUDIO' } }, 'Page Total': { number: 301 }, 'Minutes Total': { number: 600 } } }));
  assert.equal(saved.total, 600); assert.equal(saved.pageTotal, 301);
});
