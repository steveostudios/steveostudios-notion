const { createHash, timingSafeEqual } = require('node:crypto');
const { AppError, makeBooksService } = require('./books');
const { createLookup } = require('./lookup');
const cookieName = 'reader_session';
const digest = value => createHash('sha256').update(value).digest();

function createHandler({ env = process.env, service, lookup, now = () => Date.now() } = {}) {
  let books = service;
  const find = lookup || createLookup({ googleKey: env.GOOGLE_BOOKS_API_KEY, contact: env.BOOKS_LOOKUP_CONTACT });
  const response = (status, body, headers = {}) => ({ statusCode: status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers,
  }, body: JSON.stringify(body) });
  const cookie = (value, age) => `${cookieName}=${value}; HttpOnly; SameSite=Strict; Path=/api/reader; Max-Age=${age}${env.BOOKS_APP_ORIGIN?.startsWith('https:') ? '; Secure' : ''}`;
  return async event => {
    try {
      if (event.httpMethod !== 'POST') return response(405, { error: 'Use POST.' }, { Allow: 'POST' });
      if (!env.BOOKS_APP_KEY || env.BOOKS_APP_KEY.length < 43 || !env.BOOKS_APP_ORIGIN) throw new AppError(503, 'Reader is not configured. Set BOOKS_APP_KEY and BOOKS_APP_ORIGIN on the server.');
      const origin = new URL(env.BOOKS_APP_ORIGIN);
      if (origin.origin !== env.BOOKS_APP_ORIGIN || (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))) throw new AppError(503, 'Reader requires HTTPS, except on localhost.');
      const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      if (headers.origin !== env.BOOKS_APP_ORIGIN || headers['x-reader-request'] !== '1') throw new AppError(403, 'Open Reader from its configured address and try again.');
      if (!headers['content-type']?.startsWith('application/json')) throw new AppError(415, 'Expected JSON.');
      if (event.isBase64Encoded || Buffer.byteLength(event.body || '') > 16000) throw new AppError(413, 'Request is too large.');
      let input;
      try { input = JSON.parse(event.body || '{}'); } catch { throw new AppError(400, 'Invalid request.'); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(400, 'Invalid request.');
      const { SignJWT, jwtVerify } = await import('jose');
      const secret = new TextEncoder().encode(env.BOOKS_APP_KEY);
      if (input.action === 'login') {
        if (typeof input.key !== 'string' || !timingSafeEqual(digest(input.key), digest(env.BOOKS_APP_KEY))) throw new AppError(401, 'That access key is not correct.');
        const token = await new SignJWT({ sub: 'owner' }).setProtectedHeader({ alg: 'HS256' }).setIssuer('reader').setAudience(env.BOOKS_APP_ORIGIN).setIssuedAt(Math.floor(now() / 1000)).setExpirationTime(Math.floor(now() / 1000) + 30 * 86400).sign(secret);
        return response(200, { ok: true }, { 'Set-Cookie': cookie(token, 30 * 86400) });
      }
      if (input.action === 'logout') return response(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
      const token = (headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      try {
        const { payload } = await jwtVerify(token || '', secret, { algorithms: ['HS256'], issuer: 'reader', audience: env.BOOKS_APP_ORIGIN, currentDate: new Date(now()) });
        if (payload.sub !== 'owner') throw new Error('Invalid session');
      } catch { throw new AppError(401, 'Sign in to use your library.'); }
      if (input.action === 'session') return response(200, { ok: true });
      if (!books) {
        if (!env.NOTION_API_KEY || !env.NOTION_DB_BOOKS) throw new AppError(503, 'The Notion Books connection is not configured on this server.');
        books = makeBooksService({ token: env.NOTION_API_KEY, writeToken: env.NOTION_BOOKS_WRITE_KEY, databaseId: env.NOTION_DB_BOOKS });
      }
      switch (input.action) {
        case 'list': return response(200, { books: await books.list(input.state) });
        case 'lookup': {
          const result = await find(input.query);
          return response(200, { ...result, duplicates: result.isbn ? await books.duplicates(result.isbn) : [] });
        }
        case 'create': return response(200, { book: await books.create(input) });
        case 'start': case 'read': case 'finish': return response(200, { book: await books.update(input.action, input) });
        default: throw new AppError(400, 'Unknown action.');
      }
    } catch (error) {
      if (error instanceof AppError) return response(error.status, { error: error.message, ...error.extra });
      if (error.code === 'restricted_resource') return response(403, { error: 'Notion denied this operation. Check database access for the read connection and Insert/Update permissions for the separate Books write connection.' });
      if (error.code === 'rate_limited') return response(429, { error: 'Notion is busy. Wait a moment and retry.' });
      if (error.code === 'validation_error') return response(400, { error: 'Notion could not accept these fields. Check the Books schema and author names.' });
      console.error('[reader]', error.code || error.name || 'request_failed');
      return response(502, { error: 'The request could not be confirmed. Refresh the library before retrying a save.' });
    }
  };
}
module.exports = { createHandler };
