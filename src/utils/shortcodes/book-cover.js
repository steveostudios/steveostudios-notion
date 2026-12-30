const cover = require('../../assets/js/book-cover');
// Covers are optimized during Notion sync; rendering only uses local image URLs.
module.exports = function (book, showProgress = false) {
  const hasReview = Boolean(book.content?.trim());

  const sideWidth = cover.sideWidth(book.pageTotal);

  return `
<div
  class="book-cover"
  data-fiction="${ book.fiction ? "fiction" : "nonfiction" }"
  data-stars="${ book.stars }"
  data-format="${ book.format }"
  data-review="${ hasReview ? "true" : "false" }"
  style="--sideWidth: ${sideWidth}px;"
>
  ${cover.box(book, { href: `/book/${book.slug}` })}
${showProgress ? `<progress value="${book.progress}" max="1"></progress>` : ""}
</div>
`;
};
