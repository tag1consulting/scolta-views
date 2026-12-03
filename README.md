# Scolta Views

A Drupal module that lets a site builder pick a [Scolta](https://github.com/tag1consulting/scolta-drupal)
index as the base of a View. The view's filters, sort and pager run in the
visitor's browser against the static files Scolta already publishes; the
server renders an empty container and the listing spec, and never runs a
listing. The one index file it reads is the facet file's header line, once
per request, for the options of exposed filters.

This is an experiment, kept in its own repository so it can be measured. If
it holds up, the parts that belong in Scolta go upstream through review. It
needs `tag1/scolta-drupal` from GitHub `main` (2.0.x), which in turn needs
`tag1/scolta-php` 2.x.

## Running the demo

Docker with Compose v2 is all it needs.

```sh
demo/up.sh          # 5,000 articles
demo/up.sh large    # 100,000 articles
```

The script builds the PHP image, installs Drupal 11 with Scolta, this
module and a demo module, generates seeded articles and builds the index.
Each run starts from an empty database. `PORT=8081 demo/up.sh` picks another
port; the default is 8080. Log in as admin / admin.

- `/articles-sql`: a normal node View.
- `/articles-scolta`: the same listing on the Scolta index.
- `/`: "Latest promoted in Astronomy", built both ways; the Scolta block
  has a load more button.
- `/scolta-views-compare`: runs ten fixed listings through both views and
  compares the node IDs row for row. `?random=50&seed=7` adds 50 random ones (200 at most).

The articles have 0 to 6 tags from 2,000 (rank r is chosen in proportion to
1/r), one of 40 categories, about 10% promoted, and a created time on one of
three times of day over ten years, so many share a created time exactly.
`demo/measure/` holds the scripts behind the numbers below.

## How it works

Views data offers "Scolta index (client side)" as a base table, with a
column per fragment value, a sort per mapped sortable field (and `date`) and
a filter and contextual filter per mapped filter dimension. The query plugin
executes nothing: it compiles the filters, the sort, the pager and the
fields into a spec. The "Scolta listing" style prints that spec into
`drupalSettings` with an empty container, and `js/scolta-views.js` fills it:

1. Fetch and gunzip Scolta's facet file, and the sorts file when the listing
   is sorted.
2. Mark the live pages that pass every filter: within a filter, any of or all
   of its values; across filters, all of them. The exact total is the count.
3. Walk the sort order, skip to the page's offset, take one page of rows.
4. Fetch the fragment of each row on screen, and render the fields from it.

It never requests a `.pf_index` file. Exposed filter and sort submits are
intercepted and rerun in the browser; the URL is updated with the same query
string the form would have sent, so a shared link renders the same listing.

The module adds `entity_type`, `entity_id` and `image` (the URL of the
first image) to each page's fragment metadata through
`hook_scolta_content_item_alter()`, and gives each label of a multiple value
reference field its own filter value: Scolta's field mapping joins them into
one string, which no "all of" filter can match.

## File formats

All three live in Scolta's output directory, `pagefind/` under
`scolta.settings:pagefind.output_dir`, and are named by the hash of the
published `pagefind.<hash>.pf_meta`.

**`scolta.<hash>.facets`** is written by scolta-php's `FacetIndexWriter`.
Gzipped: a JSON header line (`format`, `version`, `indexHash`, `pageCount`,
`dimensions`, and per dimension its values with their totals), then one
fragment hash per line for every page in page order, then one posting list
per value in header order. A posting list starts with a tag byte: `0x00`, a
LEB128 varint count and that many varint deltas of ascending page ordinals;
or `0x01` and a bitmap of `ceil(pageCount / 8)` bytes, page `p` at bit
`p & 7` of byte `p >> 3`. A page Scolta deleted keeps its line but has no
value in any dimension, so the listing treats only pages in the `language`
dimension as live.

**`scolta-views.<hash>.sorts`** is written by this module. Gzipped: a JSON
header line

```json
{"format":"scolta-views-sorts","version":1,"indexHash":"en_…","pageCount":5000,"fields":[["created",5000],["title",5000],["date",5000]]}
```

then, per field in header order, as many LEB128 varint page ordinals as the
header gives, in ascending order of the field's value. It is pf_meta's sorts
table (position 4) re-encoded, so the order is Scolta's: numeric when every
value is numeric, byte order otherwise, ties in page order, pages without a
value left out. The browser reverses it for a descending sort and appends
the pages without a value in both directions.

Every Scolta build, incremental update and finalize ends by invalidating the
`scolta_search_index` cache tag, so the module registers a cache tags
invalidator and writes the sorts file then, and deletes the sorts files of
earlier hashes. The listing's render also writes it if it is missing, which
covers an index built before the module was enabled. No cron hook is needed.

**Fragments**, `fragment/<fragment hash>.pf_fragment`, are gzipped
`pagefind_dcd` followed by JSON with `url`, `content`, `filters` and `meta`.
`meta` holds the title, the date, every sortable value and the item's
metadata.

## Screenshots

| SQL view | Scolta view |
| --- | --- |
| ![The SQL view filtered by two tags and a category](docs/screenshots/articles-sql-filtered.png) | ![The Scolta view with the same filters and the same rows](docs/screenshots/articles-scolta-filtered.png) |

![The front page: the same block built on SQL and on the Scolta index](docs/screenshots/front-page.png)

![The comparison page: fixed and random listings, row for row](docs/screenshots/compare.png)

![Every request of a cold listing, a jump to its last page and a filtered listing: no .pf_index file](docs/screenshots/request-log.png)

The Views UI: [the base table](docs/screenshots/views-ui-add.png),
[its filters](docs/screenshots/views-ui-filters.png) and
[its sorts](docs/screenshots/views-ui-sorts.png).

## Limitations

Measured with `demo/measure/` on the two demo profiles, 5,000 and 100,000
articles, on a Mac Studio (Mac15,14) running Docker Desktop, with Chromium driven by
Playwright. The raw numbers are in `docs/measurements/`. "4G" is Chrome's
network emulation at 9 Mbps both ways and 170 ms latency. Times are in
milliseconds unless they say otherwise.

### 1. Speed

Ten listings each way: two tags together, the most used tag, the least used
tag, page 200 and no filter, each newest first and by title. For the Scolta
view the time is to the end of its first render, a performance mark the
listing sets; for the SQL view, the time to first byte, measured
unthrottled against the local demo so that it is close to the server's
time (query and render), and the time to the load event,
when its rows are already on screen. Cold is an empty HTTP cache; warm is
the same URL again. Every request has its own query string, and the Views
caches are off for the run, so the SQL view runs its query every time.

At 100,000 articles:

| | Scolta, unthrottled | Scolta, 4G | SQL first byte | SQL page, unthrottled | SQL page, 4G |
| --- | --- | --- | --- | --- | --- |
| cold | 125–376 | 2,614–2,993 | 64–334 | 98–383 | 566–620 |
| warm | 124–148 | 376–389 | | 95–241 | 305–332 |

Cold, the Scolta view moves 2.24 MB in 32 requests before its first row, of
which 1.90 MB is the index: the facet file (1.15 MB), the sorts file (0.73
MB) and one fragment per row on screen (20). The other 0.34 MB is the page,
its CSS and JavaScript, the same as the SQL page. On 4G that is three
seconds for every listing alike (2.6 s for the least used tag, which shows
8 rows), because almost all of it is the two files every listing needs;
the SQL page takes 0.6 s. Warm, both files come from the HTTP cache and
the Scolta view is within 0.1 s of the SQL page.

At 5,000 articles:

| | Scolta, unthrottled | Scolta, 4G | SQL first byte | SQL page, unthrottled | SQL page, 4G |
| --- | --- | --- | --- | --- | --- |
| cold | 76–453 | 1,073–1,678 | 62–298 | 94–343 | 562–600 |
| warm | 75–99 | 307–319 | | 92–135 | 298–323 |

There the facet and sorts files are 72 KB and 23 KB, the whole cold load
is 442 KB, and the cold 4G first row still takes 1.6 s against 0.6 s for
the SQL page; warm, the two are level. At this size the cost is round
trips, not bytes: the page, then the module script and the listing script
it imports, with the index files preloaded beside them, then the
fragments, which the demo's plain HTTP/1.1 fetches six at a time. The
least used tag, with one row, takes 1.1 s. HTTP/2 and fragments bundled
per listing page would take most of that away.

Not one request for a `.pf_index` file was made in any of the 80
measured loads per profile, nor in the Playwright run that pages to the end
and filters (see the request log above).

The cost grows with the size of the index, not of the listing: the least
used tag (8 articles) costs the same 1.9 MB as no filter at all, less only
the 12 fragments it does not show. A listing that is not sorted skips the
sorts file; splitting both files (see below) would let every listing load
only what it filters and sorts by.

### 2. Device cost

At 100,000 articles with the CPU slowed four times, cold: the first row
comes at 456–958 (SQL page load 225–569), the main thread is busy 432–958
against 161–436, medians 474 and 169, and the JavaScript heap holds 5.3–5.5
MB against 1.2 MB. The last four listings of the run were high on both
sides; the first six were within 432–487 and 161–170. Most of
that is decoding: the facet file holds a fragment hash per article and a
posting list per value, and the decoder builds all of them before it runs
the listing. Warm loads still decode both files, so they cost the same main
thread time. Within one document the decoded files and the listing's
matching pages are kept, so paging does not decode or filter again; the
last 200 rows' fragments are kept decoded, and older ones are left to the
HTTP cache, so memory does not grow with every row a visitor pages past.

### 3. Freshness

Timed from the save returning, with both views polled every half second.
A new article is the first row of the SQL view on the first poll: 0.2–0.3
s at 5,000 and 0.5–1.6 s at 100,000.

On Scolta's default path, a save queues an incremental update that runs
after a 300 second debounce, on the next cron run (every minute in the
demo). The article reached the Scolta view after 366 s at 5,000 and 483 s
at 100,000.

The fastest path is `drush scolta:build`, started as the save returns: 5.1
s at 5,000 and 121 s at 100,000. Each build or update ends by invalidating
the `scolta_search_index` cache tag, the module writes the sorts file then
(0.17 s at 100,000), and the next page view picks up the new hash.

### 4. Access and unpublished content

Unpublished content is never in the index: Scolta skips unpublished
entities and translations when it gathers.

Node access is not applied. Scolta gathers with `accessCheck(FALSE)`, and
the files are public. With `content_access` limiting one article to
administrators, the SQL view hides it from anonymous visitors and its node
page returns 403, but it is the first row of the Scolta view for anyone,
and its fragment, with the full text, can be fetched by anyone who reads
the facet file. The same held at both sizes. A site that uses node access
for anything confidential must not index that content.

### 5. Correctness

`/scolta-views-compare` compiles a listing through both views and compares
the node IDs row for row: ten fixed listings, plus 50 random ones from a
seed (one or two random tags, any of or all of, a category, promoted, a sort field and
direction, a page). All 60 matched at 5,000 with seeds 1 and 7, and all
60 at 100,000 with seed 7; seed 7 draws nine listings of two tags, any of,
and seed 1 three.

Rows tie often: created times fall on three times of the day. Ties follow
the index's page order, reversed when descending, as pf_meta orders them.
The demo's SQL view matches that with a secondary sort on the node ID that
follows the first sort's direction; a site whose SQL views break ties
differently sees a different order among equal rows. On the SQL side an
"any of" tag filter joins the tags once per match, so without "Distinct"
an article with two of the tags is listed and counted twice; the
comparison page turns Distinct on for those listings. The demo view's own
tags filter is "all of" and leaves it off: on every listing, Distinct took
the SQL view's first byte at 100,000 articles from about 0.2 s to 1.3–1.5 s
for the unfiltered title sort (`docs/measurements/large-speed-sql-distinct.json`).

### 6. Rendering, SEO and no JavaScript

The server sends an empty container. Without JavaScript the view shows its
exposed form and nothing else ([screenshot](docs/screenshots/articles-scolta-no-js.png)):
no rows, no pager, no empty text. A crawler that does not run scripts sees
no links to the listed pages, so a Scolta view must not be the only path to
its content. Rows are built from fields in the fragment, not by Drupal's
renderer, so field formatters, templates and preprocess hooks do not apply;
a field shows as text, a link to the page, a date or an image. The markup
follows Views' field classes but not its templates, so a theme styles the
two views differently: on the [front page](docs/screenshots/front-page.png)
Olivero puts the Scolta block's labels on lines of their own.

### 7. Unsupported features

Saving a view that uses one of these fails with the message shown, in the
Views UI, and from `ViewExecutable::validate()`:

| Feature | Message |
| --- | --- |
| A relationship | Relationships are not supported. The Scolta index holds one row per page and cannot join anything to it. |
| Aggregation | Aggregation is not supported. The browser counts the pages that match; it cannot group or sum them. |
| Use AJAX | Use AJAX must be off. The listing already runs in the browser. |
| Any format but Scolta listing | Use the "Scolta listing" format. Other formats render rows on the server, and the server has none. |
| Rendered entity rows | Show fields. A view mode needs the rendered entity, and the browser only has the indexed fragment. |
| Display all items, or a pager of 0 items | Use a pager or a fixed number of items. Every row on screen loads its own fragment file, so listing all items does not scale. |
| Filter groups combined with OR | Filters can only be combined with AND. Use the "Is one of" operator for alternatives within one dimension. |
| Two sorts that both apply | Only one sort can apply at a time. Ties keep index order. Remove the other sorts, or expose them all so the visitor picks one. |
| A field, filter, sort or contextual filter not from the index (here Global: Custom text, and Global: Null) | Global: Custom text is not in the Scolta index, so the browser cannot apply it. |
| An exposed operator or a grouped exposed filter | Scolta index: promoted: exposed operators and grouped filters are not supported. |
| Global: Result summary | The result summary is rendered on the server, which does not know the total. |

Each message starts with the display's name, `Display "Default":`, and is
in `docs/screenshots/error-*.png`. The Views UI shows only the first error
of a save, so a view with several gets them one at a time.

### 8. In-page changes

What a filter, sort or page change inside a loaded Scolta listing does,
read from `js/scolta-views.js` and `js/listing.js`:

- An exposed form submit is cancelled; the new filters and sort are read
  from the form, the URL is pushed with the query string the form would
  have sent, and the listing renders again. A pager link does the same with
  only the page changed. No request goes to Drupal.
- The facet and sorts files are fetched and decoded once per document and
  kept as promises, so a change neither fetches nor decodes them again. The
  sorts file loads only when a sort applies; the demo view always sorts.
- A change of filters or sort marks the matching pages again over the whole
  index (one byte array of a byte per page, plus one counter array per
  filter) and walks the sort order. A page change with the same filters and
  sort reuses the last listing's matching pages and only slices them.
- Every row on the new page is fetched again, one `fetch()` per fragment,
  gunzipped and parsed; nothing decoded is kept, so a row already on screen
  or seen before comes from the HTTP cache (the files are immutable) but
  still costs a request and a decode. Every row element and the pager are
  rebuilt.
- A render that is overtaken by a newer one is dropped when its fragments
  arrive; its fragment requests are not cancelled.

### Build times and file sizes

| | 5,000 | 100,000 |
| --- | --- | --- |
| `demo/up.sh` from a fresh clone, Docker layer cache warm | 70 s | |
| `demo/up.sh` again | 56 s | 696 s |
| Generating the articles | 11 s | 4 min |
| Full index build | 21 s | 459 s from empty, about 130 s over an existing index |
| Writing the sorts file | 0.008 s | 0.17 s |
| Facet file | 72 KB | 1.15 MB |
| Sorts file | 23 KB | 0.73 MB |
| pf_meta | 75 KB | 1.68 MB |
| Fragments | 5,000, 5.0 MB | 100,000, 101 MB |
| Word index (`.pf_index`) | 224 files, 3.1 MB | 450 files, 61 MB |

## What belongs upstream

Nothing here patches Scolta. What would make the module smaller or the
listing faster belongs in scolta-php and scolta-drupal:

- A sorts artifact written by the index build, so no module re-encodes
  pf_meta, and split per field so a listing loads only the sort it uses.
- Facet postings split per dimension, so a listing fetches what it filters
  on rather than every dimension and every page's fragment hash.
- Multiple value reference fields mapped as one filter value per label.
- An event when a build is published, with its hash, rather than a cache
  tag invalidation that every invalidator has to inspect.
- Node access applied when gathering, or a documented refusal to index
  content that node access hides.

**A server-side Views backend** would run the same spec in PHP against the
facet and sorts files and render rows on the server, which fixes rendering,
SEO and the no-JavaScript case and costs a read of the facet file per request
instead of 1.9 MB per visitor at 100,000 articles. It keeps the index as the single
source, but gives up the point of this module, a listing that needs no
server work, and Views' SQL backend already does that job.

**A Search API backend** for Scolta would let Search API views filter and
sort the index through the usual Search API plugins. It is a larger piece
of work, and it is the old drupal.org `scolta` 1.x design; it answers a
different question (full text search in Views) from this one.
