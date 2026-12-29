const { Client } = require('@notionhq/client');

class AppError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
function isbn13(input) {
  const value = String(input || '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(value)) {
    const sum = [...value].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11) throw new AppError(400, 'That ISBN has an invalid check digit. Please check the number.');
    const base = `978${value.slice(0, 9)}`;
    const check = (10 - [...base].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10) % 10;
    return base + check;
  }
  if (!/^97[89]\d{10}$/.test(value) || [...value].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10) {
    throw new AppError(400, 'Enter a valid ISBN-10 or ISBN-13, or search by title.');
  }
  return value;
}
function isbn10(isbn) {
  if (!isbn.startsWith('978')) return null;
  const base = isbn.slice(3, 12);
  const check = (11 - [...base].reduce((n, c, i) => n + Number(c) * (10 - i), 0) % 11) % 11;
  return base + (check === 10 ? 'X' : check);
}
const text = (value, name, max = 500) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new AppError(400, `${name} is required (up to ${max} characters).`);
  return value.trim();
};
function number(value, name, { optional = false, min = 0 } = {}) {
  if (optional && (value === '' || value == null)) return null;
  if (value === '' || value == null || typeof value === 'boolean') throw new AppError(400, `${name} is required.`);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > 1000000) throw new AppError(400, `${name} must be a whole number from ${min} to 1,000,000.`);
  return n;
}
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AppError(400, 'Choose a valid date.');
  const parsed = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new AppError(400, 'Choose a valid date.');
  return value;
}
function coverUrl(value) {
  if (!value) return '';
  try { const url = new URL(value); if (url.protocol === 'https:' && !url.username && !url.password && value.length <= 2000) return url.href; } catch {}
  throw new AppError(400, 'The cover must be an HTTPS image URL.');
}
const rich = (content) => [{ text: { content } }];
const plain = (parts) => (parts || []).map(p => p.plain_text ?? p.text?.content ?? '').join('');
function bookFromPage(page) {
  const p = page.properties;
  const audio = p.Format?.select?.name === 'AUDIO';
  return {
    id: page.id, edited: page.last_edited_time, title: plain(p.Title?.title),
    authors: (p['Author(s)']?.multi_select || []).map(a => a.name),
    publishers: (p.Publishers?.multi_select || []).map(publisher => publisher.name),
    isbn: p.ISBN?.type === 'number' ? String(p.ISBN.number ?? '') : plain(p.ISBN?.rich_text),
    format: p.Format?.select?.name || 'PAPERBACK', own: Boolean(p.Own?.checkbox),
    start: p['Date Start']?.date?.start || '', finish: p['Date Finish']?.date?.start || '',
    position: p[audio ? 'Minutes Read' : 'Pages Read']?.number ?? 0,
    total: p[audio ? 'Minutes Total' : 'Page Total']?.number ?? null,
    pageTotal: p['Page Total']?.number ?? null,
    cover: page.cover?.file?.url || page.cover?.external?.url || p.Cover?.files?.[0]?.file?.url || p.Cover?.files?.[0]?.external?.url || '',
    rating: [...(p.Stars?.select?.name || '')].length,
  };
}
function createBookProperties(input, isbnType = 'number') {
  const title = text(input.title, 'Title');
  const authors = text(input.authors, 'Author(s)').split(';').map(a => a.trim()).filter(Boolean);
  if (authors.some(a => a.includes(',') || a.length > 100) || authors.length > 20) throw new AppError(400, 'Use semicolons between authors; author names must be under 100 characters and cannot contain commas.');
  if (!['PAPERBACK', 'HARDCOVER', 'EBOOK', 'AUDIO'].includes(input.format)) throw new AppError(400, 'Choose a book format.');
  const isbn = input.isbn ? isbn13(input.isbn) : '';
  const total = number(input.total, 'Total pages/minutes', { optional: true, min: 1 });
  const cover = coverUrl(input.cover);
  const publisherText = input.publishers == null || input.publishers === '' ? '' : text(input.publishers, 'Publisher(s)');
  // Notion multi-select names cannot contain commas; preserve publisher words.
  const publishers = [...new Set(publisherText.split(';').map(name => name.replace(/,/g, '').trim()).filter(Boolean))];
  if (publishers.some(name => name.length > 100) || publishers.length > 20) throw new AppError(400, 'Use up to 20 publishers, each under 100 characters.');
  const properties = {
    Title: { title: rich(title) }, 'Author(s)': { multi_select: authors.map(name => ({ name })) },
    Format: { select: { name: input.format } }, Own: { checkbox: input.own !== false },
    Fiction: { checkbox: input.fiction === true },
    [input.format === 'AUDIO' ? 'Minutes Total' : 'Page Total']: { number: total },
  };
  if (input.format === 'AUDIO') properties['Page Total'] = { number: number(input.pageTotal, 'Total pages', { optional: true, min: 1 }) };
  if (isbn) properties.ISBN = isbnType === 'number' ? { number: Number(isbn) } : { rich_text: rich(isbn) };
  if (publishers.length) properties.Publishers = { multi_select: publishers.map(name => ({ name })) };
  return { properties, isbn, title, cover };
}
function updateProperties(action, input, book) {
  if (book.finish) throw new AppError(409, 'This book is already finished. Refresh the list.');
  if (action === 'start' && book.start) throw new AppError(409, 'This book has already been started. Use Read instead.');
  if (action !== 'start' && !book.start) throw new AppError(409, 'Start this book before updating it.');
  const audio = book.format === 'AUDIO';
  const total = action !== 'read' || input.total === undefined ? book.total : number(input.total, 'Total pages/minutes', { optional: action !== 'finish', min: 1 });
  const position = action === 'finish' ? number(total, 'Total pages/minutes', { min: 1 }) : number(input.position, 'Current page/minute');
  if (total != null && position > total) throw new AppError(400, 'Current position cannot exceed the total. Correct the total first.');
  const props = { [audio ? 'Minutes Read' : 'Pages Read']: { number: position } };
  if (action === 'read' && input.total !== undefined) props[audio ? 'Minutes Total' : 'Page Total'] = { number: total };
  if (audio) {
    const pageTotal = action === 'read' && input.pageTotal !== undefined
      ? number(input.pageTotal, 'Total pages', { optional: true, min: 1 }) : book.pageTotal;
    if (action === 'read' && input.pageTotal !== undefined) props['Page Total'] = { number: pageTotal };
    if (action === 'read' && input.pageTotal !== undefined && pageTotal == null) props['Pages Read'] = { number: null };
    if (pageTotal > 0 && total > 0) props['Pages Read'] = { number: action === 'finish' ? pageTotal : Math.round(pageTotal * position / total) };
  }
  if (action === 'start') props['Date Start'] = { date: { start: date(input.date) } };
  if (action === 'finish') {
    const finish = date(input.date);
    if (finish < book.start.slice(0, 10)) throw new AppError(400, 'Finish date cannot be before the start date.');
    props['Date Finish'] = { date: { start: finish } };
    const rating = number(input.rating, 'Rating', { min: 1 });
    if (rating != null && rating > 5) throw new AppError(400, 'Choose a rating from 1 to 5.');
    if (rating != null) props.Stars = { select: { name: '⭐'.repeat(rating) } };
  }
  return props;
}
function makeBooksService({ token, writeToken, databaseId, client, writeClient, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  // All reads, including validation before saves, use the read-only integration.
  const notion = client || new Client({ auth: token, notionVersion: '2022-06-28', timeoutMs: 15000 });
  let writer = writeClient;
  function getWriter() {
    if (!writer) {
      if (!writeToken) throw new AppError(503, 'Saving is not configured. Add the Books write connection on the server.');
      writer = new Client({ auth: writeToken, notionVersion: '2022-06-28', timeoutMs: 15000 });
    }
    return writer;
  }
  let chain = Promise.resolve();
  const call = fn => { const next = chain.then(fn); chain = next.catch(() => {}).then(() => wait(350)); return next; };
  const query = async args => {
    const rows = []; let cursor;
    do { const response = await call(() => notion.databases.query({ database_id: databaseId, page_size: 100, ...args, start_cursor: cursor })); rows.push(...response.results); cursor = response.has_more ? response.next_cursor : null; } while (cursor);
    return rows;
  };
  async function importCover(url) {
    const uploads = getWriter().fileUploads;
    const extension = new URL(url).pathname.match(/\.(jpe?g|png|webp|gif)$/i)?.[1].toLowerCase() || 'jpg';
    const filename = `cover.${extension}`;
    try {
      let upload = await call(() => uploads.create({ mode: 'external_url', external_url: url, filename }));
      // Upload status belongs to the writing integration, not the database reader.
      for (let attempt = 0; upload.status === 'pending' && attempt < 12; attempt++) {
        await wait(500);
        upload = await call(() => uploads.retrieve({ file_upload_id: upload.id }));
      }
      if (upload.status === 'pending') throw new AppError(504, 'Cover import is taking too long. No book was added. Retry in a moment.');
      if (upload.status !== 'uploaded') throw new AppError(400, 'Notion could not import that cover. Use a direct, public image link. No book was added.');
      if (!/^image\/(jpeg|png|webp|gif)$/.test(upload.content_type || '')) throw new AppError(400, 'The cover link must point to a JPEG, PNG, WebP or GIF image. No book was added.');
      return { id: upload.id, filename: upload.filename || filename };
    } catch (error) {
      if (error instanceof AppError || error.code === 'restricted_resource' || error.code === 'unauthorized') throw error;
      throw new AppError(400, 'Could not upload the cover to Notion. Check that the link opens an image directly, then retry. No book was added.');
    }
  }
  let schema;
  async function getSchema() { if (!schema) schema = (await call(() => notion.databases.retrieve({ database_id: databaseId }))).properties; return schema; }
  return {
    async list(state) {
      if (!['reading', 'unstarted'].includes(state)) throw new AppError(400, 'Choose reading or unstarted.');
      const pages = await query({ filter: { and: [
        { property: 'Date Finish', date: { is_empty: true } },
        { property: 'Date Start', date: { [state === 'reading' ? 'is_not_empty' : 'is_empty']: true } },
      ] }, sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }] });
      const books = pages.map(bookFromPage);
      return state === 'unstarted' ? books.sort((a, b) => Number(b.own) - Number(a.own)) : books;
    },
    async duplicates(isbn) {
      const normalized = isbn13(isbn); const type = (await getSchema()).ISBN.type;
      const values = [normalized, isbn10(normalized)].filter(Boolean);
      const pages = await query({ filter: { or: values.filter(v => type !== 'number' || !v.includes('X')).map(v => ({ property: 'ISBN', [type]: { equals: type === 'number' ? Number(v) : v } })) } });
      return pages.map(bookFromPage);
    },
    async create(input) {
      const type = (await getSchema()).ISBN.type;
      const { properties, isbn, cover } = createBookProperties(input, type);
      if (isbn) {
        const duplicates = await this.duplicates(isbn);
        if (duplicates.length) throw new AppError(409, 'This ISBN is already in your library. Open the existing book instead.', { duplicates });
      }
      if (cover) {
        const upload = await importCover(cover);
        properties.Cover = { files: [{ name: upload.filename, type: 'file_upload', file_upload: { id: upload.id } }] };
      }
      return bookFromPage(await call(() => getWriter().pages.create({ parent: { database_id: databaseId }, properties })));
    },
    async update(action, input) {
      if (!['start', 'read', 'finish'].includes(action)) throw new AppError(400, 'Unknown action.');
      if (!/^[\da-f-]{32,36}$/i.test(input.id || '')) throw new AppError(400, 'Choose a book.');
      const page = await call(() => notion.pages.retrieve({ page_id: input.id }));
      const normalize = id => (id || '').replace(/-/g, '');
      if (page.archived || page.in_trash || normalize(page.parent?.database_id) !== normalize(databaseId)) throw new AppError(404, 'Book not found in this library.');
      if (!input.edited || page.last_edited_time !== input.edited) throw new AppError(409, 'This book changed since you opened it. Refresh before saving.');
      const properties = updateProperties(action, input, bookFromPage(page));
      return bookFromPage(await call(() => getWriter().pages.update({ page_id: page.id, properties })));
    },
  };
}
module.exports = { AppError, isbn13, isbn10, bookFromPage, createBookProperties, updateProperties, makeBooksService };
