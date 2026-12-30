const dotenv = require("dotenv");
const { bookStats }= require("./src/utils/bookStats.js")
const { goalProgress } = require("./src/utils/shortcodes/goal-progress.js");
const bookCover = require("./src/utils/shortcodes/book-cover.js");
const { lineGraph } = require("./src/utils/shortcodes/graph.js");
const { numToOrdinal, numWithDelimiter } = require("./src/utils/filters/numbers.js");
dotenv.config();

module.exports = function (eleventyConfig) {
  const { versions, copies } = require("./lib/reader/assets").readerAssets();
  eleventyConfig.addPassthroughCopy(copies);
  eleventyConfig.addFilter("readerAsset", url => versions[url] || url);
  eleventyConfig.addPassthroughCopy("src/assets");
  eleventyConfig.addPassthroughCopy({ "node_modules/@zxing/browser/umd/zxing-browser.min.js": "assets/reader/scanner.js" });
  eleventyConfig.addPassthroughCopy("src/reader/manifest.webmanifest");

  // get current year (for footer)
  eleventyConfig.addNunjucksShortcode("currentYear", function() {
    return new Date().getFullYear();
  });

  // Layout Aliases
  eleventyConfig.addLayoutAlias("base", "layouts/base.njk");
  eleventyConfig.addLayoutAlias("resume", "layouts/resume.njk");
  eleventyConfig.addLayoutAlias("analytics", "layouts/analytics.njk");

  // Collections
	eleventyConfig.addCollection("stats", bookStats);

  // Filters
  
  // Read SVG file contents for inline embedding
  eleventyConfig.addFilter("svgContents", function(filePath) {
    const fs = require("fs");
    const path = require("path");
    const fullPath = path.join(__dirname, "src", filePath);
    
    try {
      return fs.readFileSync(fullPath, "utf8");
    } catch (error) {
      console.error(`Error reading SVG file: ${fullPath}`, error.message);
      return "";
    }
  });

  // Add number formatting filters
  eleventyConfig.addFilter("number_with_delimiter", numWithDelimiter);
  eleventyConfig.addFilter("to_ordinal", numToOrdinal);
  
  // Date filter
  eleventyConfig.addFilter("date", (dateObj, format) => {
    if (!dateObj) return "";
    const date = new Date(dateObj);
    return date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  });
  
  // Graphs
  eleventyConfig.addNunjucksShortcode(
		"booksByYearSVG",
		(books, optionsJSON = "{}") => {
			const options = JSON.parse(optionsJSON);
			return lineGraph(books, "books", options);
		}
	);
	eleventyConfig.addNunjucksShortcode(
		"pagesByYearSVG",
		(books, optionsJSON = "{}") => {
			const options = { ...{ gap: 1000 }, ...JSON.parse(optionsJSON) };
			return lineGraph(books, "pages", options);
		}
	);

  // Goals
  eleventyConfig.addNunjucksShortcode("goalProgress", (goals, books) =>
		goalProgress(goals, books)
	);

  // Book Cover
  eleventyConfig.addNunjucksShortcode("bookCover", bookCover);
  
  return {
    dir: {
      input: "src",
      output: "_site",
      includes: "_includes",
      data: "_data",
    },
    templateFormats: ["njk", "md", "html"],
  };
};

