/**
 * @file
 * Prints interact.js results as tables: node demo/measure/interact-table.js FILE MODE RUN.
 *
 * MODE is "session" or "alone", RUN 1 or 2. Each cell is the median and,
 * after a slash, the worst of the repetitions, in milliseconds. A burst of
 * changes is timed from its last change, since the user's own clicking
 * takes the rest.
 */

import { readFileSync } from 'node:fs';

const [file, mode = 'session', run = '1'] = process.argv.slice(2);
const results = JSON.parse(readFileSync(file)).filter((entry) => entry.mode === mode && entry.run === Number(run));
const errors = results.filter((entry) => entry.error);
const conditions = [...new Set(results.map((entry) => entry.condition))];
const steps = [...new Set(results.map((entry) => entry.step))];
const views = { scolta: 'Scolta', 'sql-ajax': 'SQL AJAX', sql: 'SQL page' };

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};
const pick = (condition, view, step) => results.filter((entry) =>
  !entry.error && entry.condition === condition && entry.view === view && entry.step === step);
const cell = (list, key = 'ms') => (list.length
  ? `${median(list.map((entry) => entry[key])).toLocaleString('en')} / ${Math.max(...list.map((entry) => entry[key])).toLocaleString('en')}`
  : '');
const row = (cells) => console.log(`| ${cells.join(' | ')} |`);

for (const condition of conditions) {
  console.log(`\n${condition}, ${mode}, run ${run}: median / worst, ms\n`);
  const present = Object.keys(views).filter((view) => results.some((entry) => entry.view === view));
  row(['', ...present.map((view) => views[view]), 'Scolta compute', 'Scolta fetch', 'Scolta build']);
  row(Array(present.length + 4).fill('---'));
  for (const step of steps) {
    const scolta = pick(condition, 'scolta', step);
    const key = scolta.some((entry) => 'afterLast' in entry) ? 'afterLast' : 'ms';
    row([key === 'ms' ? step : `${step}, after the last`, ...present.map((view) => cell(pick(condition, view, step), key)),
      ...['compute', 'fetch', 'build'].map((key) => cell(scolta, key))]);
  }
}

console.log(`\nRequests and bytes per step, median over conditions and repetitions: wire / cache\n`);
row(['', ...Object.values(views)]);
row(Array(4).fill('---'));
for (const step of steps) {
  row([step, ...Object.keys(views).map((view) => {
    const list = results.filter((entry) => !entry.error && entry.view === view && entry.step === step);
    if (!list.length) {
      return '';
    }
    const kb = (values) => `${Math.round(median(values) / 1024)} KB`;
    return `${median(list.map((entry) => entry.wire.requests))}, ${kb(list.map((entry) => entry.wire.bytes))} / `
      + `${median(list.map((entry) => entry.cache.requests))}, ${kb(list.map((entry) => entry.cache.bytes))}`;
  })]);
}
if (errors.length) {
  console.log(`\n${errors.length} steps failed:`);
  errors.forEach((entry) => console.log(`${entry.condition} ${entry.view} ${entry.step}: ${entry.error.split('\n')[0]}`));
}
