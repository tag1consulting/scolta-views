import { decodeFacets, decodeSorts, list } from '../../js/listing.js';
import { facetFile, facets as facetBytes, sorts as sortsBytes, sortsFile } from './fixtures.js';

const facets = decodeFacets(facetBytes);
const sorts = decodeSorts(sortsBytes);
const pages = (filters, sort = null, offset = 0, limit = 100) =>
  list(facets, sorts, { filters, sort }, offset, limit).pages;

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
    const sorted = (order) => list(facets, noTitle, { filters: [], sort: { field: 'title', order } }, 0, 10).pages;
    expect(sorted('asc')).toEqual([4, 2, 0, 1, 3, 6, 7]);
    expect(sorted('desc')).toEqual([2, 4, 7, 6, 3, 1, 0]);
  });
});

test('a page of results carries the exact total', () => {
  const sort = { field: 'title', order: 'asc' };
  const filters = [{ dimension: 'tags', operator: 'or', values: ['green'] }];
  expect(list(facets, sorts, { filters, sort }, 1, 2)).toEqual({ total: 5, pages: [6, 4] });
  expect(list(facets, sorts, { filters, sort }, 4, 2)).toEqual({ total: 5, pages: [0] });
});
