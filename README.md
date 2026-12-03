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

A visitor who has the listing open and changes a filter, the sort or the
page. In the Scolta view, from `js/scolta-views.js` and `js/listing.js`:

- The exposed form's submit is cancelled; the filters and sort are read
  from the form, the URL is pushed with the query string the form would
  have sent, and the listing renders again. A pager link does the same for
  the page. No request goes to Drupal.
- The facet and sorts files are fetched and decoded once per document and
  kept, so a change neither fetches nor decodes them again.
- A change of filters or sort marks the matching pages again over the whole
  index (an array of a byte per page, a counter array per filter) and walks
  the sort order; this is the compute part below. A page change with the
  same filters and sort only slices the last result.
- Each row on the new page needs its fragment. The last 200 rows shown are
  kept decoded; any other is fetched, from the HTTP cache if it was fetched
  before, and decoded. Then the rows and the pager are rebuilt.
- A render that a newer change replaces is aborted, with its fragment
  requests.

The last two points are fixes this measurement led to (below).

`demo/measure/interact.js` takes eleven steps through three views:
`/articles-scolta`; `/articles-sql-ajax`, the SQL view's display with "Use
AJAX" on, which replaces the listing in place; and `/articles-sql`, which
submits and loads a new page. Both SQL displays run their query every time
(Views caching off, page cache uninstalled for the run, so the dynamic page
cache finds them uncacheable). A step is timed from the click on Apply or
on a pager link, recorded by the page, to a mark the page sets once the new
rows are in the document: `scolta-views:rendered`, the AJAX response's
rows inserted, or the new page's rows parsed. Every step's node IDs are
checked against the SQL page's for the same query; all matched. Three of
the 660 SQL page steps at 5,000 were lost to a bug in the script's wait,
since fixed, so those cells have four repetitions. The steps,
from the listing as it first loads (newest first, no filter):

1. the most used tag; 2. the second, all of; 3. both moved to "Any of
   tags"; 4. the category with the most rows left; 5. promoted set to "No",
   which keeps nine rows in ten so that the paging steps have pages; 6. sort
   by title (the order stays descending); 7. ascending; 8. next page;
   9. page 200; 10. clear every filter (the sort stays); 11. five category
   changes 300 ms apart.

They run in that order in one page ("session"), and each on its own from a
fresh load of the listing it starts from, in a new browser context
("alone"). Each is then repeated in a second page of the same context, so
that its fragments come from the HTTP cache. Five repetitions at each
condition; cells are the median and, in brackets, the worst, in
milliseconds. "4G" is 9 Mbps and 170 ms latency; the third condition adds a
four times slower CPU.

Two things in the demo had to change for a fair rival. Its nginx now
compresses pages and AJAX responses, as any production server does;
without that each SQL response was 400 KB, most of it the two 2,000-option
tag selects. (The speed tables above were measured before; compression
would lower the SQL page's 4G times there.) And Views AJAX in Drupal 11
sends the address bar's query string with every request, leaving out only
the names of the form's `<input>` elements: once a change has put
`tags[0]=…` in the URL, removing that tag from the multiple select does not
remove it from the request, and the listing stays filtered. The demo drops
the `setBrowserUrl` command for its AJAX display, so the URL does not
change, and the script reaches each starting state through the form.

"Page 200" in the session is the listing's last page, page 4 at 5,000 and
page 50 at 100,000, whose rows were already on screen at the top of the
title Z to A sort; on its own it is page 200 of the unfiltered listing.

At 100,000 articles, session:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 23 (26) | 152 (157) | 171 (173) | 543 (547) | 241 (285) | 257 (259) | 562 (569) | 291 (300) | 405 (477) |
| add a second tag, all of | 19 (23) | 177 (180) | 189 (195) | 541 (546) | 233 (317) | 248 (255) | 557 (559) | 268 (271) | 411 (489) |
| switch the tags to any of | 18 (19) | 746 (748) | 797 (812) | 192 (194) | 784 (935) | 802 (962) | 207 (212) | 801 (823) | 963 (1,080) |
| change category | 17 (19) | 137 (140) | 152 (159) | 723 (730) | 230 (236) | 247 (261) | 733 (743) | 269 (274) | 397 (485) |
| toggle promoted | 17 (23) | 138 (142) | 154 (162) | 188 (192) | 239 (242) | 247 (250) | 205 (207) | 269 (272) | 392 (484) |
| sort by title | 20 (23) | 133 (144) | 153 (156) | 720 (723) | 234 (239) | 230 (247) | 737 (741) | 267 (271) | 399 (535) |
| flip the direction | 18 (24) | 137 (141) | 155 (165) | 549 (551) | 236 (240) | 247 (253) | 564 (566) | 272 (275) | 252 (378) |
| next page | 21 (23) | 141 (143) | 132 (139) | 722 (725) | 237 (239) | 225 (230) | 727 (739) | 267 (276) | 397 (489) |
| jump to page 200 | 1 (2) | 126 (133) | 131 (132) | 3 (3) | 234 (237) | 236 (241) | 7 (8) | 268 (275) | 374 (442) |
| clear all filters | 19 (24) | 239 (241) | 248 (262) | 714 (720) | 270 (276) | 271 (281) | 732 (737) | 292 (344) | 277 (613) |
| 5 filter changes, 300 ms apart, after the last | 17 (25) | 138 (141) | 147 (149) | 724 (742) | 236 (241) | 247 (249) | 733 (736) | 266 (272) | 380 (405) |

At 100,000 articles, each step on its own:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 22 (29) | 143 (151) | 173 (178) | 541 (555) | 242 (244) | 254 (266) | 560 (564) | 290 (297) | 411 (417) |
| add a second tag, all of | 23 (27) | 169 (173) | 191 (196) | 545 (548) | 235 (240) | 248 (262) | 559 (564) | 266 (268) | 402 (415) |
| switch the tags to any of | 26 (30) | 735 (751) | 814 (822) | 551 (563) | 755 (790) | 815 (826) | 568 (576) | 800 (836) | 1,018 (1,080) |
| change category | 24 (30) | 137 (139) | 165 (168) | 720 (721) | 237 (240) | 253 (259) | 736 (740) | 268 (296) | 409 (418) |
| toggle promoted | 22 (26) | 134 (136) | 164 (174) | 190 (191) | 235 (240) | 247 (250) | 208 (215) | 270 (271) | 394 (397) |
| sort by title | 24 (40) | 133 (136) | 159 (165) | 719 (731) | 239 (248) | 257 (262) | 733 (750) | 267 (278) | 397 (400) |
| flip the direction | 29 (30) | 133 (138) | 160 (163) | 718 (727) | 239 (255) | 254 (260) | 735 (746) | 268 (275) | 403 (405) |
| next page | 26 (30) | 139 (141) | 135 (141) | 719 (723) | 236 (255) | 232 (235) | 718 (727) | 287 (298) | 382 (395) |
| jump to page 200 | 28 (35) | 138 (141) | 140 (157) | 722 (735) | 242 (248) | 231 (238) | 724 (726) | 277 (294) | 386 (395) |
| clear all filters | 24 (27) | 235 (240) | 255 (259) | 714 (726) | 272 (333) | 276 (296) | 730 (735) | 288 (304) | 424 (432) |
| 5 filter changes, 300 ms apart, after the last | 19 (20) | 138 (142) | 153 (156) | 727 (734) | 231 (239) | 255 (273) | 737 (742) | 268 (280) | 392 (410) |

Where the Scolta time goes at 100,000, session: compute is from the click
to the matching pages ordered and sliced, fetch is the fragments, build is
the rows and pager in the DOM. The last column is the same step in the
second page, with every fragment in the HTTP cache.

| | unthrottled: compute / fetch / build | 4G: compute / fetch / build | 4G, CPU ×4: compute / fetch / build | 4G, rows cached by a first run |
| --- | --- | --- | --- | --- |
| add a popular tag | 6 / 17 / 0 | 6 / 536 / 1 | 24 / 536 / 2 | 23 (24) |
| add a second tag, all of | 5 / 14 / 0 | 5 / 535 / 1 | 20 / 535 / 2 | 19 (21) |
| switch the tags to any of | 5 / 13 / 0 | 5 / 185 / 1 | 21 / 184 / 2 | 17 (21) |
| change category | 4 / 13 / 0 | 5 / 718 / 1 | 19 / 714 / 2 | 20 (23) |
| toggle promoted | 5 / 11 / 0 | 5 / 182 / 1 | 22 / 182 / 2 | 17 (24) |
| sort by title | 6 / 14 / 0 | 6 / 713 / 1 | 23 / 713 / 2 | 19 (20) |
| flip the direction | 5 / 12 / 0 | 5 / 543 / 1 | 21 / 540 / 2 | 19 (21) |
| next page | 1 / 18 / 3 | 1 / 714 / 8 | 2 / 714 / 11 | 21 (25) |
| jump to page 200 | 1 / 0 / 1 | 1 / 0 / 2 | 2 / 0 / 5 | 2 (2) |
| clear all filters | 4 / 15 / 0 | 4 / 708 / 1 | 17 / 713 / 2 | 22 (26) |
| 5 filter changes, 300 ms apart, after the last | 4 / 13 / 0 | 4 / 718 / 2 | 17 / 715 / 2 | 17 (18) |

At 5,000 articles, session:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 24 (28) | 145 (249) | 150 (172) | 541 (543) | 239 (256) | 253 (259) | 536 (548) | 296 (350) | 400 (475) |
| add a second tag, all of | 19 (148) | 135 (311) | 147 (169) | 540 (543) | 237 (245) | 242 (249) | 538 (544) | 270 (315) | 403 (409) |
| switch the tags to any of | 16 (23) | 148 (284) | 163 (201) | 181 (184) | 236 (240) | 244 (248) | 183 (186) | 269 (322) | 366 (413) |
| change category | 19 (40) | 131 (250) | 142 (194) | 538 (543) | 237 (258) | 246 (253) | 541 (544) | 273 (317) | 257 (396) |
| toggle promoted | 17 (24) | 131 (201) | 144 (223) | 181 (183) | 234 (237) | 251 (256) | 190 (193) | 269 (316) | 408 (509) |
| sort by title | 20 (33) | 130 (255) | 157 (171) | 535 (542) | 232 (286) | 251 (253) | 544 (552) | 270 (327) | 402 (550) |
| flip the direction | 19 (22) | 128 (283) | 148 (175) | 536 (542) | 235 (259) | 239 (244) | 544 (551) | 270 (316) | 337 (514) |
| next page | 22 (25) | 130 (249) | 138 (149) | 366 (374) | 237 (259) | 229 (238) | 377 (381) | 279 (321) | 328 (581) |
| jump to page 200 | 1 (2) | 123 (261) | 136 (152) | 3 (4) | 235 (239) | 227 (235) | 6 (9) | 278 (310) | 334 (510) |
| clear all filters | 19 (33) | 136 (262) | 146 (167) | 718 (727) | 241 (259) | 242 (252) | 716 (717) | 275 (325) | 415 (533) |
| 5 filter changes, 300 ms apart, after the last | 19 (79) | 132 (296) | 147 (184) | 734 (742) | 239 (287) | 238 (241) | 734 (738) | 271 (332) | 411 (523) |

At 5,000 articles, each step on its own:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 22 (33) | 143 (283) | 151 (193) | 543 (546) | 239 (275) | 258 (263) | 543 (549) | 306 (362) | 402 (587) |
| add a second tag, all of | 23 (35) | 132 (225) | 148 (190) | 539 (541) | 235 (276) | 252 (257) | 542 (550) | 274 (326) | 404 (665) |
| switch the tags to any of | 24 (24) | 137 (212) | 156 (184) | 539 (543) | 237 (242) | 251 (255) | 546 (546) | 311 (322) | 392 (595) |
| change category | 24 (28) | 163 (291) | 152 (162) | 718 (723) | 231 (246) | 249 (297) | 720 (726) | 283 (313) | 401 (596) |
| toggle promoted | 20 (27) | 182 (222) | 152 (155) | 186 (188) | 234 (240) | 254 (259) | 189 (196) | 271 (309) | 399 (668) |
| sort by title | 24 (35) | 167 (219) | 154 (180) | 537 (543) | 234 (285) | 260 (265) | 538 (543) | 277 (300) | 399 (627) |
| flip the direction | 30 (76) | 185 (221) | 146 (164) | 713 (722) | 237 (241) | 251 (257) | 727 (728) | 273 (288) | 404 (656) |
| next page | 36 (38) | 193 (250) | 133 (152) | 722 (728) | 238 (240) | 234 (239) | 722 (740) | 296 (318) | 379 (555) |
| jump to page 200 | 30 (36) | 185 (212) | 131 (141) | 723 (724) | 238 (240) | 228 (239) | 724 (740) | 286 (363) | 382 (501) |
| clear all filters | 25 (36) | 184 (238) | 161 (195) | 711 (721) | 236 (245) | 258 (262) | 720 (738) | 277 (305) | 410 (649) |
| 5 filter changes, 300 ms apart, after the last | 24 (32) | 220 (265) | 162 (187) | 726 (733) | 236 (238) | 239 (251) | 717 (737) | 268 (311) | 400 (485) |

| | unthrottled: compute / fetch / build | 4G: compute / fetch / build | 4G, CPU ×4: compute / fetch / build | 4G, rows cached by a first run |
| --- | --- | --- | --- | --- |
| add a popular tag | 2 / 21 / 0 | 2 / 538 / 1 | 7 / 528 / 2 | 24 (25) |
| add a second tag, all of | 1 / 17 / 0 | 1 / 538 / 1 | 4 / 532 / 2 | 17 (21) |
| switch the tags to any of | 1 / 15 / 0 | 1 / 178 / 1 | 4 / 177 / 2 | 16 (16) |
| change category | 1 / 17 / 0 | 1 / 536 / 1 | 4 / 535 / 2 | 23 (26) |
| toggle promoted | 1 / 15 / 0 | 1 / 179 / 1 | 5 / 184 / 2 | 16 (17) |
| sort by title | 1 / 19 / 0 | 1 / 533 / 1 | 5 / 537 / 2 | 18 (23) |
| flip the direction | 1 / 17 / 0 | 1 / 535 / 1 | 5 / 537 / 2 | 19 (24) |
| next page | 1 / 19 / 3 | 1 / 359 / 6 | 2 / 363 / 12 | 18 (22) |
| jump to page 200 | 0 / 0 / 1 | 1 / 0 / 2 | 2 / 0 / 4 | 2 (2) |
| clear all filters | 1 / 17 / 0 | 1 / 716 / 1 | 4 / 710 / 2 | 17 (23) |
| 5 filter changes, 300 ms apart, after the last | 1 / 18 / 0 | 1 / 732 / 1 | 4 / 729 / 2 | 22 (23) |

Per step the Scolta view fetches one fragment of about 1.3 KB per new row
(20–26 KB for a full page) and nothing else; the AJAX view one gzipped
response of about 38 KB, most of it the form; the SQL page one page of
37 KB, with its seven CSS and JavaScript files from the HTTP cache. The
raw results are `docs/measurements/*-interact.json`, and
`demo/measure/interact-table.js` prints them as tables.

**Fixes.** The first runs, with the code before the fixes, are in
`docs/measurements/*-interact-before-fixes.json`.

- *Rows shown again were fetched and decoded again.* Every render fetched
  all its fragments, from the HTTP cache when it had them. The last 200
  rows are now kept decoded (`39c1665`). On 4G at 100,000, session: the
  jump whose rows were on screen 14 → 3 ms (unthrottled 16 → 1); with CPU
  ×4, 21 → 7. A change that keeps some rows now fetches only the others;
  a page reload still empties the cache.
- *A replaced render kept its fragment requests.* A change made before the
  last one's rows arrived queued its requests behind the old ones on the
  six connections. They are now aborted (`080b734`). Five changes 300 ms
  apart, time after the last: 4G at 100,000 1,362 → 724 ms in the session
  and 1,527 → 727 on its own; at 5,000 1,569 → 734; wire bytes 119 → 67 KB
  and 128 → 63 KB.

Neither the facet nor the sorts file was fetched or decoded again by any
step (see [the request log of one change](docs/screenshots/request-log-in-page.png)),
and compute is small: 4–6 ms at 100,000 unthrottled, 17–24 ms with the
CPU four times slower, 1–2 and 4–7 ms at 5,000.

**Where it wins and loses.** Unthrottled the Scolta view answers a change
in 16–30 ms against 125–250 ms for the SQL views (750–800 for "any of" at
100,000), and when every row it needs is already loaded it wins on any
network: 2–60 ms. On 4G it loses whenever the rows are new, and the cost is
round trips, not bytes: the demo serves HTTP/1.1, six connections at 170 ms
each, so 1–6 new rows take about 185 ms, 7–12 about 365, 13–18 about 545
and 19–20 about 720, while SQL AJAX takes 230–270 ms and the SQL page
225–270 whatever the step. At 100,000 on 4G a filter change with a full
page of new rows takes 720 ms against 235 for AJAX, three times as long;
one that keeps most rows (promoted, 3 new) 188 against 239. It wins
outright on "any of" tags at 100,000, 192 ms in the session and 551 on its
own against 755–815 for both SQL views, which need DISTINCT there. With
the CPU four times slower the SQL page slows to 250–1,080 ms and AJAX to
266–823, while Scolta's compute grows from 5 to about 20 ms; the ranking
stays. The index size hardly matters: 5,000 and 100,000 differ by 4 ms of
compute. Fewer round trips would change the result: HTTP/2, or the
fragments of a listing page in one request.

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
- Fragments grouped so that a listing page loads its rows in one request
  or a few: on 4G over HTTP/1.1 an in-page change costs a 180 ms round trip
  per six new rows, three times the SQL view's time for a full page.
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
