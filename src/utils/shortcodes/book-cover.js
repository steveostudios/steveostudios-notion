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
      </a>
    </div>
    <div class="book-cover-box-side"></div>
    <div class="book-cover-box-back"></div>
  </div>
${showProgress ? `<progress value="${book.progress}" max="1"></progress>` : ""}
</div>
`;
};
