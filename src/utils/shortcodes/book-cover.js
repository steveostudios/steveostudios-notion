// Covers are optimized during Notion sync; rendering only uses local image URLs.
module.exports = function (book, showProgress = false) {
  const imageHtml = book.coverImage?.large
    ? `<img src="${book.coverImage.large}" alt="${book.title}" loading="lazy" decoding="async" style="width: 100%; height: auto;">`
    : "";
  const hasReview = Boolean(book.content?.trim());

  const sideWidth = (book.pageTotal / 100) * 6 + 4;

  return `
<div
  class="book-cover"
  data-fiction="${ book.fiction ? "fiction" : "nonfiction" }"
  data-stars="${ book.stars }"
  data-format="${ book.format }"
  data-review="${ hasReview ? "true" : "false" }"
  style="--sideWidth: ${sideWidth}px;"
>
  <div class="book-cover-box">
    <div class="book-cover-box-face">
      <a href="/book/${book.slug}">
        ${imageHtml}
        ${book.format === 'AUDIO' ? `<span class="audiobook-badge" role="img" aria-label="Audiobook" title="Audiobook"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="12" width="4" height="8" rx="2"/><rect x="17" y="12" width="4" height="8" rx="2"/></svg></span>` : ""}
      </a>
    </div>
    <div class="book-cover-box-side"></div>
    <div class="book-cover-box-back"></div>
  </div>
${showProgress ? `<progress value="${book.progress}" max="1"></progress>` : ""}
</div>
`;
};
