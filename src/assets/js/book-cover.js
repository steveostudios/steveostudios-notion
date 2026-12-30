// Shared by Eleventy and Reader: one cover face, spine, back and audio badge.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BookCover = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const imageUrl = value => /^(https?:\/\/|\/(?!\/))/.test(value || '') ? value : '';
  function sideWidth(pages) { return (Math.max(0, Number(pages) || 0) / 100) * 6 + 4; }
  function box(book, { href, imageId, fallbackId } = {}) {
    const cover = imageUrl(book.coverImage?.large || book.cover);
    const image = `<img ${imageId ? `id="${escape(imageId)}"` : ''} src="${escape(cover)}" alt="${escape(book.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" ${cover ? '' : 'hidden'}><span ${fallbackId ? `id="${escape(fallbackId)}"` : ''} class="book-cover-fallback" aria-hidden="true" ${cover ? 'hidden' : ''}>▥</span>`;
    const badge = book.format === 'AUDIO' ? '<span class="audiobook-badge" role="img" aria-label="Audiobook" title="Audiobook"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="12" width="4" height="8" rx="2"/><rect x="17" y="12" width="4" height="8" rx="2"/></svg></span>' : '';
    return `<div class="book-cover-box"><div class="book-cover-box-face">${href ? `<a href="${escape(href)}">` : ''}${image}${badge}${href ? '</a>' : ''}</div><div class="book-cover-box-side"></div><div class="book-cover-box-back"></div></div>`;
  }
  return { box, sideWidth, escape };
});
