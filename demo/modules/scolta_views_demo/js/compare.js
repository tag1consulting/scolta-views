/**
 * @file
 * Runs each listing's Scolta spec and compares the rows with the SQL view's.
 */

const settings = window.drupalSettings.scoltaViewsCompare;
const { run } = await import(settings.listing);
const table = document.querySelector('[data-compare]');
const summary = document.querySelector('[data-compare-summary]');

let passed = 0;
for (const [i, { spec, sql, sqlAjax }] of settings.listings.entries()) {
  const { itemsPerPage, offset, page } = spec.pager;
  // eslint-disable-next-line no-await-in-loop
  const { total, rows } = await run(settings.index, spec, offset + page * itemsPerPage, itemsPerPage);
  const ids = rows.map((row) => Number(row.meta.entity_id));
  const pass = [sql, sqlAjax].every((other) => total === other.total && ids.join() === other.ids.join());
  const cells = table.tBodies[0].rows[i].cells;
  cells[3].textContent = total;
  cells[6].textContent = ids.join(' ');
  cells[7].textContent = pass ? 'pass' : 'FAIL';
  passed += pass;
}
summary.textContent = `${passed} of ${settings.listings.length} listings match row for row.`;
summary.dataset.compareSummary = passed === settings.listings.length ? 'pass' : 'fail';
