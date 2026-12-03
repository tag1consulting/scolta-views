/**
 * @file
 * Runs a listing against Scolta's facet file and the module's sorts file.
 *
 * Nothing here touches the DOM, so the decoding, ordering, paging and value
 * formatting are tested under Node.
 */

const text = new TextDecoder();

function readVarint(bytes, cursor) {
  let value = 0;
  let shift = 0;
  let byte;
  do {
    byte = bytes[cursor.pos];
    cursor.pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
  } while (byte & 0x80);
  return value;
}

function readHeader(bytes, cursor) {
  const end = bytes.indexOf(10, cursor.pos);
  const header = JSON.parse(text.decode(bytes.subarray(cursor.pos, end)));
  cursor.pos = end + 1;
  return header;
}

/**
 * Decodes a scolta-facets file (version 1), already gunzipped.
 *
 * @param {Uint8Array} bytes
 *   The file contents.
 *
 * @return {{pageCount: number, ids: string[], postings: Object<string, Map<string, Uint32Array>>}}
 *   The fragment hash of each page and, per dimension and value, the pages
 *   that carry it in ascending order.
 */
export function decodeFacets(bytes) {
  const cursor = { pos: 0 };
  const header = readHeader(bytes, cursor);
  if (header.format !== 'scolta-facets' || header.version !== 1) {
    throw new Error(`Unsupported facet file ${header.format} ${header.version}`);
  }
  const { pageCount } = header;
  const ids = new Array(pageCount);
  for (let page = 0; page < pageCount; page++) {
    const end = bytes.indexOf(10, cursor.pos);
    ids[page] = text.decode(bytes.subarray(cursor.pos, end));
    cursor.pos = end + 1;
  }
  const postings = {};
  header.dimensions.forEach((dimension) => {
    postings[dimension] = new Map();
    header.values[dimension].forEach(([value]) => {
      const tag = bytes[cursor.pos];
      cursor.pos += 1;
      let pages;
      if (tag === 0) {
        pages = new Uint32Array(readVarint(bytes, cursor));
        let page = 0;
        for (let i = 0; i < pages.length; i++) {
          page += readVarint(bytes, cursor);
          pages[i] = page;
        }
      } else {
        const list = [];
        for (let page = 0; page < pageCount; page++) {
          if (bytes[cursor.pos + (page >> 3)] & (1 << (page & 7))) {
            list.push(page);
          }
        }
        pages = Uint32Array.from(list);
        cursor.pos += Math.ceil(pageCount / 8);
      }
      postings[dimension].set(value, pages);
    });
  });
  return { pageCount, ids, postings };
}

/**
 * Decodes a scolta-views-sorts file (version 1), already gunzipped.
 *
 * @param {Uint8Array} bytes
 *   The file contents.
 *
 * @return {Object<string, Uint32Array>}
 *   Per sort field, the pages that have a value, in ascending order of it.
 */
export function decodeSorts(bytes) {
  const cursor = { pos: 0 };
  const header = readHeader(bytes, cursor);
  if (header.format !== 'scolta-views-sorts' || header.version !== 1) {
    throw new Error(`Unsupported sorts file ${header.format} ${header.version}`);
  }
  const sorts = {};
  header.fields.forEach(([field, count]) => {
    sorts[field] = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      sorts[field][i] = readVarint(bytes, cursor);
    }
  });
  return sorts;
}

/**
 * Marks the pages that pass every filter.
 *
 * Within a filter the values combine with "or" (any of) or "and" (all of);
 * filters combine with "and". Only pages in the language dimension are live:
 * a page Scolta deleted keeps its slot but carries no filter value.
 *
 * @return {Uint8Array}
 *   1 for each page that matches.
 */
export function match(facets, filters) {
  const matched = new Uint8Array(facets.pageCount);
  facets.postings.language.forEach((pages) => {
    pages.forEach((page) => {
      matched[page] = 1;
    });
  });
  filters
    .filter((filter) => filter.values.length)
    .forEach(({ dimension, operator, values }) => {
      const sets = values.map(
        (value) => facets.postings[dimension]?.get(value) ?? new Uint32Array(),
      );
      const hits = new Uint16Array(facets.pageCount);
      sets.forEach((pages) => {
        pages.forEach((page) => {
          hits[page] += 1;
        });
      });
      const needed = operator === 'and' ? sets.length : 1;
      for (let page = 0; page < matched.length; page++) {
        if (hits[page] < needed) {
          matched[page] = 0;
        }
      }
    });
  return matched;
}

/**
 * Yields every page in listing order.
 *
 * Pages without a value for the sort field come last in both directions.
 * Ties keep page order, reversed when descending, as pf_meta orders them.
 */
export function* order(pageCount, sorts, sort) {
  if (!sort) {
    for (let page = 0; page < pageCount; page++) {
      yield page;
    }
    return;
  }
  const sorted = sorts[sort.field] ?? new Uint32Array();
  const valued = new Uint8Array(pageCount);
  sorted.forEach((page) => {
    valued[page] = 1;
  });
  const descending = sort.order === 'desc';
  for (let i = 0; i < sorted.length; i++) {
    yield sorted[descending ? sorted.length - 1 - i : i];
  }
  for (let i = 0; i < pageCount; i++) {
    const page = descending ? pageCount - 1 - i : i;
    if (!valued[page]) {
      yield page;
    }
  }
}

/**
 * Every page that passes the filters, in listing order.
 *
 * @return {Uint32Array}
 *   The matching pages.
 */
export function ordered(facets, sorts, { filters, sort }) {
  const matched = match(facets, filters);
  const pages = new Uint32Array(matched.reduce((sum, hit) => sum + hit, 0));
  let i = 0;
  for (const page of order(facets.pageCount, sorts, sort)) {
    if (matched[page]) {
      pages[i] = page;
      i += 1;
    }
  }
  return pages;
}

/**
 * The number of pager pages, as Views counts them.
 *
 * @param {number} total
 *   The number of matching rows.
 * @param {{itemsPerPage: number, offset: number, totalPages: number}} pager
 *   The pager spec; totalPages 0 means no limit.
 */
export function pageCount(total, { itemsPerPage, offset, totalPages }) {
  const pages = Math.ceil(Math.max(total - offset, 0) / itemsPerPage);
  return totalPages ? Math.min(pages, totalPages) : pages;
}

/**
 * Formats a date value for the visitor's locale.
 *
 * A Unix timestamp is an instant, shown in the visitor's time zone. A
 * Y-m-d date is a calendar day, which JavaScript parses as UTC midnight, so
 * it is shown in UTC to keep the day.
 */
export function formatDate(value) {
  if (/^\d+$/.test(value)) {
    return new Date(value * 1000).toLocaleDateString();
  }
  return new Date(value).toLocaleDateString(undefined, /^\d{4}-\d\d-\d\d$/.test(value) ? { timeZone: 'UTC' } : {});
}

async function gunzip(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`);
  }
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// The index files are decoded once per document. Each name carries a content
// hash, so a decoded file never goes stale; a failed fetch is forgotten, so
// the next run tries again.
const files = new Map();

function load(url, decode) {
  if (!files.has(url)) {
    files.set(
      url,
      gunzip(url)
        .then(decode)
        .catch((error) => {
          files.delete(url);
          throw error;
        }),
    );
  }
  return files.get(url);
}

function decodeFragment(bytes) {
  return JSON.parse(text.decode(bytes).slice('pagefind_dcd'.length));
}

// The decoded fragments of the last rows shown, oldest first, so a row
// shown again costs neither a request nor a decode. Ten pages of rows at
// most, so memory does not grow with every row a visitor pages past.
const fragments = new Map();
const keep = 200;

async function fragment(url, signal) {
  if (fragments.has(url)) {
    const row = fragments.get(url);
    fragments.delete(url);
    fragments.set(url, row);
    return row;
  }
  const row = decodeFragment(await gunzip(url, signal));
  fragments.set(url, row);
  if (fragments.size > keep) {
    fragments.delete(fragments.keys().next().value);
  }
  return row;
}

// The last listing's matching pages, so paging through it does not filter
// and sort the whole index again.
let last = { key: null, pages: null };

/**
 * Runs a listing against the published index and loads the rows' fragments.
 *
 * The facet file always loads; the sorts file only when a sort applies.
 *
 * @param {AbortSignal} [signal]
 *   Cancels the fragment requests, for a listing a newer one replaced. The
 *   index files are shared by every listing and load regardless.
 *
 * @return {Promise<{total: number, rows: Object[]}>}
 *   The number of matching pages and the fragments of the requested rows.
 */
export async function run(index, query, offset, limit, signal) {
  const [facets, sorts] = await Promise.all([
    load(`${index.url}scolta.${index.hash}.facets`, decodeFacets),
    query.sort
      ? load(`${index.url}scolta-views.${index.hash}.sorts`, decodeSorts)
      : {},
  ]);
  const key = JSON.stringify([index.hash, query.filters, query.sort]);
  if (last.key !== key) {
    last = { key, pages: ordered(facets, sorts, query) };
  }
  performance.mark('scolta-views:computed');
  const rows = await Promise.all(
    [...last.pages.subarray(offset, offset + limit)].map((page) =>
      fragment(`${index.url}fragment/${facets.ids[page]}.pf_fragment`, signal),
    ),
  );
  return { total: last.pages.length, rows };
}
