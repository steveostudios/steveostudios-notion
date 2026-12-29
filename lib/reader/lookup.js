const { isbn13, AppError } = require('./books');
function createLookup({ fetcher = fetch, googleKey, contact = '' } = {}) {
  const cache = new Map();
  const json = async url => {
    const response = await fetcher(url, { headers: { 'User-Agent': `SteveostudiosReader/0.1${contact ? ` (${contact})` : ''}` }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Book lookup service unavailable');
    return response.json();
  };
  return async query => {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 200) throw new AppError(400, 'Enter an ISBN or at least two characters of a title.');
    query = query.trim();
    const looksLikeIsbn = /^[\dXx\s-]+$/.test(query);
    const isbn = looksLikeIsbn ? isbn13(query) : null;
    const key = isbn || query.toLowerCase();
    const cached = cache.get(key);
    if (cached && cached.until > Date.now()) return cached.value;
    let books = []; const warnings = [];
    try {
      if (isbn) {
        const data = await json(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
        const b = data[`ISBN:${isbn}`];
        if (b) books = [{ title: b.title, authors: (b.authors || []).map(a => a.name).join('; '), publishers: (b.publishers || []).map(p => p.name).join('; '), isbn, total: b.number_of_pages || '', cover: b.cover?.large || b.cover?.medium || '', source: 'Open Library · ISBN edition', format: 'PAPERBACK' }];
      } else {
        const data = await json(`https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=6&fields=title,author_name,cover_i,publisher`);
        books = (data.docs || []).map(b => ({ title: b.title, authors: (b.author_name || []).join('; '), publishers: b.publisher?.length === 1 ? b.publisher[0] : '', isbn: '', total: '', cover: b.cover_i ? `https://covers.openlibrary.org/b/id/${b.cover_i}-L.jpg` : '', source: 'Open Library · confirm edition and page count', format: 'PAPERBACK' }));
      }
    } catch { warnings.push('Open Library could not be reached.'); }
    if (!books.length && googleKey) {
      try {
        const data = await json(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(isbn ? `isbn:${isbn}` : query)}&maxResults=6&key=${encodeURIComponent(googleKey)}`);
        books = (data.items || []).map(({ volumeInfo: b }) => ({ title: b.title, authors: (b.authors || []).join('; '), publishers: b.publisher || '', isbn: isbn || b.industryIdentifiers?.find(i => i.type === 'ISBN_13')?.identifier || '', total: b.pageCount || '', cover: (b.imageLinks?.thumbnail || '').replace(/^http:/, 'https:'), source: 'Google Books · confirm edition', format: 'PAPERBACK' }));
      } catch { warnings.push('Google Books could not be reached.'); }
    }
    const value = { books, warnings, isbn };
    if (books.length) { if (cache.size >= 100) cache.delete(cache.keys().next().value); cache.set(key, { until: Date.now() + 3600000, value }); }
    return value;
  };
}
module.exports = { createLookup };
