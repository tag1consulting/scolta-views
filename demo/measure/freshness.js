/**
 * @file
 * Times a new article's way into each view: node demo/measure/freshness.js MODE.
 *
 * MODE "queue" leaves the update to Scolta's rebuild queue, which the cron
 * container runs every minute; MODE "build" runs drush scolta:build right
 * after the save. Prints seconds from the save to the article being the
 * first row of each view, newest first.
 */

import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const mode = process.argv[2];
const drush = (...args) => execFileSync('docker', ['compose', '-f', 'demo/docker-compose.yml', 'exec', '-T', 'php', 'drush', ...args]).toString().trim();

const title = `Freshness probe ${Date.now()}`;
const saved = Date.now();
drush('php:eval', `\\Drupal\\node\\Entity\\Node::create(['type' => 'article', 'title' => '${title}', 'body' => 'Freshness probe body text for the index.', 'created' => time() + 86400])->save();`);

const browser = await chromium.launch();
const page = await browser.newPage();
async function waitFor(view) {
  for (;;) {
    await page.goto(`${base}/articles-${view}?probe=${Date.now()}`);
    const first = page.locator('.views-field-title a').first();
    await first.waitFor();
    if ((await first.innerText()) === title) {
      return (Date.now() - saved) / 1000;
    }
    await page.waitForTimeout(2000);
  }
}
const sql = await waitFor('sql');
if (mode === 'build') {
  drush('scolta:build');
}
const scolta = await waitFor('scolta');
await browser.close();
console.log(JSON.stringify({ mode, sql, scolta }));
