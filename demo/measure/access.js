/**
 * @file
 * Shows what the index holds for content anonymous visitors may not see.
 *
 * Node access modules filter SQL queries; the index is built without them
 * and served as public files. node demo/measure/access.js
 */

import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const drush = (...args) => execFileSync('docker', ['compose', '-f', 'demo/docker-compose.yml', 'exec', '-T', 'php', 'drush', ...args]).toString().trim();

const nids = JSON.parse(drush('php:script', 'measure/access.php').split('\n').at(-1));
drush('scolta:build');

const browser = await chromium.launch();
const page = await browser.newPage();
const firstRows = {};
for (const view of ['sql', 'scolta']) {
  await page.goto(`${base}/articles-${view}`);
  firstRows[view] = await page.locator('.views-field-title a').first().innerText();
}
const node = {};
for (const [name, nid] of Object.entries(nids)) {
  node[name] = (await page.request.get(`${base}/node/${nid}`)).status();
}
// The browser listing module, run directly: it is what any visitor can do.
const leaked = await page.evaluate(async () => {
  const settings = Object.values(window.drupalSettings.scoltaViews)[0];
  const { run } = await import('/modules/contrib/scolta_views/js/listing.js');
  const { rows } = await run(settings.index, { filters: [], sort: { field: 'created', order: 'desc' } }, 0, 3);
  return rows.map((row) => ({ url: row.url, title: row.meta.title, words: row.word_count }));
});
await browser.close();
drush('php:script', 'measure/access.php', 'cleanup');
drush('scolta:build');
console.log(JSON.stringify({ nids, anonymousNodePage: node, firstRowForAnonymous: firstRows, newestThreeInIndex: leaked }, null, 1));
