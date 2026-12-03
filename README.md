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

The last two points, and keeping the elements of rows that stay, are fixes
this measurement led to (below).

`demo/measure/interact.js` takes eleven steps through three views:
`/articles-scolta`; `/articles-sql-ajax`, the SQL view's display with "Use
AJAX" on, which replaces the listing in place; and `/articles-sql`, which
submits and loads a new page. Both SQL displays run their query every time
(Views caching off, page cache uninstalled for the run, so the dynamic page
cache finds them uncacheable); the script puts back the settings it found.
A step is timed from the click on Apply or on a pager link, recorded by the
page, to a mark the page sets once the new rows are in the document:
`scolta-views:rendered`, the AJAX response's rows inserted, or the new
page's rows parsed. Every step's node IDs are checked against a SQL query
for the same filters, sort and page; all matched, and no step failed. The
steps, from the listing as it first loads (newest first, no filter):

1. the most used tag; 2. the second, all of; 3. both moved to "Any of
   tags"; 4. the category with the most rows left; 5. promoted set to "No",
   which keeps nine rows in ten so that the paging steps have pages; 6. sort
   by title (the order stays descending); 7. ascending; 8. next page;
   9. the last page; 10. clear every filter (the sort stays); 11. five
   category changes, a click every 300 ms from the first.

They run in that order in one page ("session"), and each on its own from a
fresh load of the listing it starts from, in a new browser context
("alone"). Each is then repeated in a second page of the same context, so
that its fragments come from the HTTP cache. Five repetitions at each
condition; cells are the median and, in brackets, the worst, in
milliseconds. "4G" is 9 Mbps and 170 ms latency; the third condition adds a
four times slower CPU.

Step 9 differs between the two. In the session it is the listing's last
page, page 4 at 5,000 and page 50 at 100,000, whose rows were already on
screen at the top of the title Z to A sort ("jump to the last page"); on
its own it is page 200 of the unfiltered listing, all new rows ("jump to
page 200"). Each result records the page it went to.

The burst is timed from its last click, since the visitor's own clicking
takes the rest. A visitor can only click as fast as the view lets them:
the SQL page replaces the form on every load, and the AJAX view disables
the button while a request runs and puts back the form with the values it
sent, so with the CPU four times slower their clicks came 450–550 ms apart,
not 300, and every AJAX burst there needed one click again for the last
choice to hold. Scolta's clicks were 300 ms apart in every condition.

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
change. That covers changes made on the page, not a visitor who arrives
with filters already in the URL: those still cannot be cleared from the
form, a defect in Views AJAX that the demo does not work around. The script
reaches each starting state through the form.

At 100,000 articles, session:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 22 (24) | 141 (158) | 170 (177) | 542 (550) | 242 (244) | 257 (261) | 567 (573) | 284 (296) | 403 (410) |
| add a second tag, all of | 19 (25) | 163 (171) | 189 (197) | 545 (551) | 232 (240) | 252 (257) | 561 (562) | 265 (273) | 410 (433) |
| switch the tags to any of | 19 (26) | 728 (762) | 760 (802) | 190 (192) | 738 (755) | 754 (801) | 209 (210) | 768 (795) | 939 (1,038) |
| change category | 19 (19) | 128 (146) | 159 (164) | 720 (725) | 236 (240) | 243 (247) | 737 (741) | 267 (270) | 257 (406) |
| toggle promoted | 17 (21) | 131 (147) | 150 (160) | 189 (190) | 231 (232) | 245 (248) | 207 (209) | 261 (266) | 393 (399) |
| sort by title | 19 (22) | 129 (137) | 155 (156) | 719 (725) | 235 (239) | 237 (253) | 740 (743) | 263 (268) | 389 (400) |
| flip the direction | 18 (20) | 129 (145) | 150 (156) | 545 (552) | 240 (242) | 243 (246) | 563 (574) | 268 (271) | 348 (407) |
| next page | 18 (22) | 132 (159) | 132 (143) | 723 (727) | 239 (242) | 225 (232) | 728 (729) | 268 (271) | 310 (385) |
| jump to the last page | 1 (2) | 124 (134) | 134 (134) | 3 (3) | 236 (240) | 231 (237) | 6 (7) | 264 (271) | 323 (394) |
| clear all filters | 18 (27) | 221 (273) | 249 (258) | 719 (722) | 253 (260) | 264 (309) | 731 (734) | 286 (296) | 275 (284) |
| 5 filter changes, 300 ms apart, after the last | 18 (26) | 134 (142) | 157 (182) | 729 (731) | 231 (240) | 244 (257) | 737 (738) | 264 (266) | 248 (378) |

At 100,000 articles, each step on its own:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 30 (31) | 142 (152) | 167 (180) | 544 (552) | 242 (247) | 252 (257) | 563 (565) | 284 (292) | 395 (401) |
| add a second tag, all of | 22 (24) | 155 (174) | 195 (200) | 543 (550) | 234 (239) | 246 (256) | 565 (569) | 262 (265) | 403 (411) |
| switch the tags to any of | 24 (30) | 710 (738) | 791 (845) | 544 (551) | 740 (781) | 789 (822) | 566 (569) | 761 (785) | 915 (1,035) |
| change category | 24 (27) | 131 (133) | 160 (850) | 721 (722) | 239 (240) | 251 (263) | 732 (738) | 265 (268) | 390 (415) |
| toggle promoted | 22 (25) | 130 (139) | 160 (241) | 186 (192) | 235 (240) | 254 (265) | 205 (211) | 265 (266) | 387 (402) |
| sort by title | 26 (31) | 127 (134) | 156 (278) | 719 (728) | 238 (239) | 249 (258) | 734 (746) | 266 (267) | 385 (403) |
| flip the direction | 24 (28) | 130 (139) | 164 (232) | 717 (724) | 238 (241) | 250 (256) | 729 (734) | 264 (269) | 407 (412) |
| next page | 26 (27) | 135 (140) | 141 (218) | 719 (728) | 239 (240) | 231 (246) | 721 (736) | 288 (292) | 370 (393) |
| jump to page 200 | 25 (26) | 135 (159) | 134 (193) | 716 (726) | 238 (245) | 227 (245) | 730 (740) | 278 (279) | 368 (380) |
| clear all filters | 25 (27) | 224 (234) | 250 (337) | 721 (728) | 249 (264) | 279 (288) | 732 (744) | 286 (288) | 409 (424) |
| 5 filter changes, 300 ms apart, after the last | 17 (20) | 143 (170) | 152 (226) | 726 (735) | 233 (239) | 246 (251) | 734 (737) | 268 (269) | 386 (393) |

At 100,000 articles, the same steps again in a second page, with the
fragments they need in the HTTP cache. Session:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 23 (29) | 153 (190) | 176 (201) | 23 (28) | 230 (237) | 256 (260) | 52 (70) | 280 (286) | 394 (405) |
| add a second tag, all of | 19 (19) | 161 (178) | 191 (207) | 18 (24) | 237 (240) | 250 (258) | 37 (38) | 265 (271) | 421 (450) |
| switch the tags to any of | 18 (25) | 698 (756) | 773 (811) | 16 (19) | 744 (749) | 759 (818) | 32 (34) | 777 (783) | 1,012 (1,050) |
| change category | 17 (20) | 135 (137) | 150 (158) | 19 (19) | 236 (241) | 246 (255) | 39 (40) | 266 (270) | 249 (404) |
| toggle promoted | 19 (22) | 128 (141) | 152 (175) | 17 (25) | 234 (239) | 241 (256) | 30 (32) | 266 (272) | 385 (396) |
| sort by title | 18 (19) | 128 (139) | 155 (168) | 21 (27) | 234 (236) | 248 (253) | 43 (46) | 264 (266) | 375 (402) |
| flip the direction | 15 (19) | 132 (157) | 154 (167) | 23 (24) | 234 (242) | 242 (246) | 40 (41) | 266 (268) | 348 (414) |
| next page | 21 (26) | 138 (169) | 136 (156) | 21 (23) | 232 (237) | 231 (240) | 37 (39) | 265 (269) | 319 (402) |
| jump to the last page | 1 (2) | 126 (155) | 126 (143) | 2 (2) | 234 (235) | 230 (234) | 7 (9) | 264 (266) | 360 (421) |
| clear all filters | 18 (24) | 221 (241) | 245 (259) | 20 (25) | 264 (267) | 264 (333) | 36 (38) | 287 (305) | 366 (433) |
| 5 filter changes, 300 ms apart, after the last | 17 (19) | 138 (150) | 151 (163) | 16 (25) | 234 (240) | 247 (251) | 34 (36) | 267 (269) | 379 (411) |

Each step on its own:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 23 (27) | 142 (161) | 162 (191) | 24 (28) | 229 (237) | 257 (263) | 51 (66) | 278 (289) | 392 (403) |
| add a second tag, all of | 21 (26) | 157 (170) | 202 (231) | 23 (30) | 235 (241) | 251 (266) | 57 (63) | 264 (268) | 385 (407) |
| switch the tags to any of | 25 (29) | 705 (746) | 790 (903) | 25 (27) | 743 (759) | 758 (815) | 53 (53) | 774 (801) | 945 (1,038) |
| change category | 24 (34) | 133 (134) | 168 (210) | 25 (29) | 234 (238) | 243 (265) | 53 (61) | 264 (271) | 387 (409) |
| toggle promoted | 20 (24) | 130 (133) | 160 (246) | 21 (28) | 235 (239) | 257 (259) | 42 (53) | 264 (265) | 386 (398) |
| sort by title | 23 (29) | 130 (136) | 160 (296) | 28 (35) | 238 (242) | 250 (256) | 54 (54) | 268 (272) | 386 (398) |
| flip the direction | 23 (30) | 127 (146) | 162 (293) | 23 (26) | 239 (242) | 248 (251) | 53 (66) | 268 (273) | 390 (393) |
| next page | 27 (33) | 135 (139) | 143 (242) | 32 (34) | 236 (241) | 226 (232) | 45 (60) | 265 (269) | 366 (375) |
| jump to page 200 | 26 (30) | 130 (141) | 141 (223) | 28 (39) | 235 (239) | 224 (229) | 51 (75) | 277 (282) | 377 (388) |
| clear all filters | 24 (28) | 221 (226) | 254 (321) | 23 (27) | 256 (290) | 280 (297) | 48 (59) | 284 (300) | 409 (416) |
| 5 filter changes, 300 ms apart, after the last | 17 (19) | 130 (139) | 159 (218) | 16 (23) | 238 (240) | 245 (245) | 34 (35) | 264 (277) | 377 (391) |

Where the Scolta time goes at 100,000, session: compute is from the click
to the matching pages ordered and sliced, fetch is the fragments, build is
the rows and pager in the DOM.

| | unthrottled: compute / fetch / build | 4G: compute / fetch / build | 4G, CPU ×4: compute / fetch / build |
| --- | --- | --- | --- |
| add a popular tag | 6 (6) / 17 (18) / 0 (1) | 6 (7) / 535 (543) / 1 (1) | 25 (27) / 539 (548) / 2 (2) |
| add a second tag, all of | 5 (5) / 14 (19) / 0 (0) | 5 (6) / 538 (544) / 1 (1) | 19 (21) / 540 (541) / 2 (2) |
| switch the tags to any of | 5 (6) / 13 (21) / 0 (1) | 5 (5) / 184 (186) / 1 (1) | 21 (22) / 187 (187) / 2 (2) |
| change category | 5 (5) / 14 (14) / 1 (1) | 5 (5) / 714 (718) / 1 (2) | 19 (20) / 716 (719) / 2 (2) |
| toggle promoted | 5 (6) / 11 (15) / 0 (0) | 5 (6) / 183 (184) / 1 (1) | 23 (23) / 183 (185) / 1 (2) |
| sort by title | 6 (6) / 14 (16) / 0 (0) | 6 (6) / 712 (718) / 1 (2) | 23 (24) / 714 (718) / 2 (2) |
| flip the direction | 5 (5) / 13 (14) / 0 (1) | 5 (5) / 539 (547) / 1 (1) | 21 (22) / 540 (551) / 2 (2) |
| next page | 1 (1) / 15 (18) / 3 (3) | 1 (2) / 715 (719) / 7 (8) | 3 (3) / 713 (714) / 12 (12) |
| jump to the last page | 0 (1) / 0 (0) / 1 (1) | 1 (1) / 0 (0) / 2 (2) | 2 (3) / 0 (0) / 4 (5) |
| clear all filters | 4 (4) / 14 (23) / 0 (1) | 4 (4) / 714 (717) / 1 (2) | 16 (18) / 712 (716) / 2 (2) |
| 5 filter changes, 300 ms apart, after the last | 4 (9) / 14 (22) / 0 (0) | 4 (9) / 721 (726) / 1 (2) | 17 (18) / 718 (721) / 2 (2) |

At 5,000 articles, session:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 21 (28) | 127 (141) | 150 (151) | 539 (540) | 240 (242) | 250 (260) | 546 (550) | 288 (303) | 395 (412) |
| add a second tag, all of | 20 (23) | 124 (128) | 142 (148) | 537 (545) | 237 (242) | 251 (258) | 544 (544) | 268 (272) | 414 (427) |
| switch the tags to any of | 16 (22) | 128 (131) | 143 (156) | 180 (185) | 238 (240) | 240 (256) | 188 (188) | 268 (276) | 253 (261) |
| change category | 22 (29) | 120 (123) | 141 (152) | 541 (543) | 233 (240) | 245 (252) | 542 (553) | 267 (279) | 257 (397) |
| toggle promoted | 16 (22) | 121 (123) | 140 (144) | 182 (188) | 233 (236) | 246 (251) | 187 (190) | 265 (270) | 381 (408) |
| sort by title | 21 (26) | 119 (147) | 144 (167) | 536 (552) | 234 (241) | 244 (251) | 549 (552) | 265 (269) | 380 (391) |
| flip the direction | 15 (40) | 128 (134) | 138 (149) | 539 (546) | 240 (241) | 248 (251) | 535 (547) | 267 (273) | 255 (373) |
| next page | 17 (24) | 121 (124) | 120 (136) | 366 (374) | 236 (239) | 226 (239) | 376 (380) | 268 (271) | 334 (398) |
| jump to the last page | 1 (2) | 112 (115) | 114 (121) | 3 (4) | 236 (238) | 224 (247) | 6 (7) | 262 (272) | 277 (326) |
| clear all filters | 18 (27) | 133 (154) | 136 (154) | 716 (726) | 237 (243) | 241 (246) | 715 (717) | 268 (277) | 385 (422) |
| 5 filter changes, 300 ms apart, after the last | 17 (23) | 128 (135) | 147 (170) | 729 (737) | 231 (239) | 242 (246) | 725 (735) | 263 (276) | 350 (400) |

At 5,000 articles, each step on its own:

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 23 (26) | 128 (162) | 150 (151) | 542 (548) | 239 (245) | 248 (255) | 538 (547) | 287 (305) | 397 (400) |
| add a second tag, all of | 23 (29) | 126 (136) | 155 (161) | 538 (540) | 235 (241) | 254 (260) | 542 (550) | 265 (272) | 400 (402) |
| switch the tags to any of | 24 (33) | 124 (147) | 148 (182) | 542 (546) | 237 (244) | 244 (257) | 546 (551) | 268 (269) | 397 (413) |
| change category | 24 (26) | 131 (132) | 148 (157) | 716 (725) | 233 (241) | 248 (262) | 715 (718) | 270 (271) | 394 (407) |
| toggle promoted | 22 (23) | 122 (188) | 153 (215) | 181 (189) | 237 (241) | 252 (259) | 189 (194) | 270 (273) | 389 (392) |
| sort by title | 24 (29) | 123 (155) | 153 (180) | 534 (546) | 235 (242) | 249 (258) | 543 (551) | 266 (290) | 396 (404) |
| flip the direction | 22 (23) | 130 (197) | 143 (156) | 714 (716) | 234 (241) | 246 (257) | 717 (727) | 269 (296) | 386 (396) |
| next page | 23 (26) | 128 (143) | 127 (133) | 722 (727) | 242 (243) | 227 (236) | 725 (729) | 290 (320) | 386 (390) |
| jump to page 200 | 21 (25) | 128 (182) | 127 (130) | 721 (727) | 238 (244) | 226 (229) | 728 (733) | 289 (302) | 367 (373) |
| clear all filters | 24 (27) | 129 (188) | 147 (152) | 717 (719) | 237 (240) | 247 (261) | 714 (718) | 267 (274) | 395 (396) |
| 5 filter changes, 300 ms apart, after the last | 21 (24) | 135 (140) | 144 (189) | 731 (737) | 234 (237) | 246 (254) | 725 (737) | 268 (270) | 388 (406) |

At 5,000 articles, again with the fragments in the HTTP cache, session
(each step on its own is in the raw results):

| | Scolta unthrottled | SQL AJAX unthrottled | SQL page unthrottled | Scolta 4G | SQL AJAX 4G | SQL page 4G | Scolta 4G, CPU ×4 | SQL AJAX 4G, CPU ×4 | SQL page 4G, CPU ×4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| add a popular tag | 23 (26) | 127 (160) | 151 (157) | 23 (26) | 235 (250) | 254 (266) | 34 (41) | 285 (298) | 406 (411) |
| add a second tag, all of | 17 (18) | 124 (185) | 144 (155) | 23 (23) | 240 (241) | 245 (249) | 27 (33) | 263 (271) | 401 (422) |
| switch the tags to any of | 17 (19) | 127 (192) | 148 (161) | 17 (23) | 235 (241) | 240 (253) | 17 (18) | 269 (270) | 342 (404) |
| change category | 19 (21) | 123 (158) | 144 (155) | 17 (25) | 233 (239) | 240 (260) | 27 (29) | 270 (270) | 346 (388) |
| toggle promoted | 17 (18) | 120 (140) | 144 (156) | 13 (16) | 234 (239) | 244 (246) | 20 (23) | 268 (275) | 379 (398) |
| sort by title | 19 (27) | 119 (132) | 139 (148) | 18 (24) | 236 (241) | 239 (246) | 25 (32) | 263 (271) | 378 (408) |
| flip the direction | 18 (23) | 124 (126) | 147 (152) | 20 (22) | 238 (241) | 237 (241) | 23 (29) | 266 (268) | 395 (409) |
| next page | 16 (22) | 121 (122) | 130 (133) | 23 (26) | 236 (240) | 227 (231) | 32 (39) | 266 (272) | 242 (388) |
| jump to the last page | 1 (2) | 109 (132) | 117 (126) | 2 (2) | 233 (239) | 229 (234) | 6 (8) | 263 (267) | 310 (379) |
| clear all filters | 19 (24) | 127 (148) | 151 (154) | 19 (24) | 240 (242) | 245 (250) | 26 (32) | 270 (279) | 347 (403) |
| 5 filter changes, 300 ms apart, after the last | 18 (19) | 129 (177) | 147 (159) | 18 (20) | 234 (240) | 242 (254) | 27 (34) | 265 (274) | 339 (401) |

Where the Scolta time goes at 5,000, session:

| | unthrottled: compute / fetch / build | 4G: compute / fetch / build | 4G, CPU ×4: compute / fetch / build |
| --- | --- | --- | --- |
| add a popular tag | 1 (2) / 18 (26) / 0 (0) | 1 (2) / 537 (538) / 1 (1) | 6 (6) / 538 (542) / 2 (2) |
| add a second tag, all of | 1 (1) / 19 (22) / 0 (1) | 1 (1) / 535 (543) / 1 (1) | 5 (5) / 537 (538) / 2 (3) |
| switch the tags to any of | 1 (2) / 15 (21) / 0 (1) | 1 (1) / 178 (183) / 2 (2) | 4 (4) / 182 (183) / 2 (2) |
| change category | 1 (1) / 21 (27) / 0 (1) | 1 (1) / 539 (541) / 1 (1) | 4 (4) / 537 (548) / 2 (2) |
| toggle promoted | 1 (1) / 15 (21) / 0 (0) | 1 (1) / 181 (187) / 1 (1) | 4 (5) / 182 (185) / 1 (2) |
| sort by title | 1 (1) / 20 (25) / 0 (1) | 1 (1) / 534 (550) / 1 (1) | 5 (5) / 543 (546) / 2 (2) |
| flip the direction | 1 (1) / 14 (38) / 0 (1) | 1 (1) / 537 (544) / 1 (1) | 4 (4) / 530 (542) / 2 (2) |
| next page | 0 (1) / 14 (21) / 3 (3) | 1 (1) / 358 (367) / 6 (7) | 2 (3) / 363 (367) / 11 (11) |
| jump to the last page | 0 (1) / 0 (0) / 1 (1) | 1 (2) / 0 (0) / 2 (2) | 2 (3) / 0 (0) / 4 (5) |
| clear all filters | 1 (1) / 17 (26) / 0 (0) | 1 (1) / 715 (724) / 1 (1) | 3 (4) / 710 (713) / 2 (2) |
| 5 filter changes, 300 ms apart, after the last | 1 (2) / 16 (21) / 0 (1) | 1 (3) / 726 (736) / 1 (2) | 3 (4) / 720 (729) / 2 (2) |

Per step the Scolta view fetches one fragment of about 1.3 KB per new row
(20–26 KB for a full page) and nothing else; the AJAX view one gzipped
response of about 38 KB, most of it the form; the SQL page one page of
37 KB, with its seven CSS and JavaScript files from the HTTP cache. The
raw results are `docs/measurements/*-interact.json`, and
`demo/measure/interact-table.js` prints any mode and run of them as tables,
with request counts and bytes. The SQL AJAX results come from a later run
of the same script, after its retry for a reset form was added; the other
views' results are from the run before, whose AJAX bursts with the CPU
slowed had failed.

**Fixes.** Each was measured against the code before the fixes (`163e5f8`)
with the same script, the Scolta view only, at 5,000 on 4G and on 4G with
the CPU slowed: `docs/measurements/small-interact-before-fixes.json` and
`small-interact-after-fixes.json`. `large-interact-before-fixes.json` is the
first run at 100,000, made with the script before its burst kept a
steady 300 ms, so only its other steps compare.

- *Rows shown again were fetched and decoded again.* Every render fetched
  all its fragments, from the HTTP cache when it had them. The last 200
  rows are now kept decoded (`39c1665`). The jump to the last page, whose
  rows were on screen: 19 → 3 ms on 4G, 22 → 6 with the CPU slowed, 15 → 2
  in the second page; at 100,000, 14 → 3 and 21 → 6. A change that keeps
  some rows now fetches only the others; a page reload still empties the
  cache.
- *A replaced render kept its fragment requests.* A change made before the
  last one's rows arrived queued its requests behind the old ones on the
  six connections. They are now aborted (`080b734`). Five changes 300 ms
  apart, time after the last: 1,814 → 722 ms on 4G in the session and
  1,839 → 731 on its own; with the CPU slowed 1,843 → 725 and 1,871 → 722;
  wire bytes 128 → 56 KB. An aborted fragment is not in the HTTP cache, so
  the burst in the second page now fetches about 30 KB again, with no
  change in its time (14 ms).
- *Every render built every row again.* The elements of rows that stay
  through a change are now kept (`a9f1473`), so a kept row keeps its focus,
  selection and loaded images. It makes no measurable difference to the
  time: building a page of 20 rows takes 1–2 ms (11–12 for a page change
  with the CPU slowed, which rebuilds the pager) before and after.

Neither the facet nor the sorts file was fetched or decoded again by any
step (see [the request log of one change](docs/screenshots/request-log-in-page.png)),
and compute is small: 4–6 ms at 100,000 unthrottled, 16–25 ms with the
CPU four times slower, 0–1 and 2–6 ms at 5,000; the worst of any step was
27 ms.

**Where it wins and loses.** It depends on how many rows a change needs
that the page has not loaded, not on the index size or the CPU. With none
or a few to fetch, Scolta wins in every condition. Unthrottled it answers a
change in 1–30 ms against 110–250 ms for the SQL views (700–850 for "any
of" at 100,000). When every row is already loaded, in the page or in the
HTTP cache, it takes 2–32 ms on 4G (up to 57 with the CPU slowed) against
230–290 for AJAX and 225–420 for the SQL page. On 4G with up to six new
rows (promoted, 3 new; "any of" after "all of", in the session) it takes
180–190 ms against 230–240 for AJAX. It also wins on "any of" tags at
100,000, where both SQL views need DISTINCT: 190 ms in the session, 544 on
its own, against 740–790 for both SQL views. It loses on 4G as soon as a
change needs more than six new rows, which is most filter, sort and page
changes: the demo serves HTTP/1.1, six connections at 170 ms each, so 7–12
new rows take about 365 ms, 13–18 about 540 and 19–20 about 720, while SQL
AJAX takes 230–255 ms and the SQL page 225–280 whatever the step. A full
page of new rows takes 720 ms against 235 for AJAX, three times as long.
The slower CPU does not change this: Scolta's compute grows from 5 to about
20 ms, while the SQL page slows to 250–1,040 ms and AJAX to 260–800, so
Scolta still loses those steps to AJAX, by 270–470 ms. The index size
hardly matters either: 5,000 and 100,000 differ by 4 ms of compute (17 with
the CPU slowed). Fewer round trips would change the result: HTTP/2, or the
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
