/**
 * @file
 * Encodes facet and sorts files the way scolta-php and ScoltaIndex write them.
 */

const encoder = new TextEncoder();

export function varint(value) {
  const bytes = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return bytes;
}

/**
 * @param {number} pageCount
 *   Pages in the index.
 * @param {Object<string, Object<string, number[]>>} dimensions
 *   Dimension => value => pages.
 * @param {string[]} bitmaps
 *   "dimension:value" pairs to encode as a bitmap instead of varints.
 */
export function facetFile(pageCount, dimensions, bitmaps = []) {
  const header = {
    format: 'scolta-facets',
    version: 1,
    indexHash: 'en_test',
    pageCount,
    dimensions: Object.keys(dimensions),
    values: Object.fromEntries(
      Object.entries(dimensions).map(([dimension, values]) => [
        dimension,
        Object.entries(values).map(([value, pages]) => [value, pages.length]),
      ]),
    ),
  };
  const ids = Array.from({ length: pageCount }, (_, page) => `en_page${page}\n`).join('');
  const bodies = [];
  Object.entries(dimensions).forEach(([dimension, values]) => {
    Object.entries(values).forEach(([value, pages]) => {
      if (bitmaps.includes(`${dimension}:${value}`)) {
        const bitmap = new Array(Math.ceil(pageCount / 8)).fill(0);
        pages.forEach((page) => {
          bitmap[page >> 3] |= 1 << (page & 7);
        });
        bodies.push(1, ...bitmap);
      } else {
        bodies.push(0, ...varint(pages.length));
        pages.forEach((page, i) => bodies.push(...varint(page - (pages[i - 1] ?? 0))));
      }
    });
  });
  return Uint8Array.from([
    ...encoder.encode(`${JSON.stringify(header)}\n${ids}`),
    ...bodies,
  ]);
}

/**
 * @param {Object<string, number[]>} fields
 *   Field => pages in ascending order of value.
 */
export function sortsFile(fields) {
  const header = {
    format: 'scolta-views-sorts',
    version: 1,
    indexHash: 'en_test',
    pageCount: 0,
    fields: Object.entries(fields).map(([field, pages]) => [field, pages.length]),
  };
  return Uint8Array.from([
    ...encoder.encode(`${JSON.stringify(header)}\n`),
    ...Object.values(fields).flatMap((pages) => pages.flatMap(varint)),
  ]);
}

// Eight pages. Page 5 was deleted: Scolta keeps its slot but no filter value.
// Page 7 has no created value.
export const facets = facetFile(
  8,
  {
    language: { en: [0, 1, 2, 3, 4, 6, 7] },
    tags: { red: [0, 1, 2, 3], blue: [1, 3, 6], green: [0, 2, 4, 6, 7] },
    category: { a: [0, 1, 4], b: [2, 3, 6, 7] },
  },
  ['tags:green'],
);

// Pages 0, 1 and 6 share a created value; pf_meta keeps them in page order.
export const sorts = sortsFile({
  created: [3, 0, 1, 6, 2, 4],
  title: [7, 6, 4, 3, 2, 1, 0],
});
