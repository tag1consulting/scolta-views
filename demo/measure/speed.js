/**
 * @file
 * Times the same listings through both views: node demo/measure/speed.js.
 *
 * For the Scolta view: time to the end of the first render, and the bytes
 * transferred and the requests (HTTP cache hits included) before it. For the
 * SQL view: time to first byte, which unthrottled against the local demo is
 * close to the server's time and on 4G includes the emulated latency, and
 * the time to the load event. Each cold (empty HTTP cache) and warm
 * (same URL again), unthrottled and on 4G (9 Mbps down, 170 ms latency).
 * Each request carries a unique query string, which Drupal's page caches key
 * on, and the Views caches are off while this runs, so every SQL view request
 * runs its query. With --cpu, also main thread time and JS heap at a
 * 4x CPU slowdown.
 */

import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { drush } from './drush.js';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const cpu = process.argv.includes('--cpu');
const rows = (sql) => drush('sql:query', sql).split('\n').map((line) => line.split('\t'));

const [[popular, popularTid], [second, secondTid]] = rows("SELECT d.name, d.tid FROM taxonomy_term_field_data d JOIN node__field_tags t ON t.field_tags_target_id = d.tid GROUP BY d.tid, d.name ORDER BY COUNT(*) DESC, d.tid LIMIT 2");
const [[rare, rareTid]] = rows("SELECT d.name, d.tid FROM taxonomy_term_field_data d JOIN node__field_tags t ON t.field_tags_target_id = d.tid GROUP BY d.tid, d.name ORDER BY COUNT(*), d.tid LIMIT 1");

const filters = {
  'two tags together': [[popular, popularTid], [second, secondTid]],
  'popular tag': [[popular, popularTid]],
  'rare tag': [[rare, rareTid]],
  'page 200': [],
  'no filters': [],
};
const sorts = { 'newest first': ['created', 'DESC'], 'title A to Z': ['title', 'ASC'] };
const listings = Object.entries(filters).flatMap(([name, tags]) =>
  Object.entries(sorts).map(([sortName, [sortBy, order]]) => {
    const url = (view, index) => {
      const query = new URLSearchParams(tags.map((tag) => ['tags[]', tag[index]]));
      query.set('sort_by', sortBy);
      query.set('sort_order', order);
      if (name === 'page 200') {
        query.set('page', '199');
      }
      return `${base}/articles-${view}?${query}`;
    };
    return { name: `${name}, ${sortName}`, scolta: url('scolta', 0), sql: url('sql', 1) };
  }));

const networks = {
  unthrottled: null,
  '4G': { offline: false, latency: 170, downloadThroughput: 9e6 / 8, uploadThroughput: 9e6 / 8 },
};

let request = 0;

async function measure(context, url, network, scolta) {
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  if (network) {
    await session.send('Network.emulateNetworkConditions', network);
  }
  if (cpu) {
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await session.send('Performance.enable');
  }
  const pfIndex = [];
  page.on('request', (request) => request.url().includes('.pf_index') && pfIndex.push(request.url()));
  request += 1;
  await page.goto(`${url}&request=${request}`, { waitUntil: scolta ? 'commit' : 'load' });
  let result;
  if (scolta) {
    // The listing marks the end of each render; the mark, not the moment
    // Playwright notices the rows, is the cutoff.
    await page.waitForFunction(() => performance.getEntriesByName('scolta-views:rendered').length, null, { timeout: 600000 });
    result = await page.evaluate(() => {
      const firstRow = performance.getEntriesByName('scolta-views:rendered')[0].startTime;
      const entries = [performance.getEntriesByType('navigation')[0], ...performance.getEntriesByType('resource')]
        .filter((entry) => entry.responseEnd <= firstRow);
      const index = entries.filter((entry) => entry.name.includes('/scolta-pagefind/'));
      const bytes = (list) => list.reduce((sum, entry) => sum + entry.transferSize, 0);
      return {
        firstRow: Math.round(firstRow),
        bytes: bytes(entries),
        requests: entries.length,
        indexBytes: bytes(index),
        indexRequests: index.length,
      };
    });
  } else {
    result = await page.evaluate(() => {
      const [navigation] = performance.getEntriesByType('navigation');
      return {
        server: Math.round(navigation.responseStart - navigation.requestStart),
        load: Math.round(navigation.loadEventEnd),
        bytes: [navigation, ...performance.getEntriesByType('resource')].reduce((sum, entry) => sum + entry.transferSize, 0),
      };
    });
  }
  if (cpu) {
    const metrics = Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    result.mainThread = Math.round(metrics.TaskDuration * 1000);
    result.heap = Math.round(metrics.JSHeapUsedSize / 1024 / 1024 * 10) / 10;
  }
  result.pfIndex = pfIndex.length;
  await page.close();
  return result;
}

drush('config:set', 'views.view.articles_sql', 'display.default.display_options.cache.type', 'none', '-y');
drush('config:set', 'views.view.articles_scolta', 'display.default.display_options.cache.type', 'none', '-y');
drush('cache:rebuild');

const browser = await chromium.launch();
const results = [];
try {
  for (const listing of listings) {
    for (const [networkName, network] of Object.entries(networks)) {
      if (cpu && network) {
        continue;
      }
      for (const view of ['scolta', 'sql']) {
        const context = await browser.newContext();
        const cold = await measure(context, listing[view], network, view === 'scolta');
        const warm = await measure(context, listing[view], network, view === 'scolta');
        await context.close();
        results.push({ listing: listing.name, network: networkName, view, cold, warm });
        console.log(JSON.stringify(results.at(-1)));
      }
    }
  }
} finally {
  await browser.close();
  drush('config:set', 'views.view.articles_sql', 'display.default.display_options.cache.type', 'tag', '-y');
  drush('config:set', 'views.view.articles_scolta', 'display.default.display_options.cache.type', 'tag', '-y');
}
writeFileSync(process.argv.at(-1).endsWith('.json') ? process.argv.at(-1) : '/dev/stdout', JSON.stringify(results, null, 1));
