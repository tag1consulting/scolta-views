/**
 * @file
 * Times a new article's way into each view: node demo/measure/freshness.js MODE.
 *
 * MODE "queue" leaves the update to Scolta's rebuild queue, which the cron
 * container runs every minute; MODE "build" starts drush scolta:build as
 * soon as the save returns. Prints seconds from the save returning to the
 * article being the first row of each view, newest first; both views are
 * polled at the same time, every half second.
 */

import { chromium } from '@playwright/test';
import { drush, drushAsync } from './drush.js';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const mode = process.argv[2];

const browser = await chromium.launch();
const title = `Freshness probe ${Date.now()}`;
drush('php:eval', `\\Drupal\\node\\Entity\\Node::create(['type' => 'article', 'title' => '${title}', 'body' => 'Freshness probe body text for the index.', 'created' => time() + 86400])->save();`);
const saved = Date.now();
const build = mode === 'build' ? drushAsync('scolta:build') : null;

async function waitFor(view) {
  const page = await browser.newPage();
  for (;;) {
    await page.goto(`${base}/articles-${view}?probe=${Date.now()}`);
    const first = page.locator('.views-field-title a').first();
    await first.waitFor();
    if ((await first.innerText()) === title) {
      return (Date.now() - saved) / 1000;
    }
    await page.waitForTimeout(500);
  }
}
const [sql, scolta] = await Promise.all([waitFor('sql'), waitFor('scolta')]);
await build;
await browser.close();
console.log(JSON.stringify({ mode, sql, scolta }));
