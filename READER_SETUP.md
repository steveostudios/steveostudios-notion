# Reader prototype

A private, mobile-first interface at `/reader/` over the existing Notion Books
database. The public site remains static and uses the existing daily sync.
Reader loads live Notion data and saves directly through a server function.

## Run locally

```sh
npm install
npm run dev:reader
```

Open **http://localhost:8787/reader/**. The first run generates a random access
key in `.env.reader` (ignored by git, readable only by your OS account). Copy the
value of `BOOKS_APP_KEY` into the sign-in screen. The browser receives an HttpOnly
session cookie, not the Notion token. Sign-in lasts 30 days. Rotating the access
key invalidates all sessions.

The server uses the read-only `NOTION_API_KEY` and `NOTION_DB_BOOKS` from your
existing `.env`. Put the separate `NOTION_BOOKS_WRITE_KEY` in `.env.reader` for
Reader's create/update actions. `BOOKS_APP_KEY` is only the Reader sign-in key;
it is not a Notion token. The sync command never loads `.env.reader`.
It binds to the loopback interface only. Run `npm run build` after editing the
frontend; backend edits require restarting the dev server.

## Use it

- **New:** scan a back-cover ISBN barcode with the camera, decode a photo, type an
  ISBN, or search a title/author. A single result fills the form automatically; choose among multiple matches. Correct its edition,
  authors, publishers, format, total and cover, then confirm. No record is created by scanning
  or selecting a result. Manual entry works without a lookup. Authors are
  separated by semicolons because Notion multi-select options cannot use commas.
- **Start:** pick an unstarted book (owned books first), enter a start date and
  current position. The date defaults to the device's local day. The total is read-only.
- **Read:** pick a currently reading book and enter a page or percentage. Audio
  supports percentage, time elapsed or time left (minutes or `hours:minutes`).
  Percentages convert to the nearest whole page/minute using the saved total;
  time left is subtracted from the total duration. Use original book duration,
  not time adjusted for playback speed. Start supports the same progress methods.
  Known progress totals are read-only; missing totals can be entered in Read.
  Audiobooks also have a separate print-edition page total, entered during New
  or added/corrected in Read. ISBN lookup pages stay in the page field when
  switching to Audio; enter the duration separately. With both totals present,
  Start/Read save proportional Pages Read (rounded to the nearest page), and
  Finish credits the full page total as well as the full duration. Without a
  page total, listening progress still saves but no page credit is calculated.
  Existing books receive page credit on their next progress save.
- **Finish:** choose the required finish date and 1–5 rating. One Notion update
  sets finish date, completed position and rating using the saved total. There
  are no page/time fields. If the total is missing, add it in Read first.

Modals close using the close button, Escape, or a click outside the dialog.
Dismissal is blocked while a save is in progress.

The new-book draft stays in this browser's local storage until saved or signed
out. It contains book metadata only. There is no offline save queue. Network
errors preserve the visible form; refresh before retrying an uncertain save.
Existing ISBNs block a second creation. This prototype does not create another
copy of the same edition; use a different edition ISBN or the existing record.

## Notion setup

No schema changes are required. The existing ISBN number property is supported;
valid ISBN-10 values are converted to ISBN-13 before writing. A future rich-text
ISBN property is also supported. Blank ISBNs allow manual entries.

Keep the existing integration read-only. Reader uses it for lists, schema lookup,
duplicate checks and edit validation. The existing public-site sync also keeps
using that connection.

Use a second integration with **Insert content** and **Update content** capabilities
and access limited to the Books database for `NOTION_BOOKS_WRITE_KEY`. Only actual
page creation, updates and cover imports use this token. Missing write configuration disables
saving without disabling browsing; there is no fallback to the read token.

The app reports a permissions error if the relevant connection cannot access
Books or perform its operation. Tests use separate fake read/write connections;
no existing reading data is changed as an integration test.

Cover links are imported into Notion file storage before a new book is saved,
including manually entered HTTPS links. If the import fails, no book is created
and the form remains available to correct the URL. Existing external covers are
not converted automatically. Your normal sync creates local optimized copies
for the public site.

Publisher data from ISBN lookups fills the editable Publishers field. Separate
multiple publishers with semicolons; commas are removed to fit Notion multi-select
options. Edition formats and missing page counts must be confirmed manually.
Title searches return works, not guaranteed exact editions, and leave publishers
blank when editions have different publishers; ISBN lookup is preferred.

## Phone testing / Netlify deployment

Camera access needs HTTPS on a phone. `http://localhost` works on the development
computer, but opening its LAN IP over HTTP does not provide camera access. Deploy
this code to an HTTPS Netlify site for phone testing; this repository has the
function, redirect and response headers configured. There is no automatic deploy
or push in this prototype setup.

Set these **server-side function environment variables** in Netlify:

| Variable | Value |
| --- | --- |
| `NOTION_API_KEY` | Existing read-only integration token |
| `NOTION_BOOKS_WRITE_KEY` | Separate integration token with Books insert/update access |
| `NOTION_DB_BOOKS` | Existing Books database ID |
| `BOOKS_APP_KEY` | Random access key generated in `.env.reader` (43+ characters) |
| `BOOKS_APP_ORIGIN` | Exact HTTPS site origin, such as `https://your-site.netlify.app`, with no path or trailing slash |
| `BOOKS_LOOKUP_CONTACT` | Optional contact email for identified Open Library requests |
| `GOOGLE_BOOKS_API_KEY` | Optional; enables Google Books fallback when Open Library finds nothing or fails |

These are runtime secrets/configuration, never browser build variables. The
Eleventy build still needs no Notion credentials. Configure a separate origin for
a preview deployment; mismatched origins intentionally cannot call the API.

Open `/reader/` on your phone, sign in, and use **Add to Home Screen** / **Install
app**. A manifest and icons are included; the prototype does not cache private
API responses or provide offline functionality. The public app shell contains no
book records or credentials.

## Implementation and verification

- `lib/reader/books.js`: normalization, validation, Notion access and transitions.
- `lib/reader/lookup.js`: Open Library, optional Google Books fallback and cache.
- `lib/reader/api.js`: authenticated operations and error responses.
- `netlify/functions/reader.js`: deployment entry point.
- `src/reader/` and `src/assets/reader/`: interface, camera decoder and manifest.
- `scripts/reader-dev.js`: local static/API server.

```sh
npm test
npm run build
```

The app blocks repeated submits in one tab and rechecks ISBNs before creation.
Notion does not offer an atomic unique ISBN constraint or conditional page update:
simultaneous saves from two devices can still race. Duplicate checks and edit-time
checks reduce this risk but are not transactional guarantees. Saves do not trigger
a public-site deployment. Goodreads integration, rereading history, offline
writes, and multiple user accounts are outside this prototype.
