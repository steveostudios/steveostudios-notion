const { test } = require('node:test');
const assert = require('node:assert/strict');
const mapper = require('../scripts/sync/mappers/marvel');
const { buildMarvelMembers } = require('../src/utils/marvelMembers');
const { buildMarvelStats } = require('../scripts/sync/marvelStats');

const movie = (slug, reviews) => ({ title: slug, slug, order: 1, reviews });
const rated = (rating) => ({ watched: '01-01-26', watchedISO: '2026-01-01', rating });

test('Notion skips override ratings in scores without removing source ratings', async () => {
  const properties = {
    Title: { type: 'title', title: [{ plain_text: 'Example' }] },
    'Skipped By': { type: 'multi_select', multi_select: [{ name: 'Steve' }, { name: 'Guest' }] },
  };
  for (const [name, rating] of [['Steve', 10], ['Lauren', 6], ['Elliot', 8]]) {
    properties[`${name} Rating`] = { type: 'number', number: rating };
    properties[`${name} Watched`] = { type: 'date', date: { start: '2026-01-01' } };
  }
  const result = await mapper.mapPage({ id: 'test', properties }, { image: async () => null });
  assert.equal(result.reviews.Steve.skipped, true);
  assert.equal(result.reviews.Steve.rating, '10');
  assert.equal(result.reviews.Guest.skipped, true);
  assert.equal(result.familyScore, '7');
  assert.ok(mapper.finalize([result]).members.includes('Guest'));
  delete properties['Skipped By'];
  const unskipped = await mapper.mapPage({ id: 'test', properties }, { image: async () => null });
  assert.equal(unskipped.familyScore, '8');
  assert.equal(unskipped.reviews.Steve.skipped, undefined);
});

test('personal queue, counts and rankings exclude skips, including rated skips', () => {
  const movies = [
    movie('skipped', { Steve: { skipped: true } }),
    movie('rated-skip', { Steve: { ...rated('10'), skipped: true } }),
    movie('unfinished', { Steve: rated('0') }),
    movie('rated', { Steve: rated('6') }),
    movie('unwatched', {}),
  ];
  const [member] = buildMarvelMembers(['Steve'], movies);
  assert.equal(member.nextToRate.slug, 'unfinished');
  assert.equal(member.skippedCount, 2);
  assert.equal(member.eligibleCount, 3);
  assert.equal(member.remaining, 2);
  assert.equal(member.watchedCount, 2);
  assert.equal(member.unfinishedCount, 1);
  assert.equal(member.ratedCount, 1);
  assert.equal(member.averageRating, '6.0');
  assert.equal(member.highest.slug, 'rated');
  assert.deepEqual(buildMarvelStats(['Steve'], movies).memberTopMovies.Steve, [{ title: 'rated', rating: '6' }]);
  movies[0].reviews.Steve.skipped = false;
  assert.equal(buildMarvelMembers(['Steve'], movies)[0].nextToRate.slug, 'skipped');
});

test('all skipped or rated completes personal queue; legacy records still work', () => {
  const movies = [movie('skip', { Steve: { skipped: true } }), movie('rated', { Steve: rated('7') })];
  const [member] = buildMarvelMembers(['Steve'], movies);
  assert.equal(member.nextToRate, null);
  assert.equal(member.remaining, 0);
  const [empty] = buildMarvelMembers(['Steve'], []);
  assert.equal(empty.remaining, 0);
  assert.equal(empty.nextToRate, null);
});

test('family queue bypasses unanimous skips but keeps a movie for non-skipping members', () => {
  const movies = [
    movie('all-skip', { Steve: { skipped: true }, Lauren: { skipped: true } }),
    movie('seen', { Steve: rated('8') }),
    movie('one-skip', { Steve: { ...rated('10'), skipped: true } }),
  ];
  assert.equal(buildMarvelStats(['Steve', 'Lauren'], movies).nextMovieSlug, 'one-skip');
  movies[2].reviews.Lauren = { skipped: true };
  assert.equal(buildMarvelStats(['Steve', 'Lauren'], movies).nextMovieSlug, null);
});

test('templates show skipped labels, a separate list and the caught-up message', () => {
  const fs = require('node:fs');
  const nunjucks = require('nunjucks');
  const env = new nunjucks.Environment(null, { autoescape: true });
  const movies = [movie('Skipped example', { Steve: { ...rated('10'), skipped: true } })];
  const members = ['Steve'];
  const byMember = buildMarvelMembers(members, movies);
  const marvelMovies = { movies, members, byMember, stats: buildMarvelStats(members, movies) };
  const render = (file, data) => env.renderString(fs.readFileSync(file, 'utf8').replace(/^---[\s\S]*?---\s*/, ''), data);
  const overview = render('src/marvel/marvel.njk', { marvelMovies });
  assert.match(overview, /class="marvel-skipped">Skipped/);
  assert.match(overview, /1 skipped/);
  const personal = render('src/marvel/member.njk', { marvelMovies, member: byMember[0] });
  assert.match(personal, /Skipped movies \(1\)/);
  assert.match(personal, /All caught up/);
  assert.match(personal, /Seen 0/);
  assert.doesNotMatch(personal, /<table[^>]*data-sortable/);
});
