import { gzipSync } from 'node:zlib';
import { jest } from '@jest/globals';
import { decodeFacets, decodeSorts, formatDate, ordered, pageCount, run } from '../../js/listing.js';
import { facetFile, facets as facetBytes, sorts as sortsBytes, sortsFile } from './fixtures.js';

const facets = decodeFacets(facetBytes);
const sorts = decodeSorts(sortsBytes);
const pages = (filters, sort = null) => [...ordered(facets, sorts, { filters, sort })];

describe('decoding', () => {
  test('delta varint and bitmap postings decode to the same page lists', () => {
    expect(facets.ids[6]).toBe('en_page6');
    expect([...facets.postings.tags.get('blue')]).toEqual([1, 3, 6]);
    expect([...facets.postings.tags.get('green')]).toEqual([0, 2, 4, 6, 7]);
  });

  test('page ordinals above 127 survive multi-byte varints', () => {
    const big = decodeFacets(facetFile(400, { language: { en: [3, 200, 399] } }));
    expect([...big.postings.language.get('en')]).toEqual([3, 200, 399]);
    expect([...decodeSorts(sortsFile({ created: [399, 128, 0] })).created]).toEqual([399, 128, 0]);
  });

  test('a file of another format is refused', () => {
    const wrong = new TextEncoder().encode('{"format":"scolta-facets","version":2}\n');
    expect(() => decodeFacets(wrong)).toThrow('Unsupported facet file');
  });
});

describe('filters', () => {
  test.each([
    ['no filters lists every live page', [], [0, 1, 2, 3, 4, 6, 7]],
    ['red or blue returns pages with either', [{ dimension: 'tags', operator: 'or', values: ['red', 'blue'] }], [0, 1, 2, 3, 6]],
    ['red and blue returns only pages with both', [{ dimension: 'tags', operator: 'and', values: ['red', 'blue'] }], [1, 3]],
    ['all of across dimensions', [
      { dimension: 'tags', operator: 'or', values: ['green'] },
      { dimension: 'category', operator: 'or', values: ['b'] },
    ], [2, 6, 7]],
    ['an unknown value matches nothing', [{ dimension: 'tags', operator: 'or', values: ['purple'] }], []],
    ['a filter with no values is ignored', [{ dimension: 'tags', operator: 'and', values: [] }], [0, 1, 2, 3, 4, 6, 7]],
  ])('%s', (_, filters, expected) => {
    expect(pages(filters)).toEqual(expected);
  });
});

describe('order', () => {
  test.each([
    ['ascending keeps tied pages in page order', 'asc', [3, 0, 1, 6, 2, 4, 7]],
    ['descending reverses them, pages without a value still last', 'desc', [4, 2, 6, 1, 0, 3, 7]],
  ])('%s', (_, order, expected) => {
    expect(pages([], { field: 'created', order })).toEqual(expected);
  });

  test('pages without a value follow the others in the sort direction', () => {
    const noTitle = decodeSorts(sortsFile({ title: [4, 2] }));
    const sorted = (order) => [...ordered(facets, noTitle, { filters: [], sort: { field: 'title', order } })];
    expect(sorted('asc')).toEqual([4, 2, 0, 1, 3, 6, 7]);
    expect(sorted('desc')).toEqual([2, 4, 7, 6, 3, 1, 0]);
  });
});

test.each([
  ['a partial last page counts as a page', 21, { itemsPerPage: 10, offset: 0, totalPages: 0 }, 3],
  ['the offset rows are not paged', 21, { itemsPerPage: 10, offset: 1, totalPages: 0 }, 2],
  ['the pager\'s page limit caps the count', 30, { itemsPerPage: 10, offset: 0, totalPages: 2 }, 2],
  ['a limit above the count changes nothing', 5, { itemsPerPage: 10, offset: 0, totalPages: 2 }, 1],
  ['an offset past every row leaves no pages', 3, { itemsPerPage: 10, offset: 5, totalPages: 0 }, 0],
])('page count: %s', (_, total, pager, expected) => {
  expect(pageCount(total, pager)).toBe(expected);
});

// The test script runs in America/Los_Angeles, west of UTC.
describe('dates', () => {
  test.each([
    ['a Y-m-d date keeps its calendar day west of UTC', '2024-03-01', new Date(2024, 2, 1)],
    ['a timestamp is shown in the visitor\'s zone', String(Date.UTC(2024, 2, 1, 3) / 1000), new Date(2024, 1, 29)],
  ])('%s', (_, value, day) => {
    expect(formatDate(value)).toBe(day.toLocaleDateString());
  });
});

test('a failed fetch is retried by the next run', async () => {
  const index = { url: '/files/', hash: 'en_test' };
  global.fetch = jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(gzipSync(facetBytes)));
  const query = { filters: [{ dimension: 'tags', operator: 'or', values: ['red'] }], sort: null };
  await expect(run(index, query, 0, 0)).rejects.toThrow('503');
  await expect(run(index, query, 0, 0)).resolves.toEqual({ total: 4, rows: [] });
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

describe('fragments', () => {
  const query = { filters: [{ dimension: 'tags', operator: 'and', values: ['red', 'blue'] }], sort: null };
  const respond = (url) => {
    const body = url.endsWith('.facets')
      ? facetBytes
      : new TextEncoder().encode(`pagefind_dcd${JSON.stringify({ url: url.split('/').pop() })}`);
    return Promise.resolve(new Response(gzipSync(body)));
  };

  test('a row shown again is neither fetched nor decoded again', async () => {
    const index = { url: '/again/', hash: 'en_test' };
    global.fetch = jest.fn(respond);
    const first = await run(index, query, 0, 2);
    const again = await run(index, query, 0, 2);
    expect(again).toEqual(first);
    expect(first.rows.map((row) => row.url)).toEqual(['en_page1.pf_fragment', 'en_page3.pf_fragment']);
    // The facet file and the two fragments, once each.
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test('aborting a listing cancels its fragment requests', async () => {
    const index = { url: '/aborted/', hash: 'en_test' };
    const controller = new AbortController();
    global.fetch = jest.fn((url, options) => {
      if (url.endsWith('.facets')) {
        return respond(url);
      }
      controller.abort();
      return Promise.reject(options?.signal?.reason ?? new Error('not cancelled'));
    });
    await expect(run(index, query, 0, 2, controller.signal)).rejects.toThrow('aborted');
    const fragmentCalls = global.fetch.mock.calls.filter(([url]) => url.endsWith('.pf_fragment'));
    expect(fragmentCalls.every(([, options]) => options.signal === controller.signal)).toBe(true);
  });
});
