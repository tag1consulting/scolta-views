import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

// The two most used tags and a category they share, in the seeded content.
const TAGS = ['rare pillar', 'small avenue'];
const CATEGORY = 'Architecture';

const shot = (page, name, options = {}) =>
  page.screenshot({ path: `docs/screenshots/${name}.png`, ...options });

const listing = (page) => page.locator('[data-scolta-views]');

async function filter(page, path) {
  await page.goto(path);
  const form = page.locator('.views-exposed-form');
  await form.getByLabel('Tags', { exact: true }).selectOption(TAGS.map((label) => ({ label })));
  await form.getByLabel('Category').selectOption({ label: CATEGORY });
  await form.getByLabel('Sort by').selectOption({ label: 'Created' });
  await form.getByLabel('Order').selectOption({ label: 'Desc' });
  await form.getByRole('button', { name: 'Apply' }).click();
}

async function logIn(page) {
  await page.goto('/user/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL(/\/user\/1/);
}

test('the Scolta view lists the same rows as both SQL views', async ({ page }) => {
  await filter(page, '/articles-sql');
  await page.waitForURL(/tags/);
  const sql = await page.locator('.views-field-title a').allInnerTexts();
  expect(sql.length).toBeGreaterThan(0);
  await shot(page, 'articles-sql-filtered');

  // The AJAX display replaces the view in place; the URL is not changed.
  await filter(page, '/articles-sql-ajax');
  await expect(page.locator('.views-field-title a')).toHaveText(sql);
  await shot(page, 'articles-sql-ajax-filtered');

  await filter(page, '/articles-scolta');
  await page.waitForURL(/tags/);
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  expect(await page.locator('.views-field-title a').allInnerTexts()).toEqual(sql);
  await shot(page, 'articles-scolta-filtered');
});

test('the front page block matches its SQL twin and loads more in place', async ({ page }) => {
  await page.goto('/');
  const titles = (block) => page.locator(`#block-olivero-latest-promoted-${block} .views-field-title a`);
  await expect(titles('scolta')).toHaveCount(5);
  expect(await titles('scolta').allInnerTexts()).toEqual(await titles('sql').allInnerTexts());
  await shot(page, 'front-page', { fullPage: true });
  // A double click must not append the next page twice.
  await page.locator('#block-olivero-latest-promoted-scolta').getByRole('button', { name: 'Load more' }).dblclick();
  await expect(listing(page).first()).toHaveAttribute('aria-busy', 'false');
  const loaded = await titles('scolta').allInnerTexts();
  expect(loaded).toHaveLength(10);
  expect(new Set(loaded).size).toBe(10);
  await expect(page).toHaveURL(/\/$/);
});

test('a numbered page link keeps every chosen tag, so the URL reproduces it', async ({ page, context }) => {
  await page.goto('/articles-scolta');
  const form = page.locator('.views-exposed-form');
  await form.getByLabel('Tags', { exact: true }).selectOption(TAGS.map((label) => ({ label })));
  await form.getByRole('button', { name: 'Apply' }).click();
  await page.locator('.pager').getByText('Next ›').click();
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  const rows = await page.locator('.views-field-title a').allInnerTexts();
  expect(new URL(page.url()).searchParams.getAll('tags[]')).toHaveLength(2);

  const shared = await context.newPage();
  await shared.goto(page.url());
  await expect(listing(shared)).toHaveAttribute('aria-busy', 'false');
  expect(await shared.locator('.views-field-title a').allInnerTexts()).toEqual(rows);
});

test('a cold listing never requests the word index', async ({ page }) => {
  const wordIndex = [];
  page.on('request', (request) => request.url().includes('.pf_index') && wordIndex.push(request.url()));
  const requests = [];
  page.on('requestfinished', async (request) => {
    const sizes = await request.sizes();
    requests.push([request.url().replace(/^https?:\/\/[^/]+/, ''), sizes.responseBodySize]);
  });
  await page.goto('/articles-scolta');
  await expect(listing(page).locator('.views-row')).toHaveCount(20);
  await shot(page, 'articles-scolta-full', { fullPage: true });
  await page.locator('.pager').getByText('Last »').click();
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  await filter(page, '/articles-scolta');
  await page.waitForURL(/tags/);
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');

  expect(wordIndex).toEqual([]);

  const rows = requests
    .map(([url, bytes]) => `<tr><td>${url}</td><td>${bytes}</td></tr>`)
    .join('');
  await page.setContent(`<style>body{font:13px monospace}td{padding:1px 12px}</style>
    <h3>Requests: cold load of /articles-scolta, last page, then a filtered listing</h3>
    <table><tr><th>URL</th><th>Bytes</th></tr>${rows}</table>`);
  await shot(page, 'request-log', { fullPage: true });
});

test('a filter change in a loaded listing fetches and builds only its new rows', async ({ page }) => {
  const before = [];
  page.on('request', (request) => before.push(request.url()));
  await page.goto('/articles-scolta');
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => {
    window.shownBefore = [...document.querySelectorAll('[data-scolta-views] .views-row')];
  });
  page.removeAllListeners('request');
  const pending = [];
  page.on('requestfinished', (request) => pending.push(request.sizes()
    .then((sizes) => [request.url(), sizes.responseBodySize])));

  // Not promoted keeps most of the rows on screen.
  await page.locator('.views-exposed-form').getByLabel('Promoted').selectOption('0');
  await page.locator('.views-exposed-form').getByRole('button', { name: 'Apply' }).click();
  await page.waitForURL(/promoted=0/);
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  const requests = await Promise.all(pending);
  const { kept, added } = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-scolta-views] .views-row')];
    return {
      kept: rows.filter((row) => window.shownBefore.includes(row)).length,
      added: rows.filter((row) => !window.shownBefore.includes(row)).length,
    };
  });

  // No page, no facet or sorts file again, no fragment fetched before: one
  // fragment per new row, and the rows that stayed are the same elements.
  expect(kept).toBeGreaterThan(0);
  expect(requests.map(([url]) => url).every((url) => url.endsWith('.pf_fragment') && !before.includes(url))).toBe(true);
  expect(requests).toHaveLength(added);

  const rows = requests
    .map(([url, bytes]) => `<tr><td>${url.replace(/^https?:\/\/[^/]+/, '')}</td><td>${bytes}</td></tr>`)
    .join('');
  await page.setContent(`<style>body{font:13px monospace}td{padding:1px 12px}</style>
    <h3>Requests of one in-page filter change on /articles-scolta, promoted: No</h3>
    <p>${kept} rows stayed on screen and were neither fetched nor built again; ${added} are new.</p>
    <table><tr><th>URL</th><th>Bytes</th></tr>${rows}</table>`);
  await shot(page, 'request-log-in-page', { fullPage: true });
});

test('a change made before the last one\'s rows arrive cancels their requests', async ({ page }) => {
  await page.goto('/articles-scolta');
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  let hold = true;
  await page.route('**/*.pf_fragment', async (route) => {
    if (hold) {
      await new Promise((resolve) => { setTimeout(resolve, 3000); });
    }
    await route.continue().catch(() => {});
  });
  const cancelled = [];
  page.on('requestfailed', (request) => cancelled.push(request.failure()?.errorText));
  const form = page.locator('.views-exposed-form');
  await form.getByLabel('Tags', { exact: true }).selectOption({ label: TAGS[0] });
  await form.getByRole('button', { name: 'Apply' }).click();
  hold = false;
  await form.getByLabel('Category').selectOption({ label: CATEGORY });
  await form.getByRole('button', { name: 'Apply' }).click();
  await expect(listing(page)).toHaveAttribute('aria-busy', 'false');
  await expect(listing(page).locator('.views-row').first()).toContainText(CATEGORY);
  expect(cancelled.length).toBeGreaterThan(0);
  expect(cancelled.every((error) => /ABORTED/.test(error))).toBe(true);
});

test('a tag removed in the AJAX display\'s form is removed from its listing', async ({ page }) => {
  await page.goto('/articles-sql-ajax');
  const unfiltered = await page.locator('.views-field-title a').allInnerTexts();
  const form = () => page.locator('.views-exposed-form');
  await form().getByLabel('Tags', { exact: true }).selectOption({ label: TAGS[0] });
  await form().getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.views-field-title a')).not.toHaveText(unfiltered);
  await form().getByLabel('Tags', { exact: true }).selectOption([]);
  await form().getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.views-field-title a')).toHaveText(unfiltered);
});

test('a single any of tags value in the query string is accepted', async ({ page, request }) => {
  await page.goto('/articles-sql');
  const tid = await page.locator('#edit-any-tags option').first().getAttribute('value');
  for (const path of ['/articles-sql', '/articles-sql-ajax']) {
    const response = await request.get(`${path}?any_tags=${tid}`);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain('views-row');
  }
});

test('the comparison page matches both SQL views row for row', async ({ page }) => {
  await page.goto('/scolta-views-compare?random=50&seed=7');
  const summary = page.locator('[data-compare-summary]');
  await expect(summary).toHaveAttribute('data-compare-summary', /pass|fail/);
  await shot(page, 'compare', { fullPage: true });
  await expect(summary).toHaveAttribute('data-compare-summary', 'pass');
});

test('the Views UI offers the Scolta index with its filters and sorts', async ({ page }) => {
  await logIn(page);
  await page.goto('/admin/structure/views/add');
  await page.getByLabel('Show').selectOption({ label: 'Scolta index (client side)' });
  await shot(page, 'views-ui-add');

  for (const [type, dimension] of [['filter', 'promoted'], ['sort', 'created']]) {
    await page.goto(`/admin/structure/views/nojs/add-handler/articles_scolta/page_1/${type}`);
    await expect(page.locator('.views-filterable-options')).toContainText(dimension);
    await shot(page, `views-ui-${type}s`, { fullPage: true });
  }
});

test('unsupported Views features are refused when the view is saved', async ({ page }) => {
  await logIn(page);
  const messages = {
    relationship: 'Relationships are not supported.',
    aggregation: 'Aggregation is not supported.',
    ajax: 'Use AJAX must be off.',
    format: 'Use the "Scolta listing" format.',
    'view-mode': 'Show fields.',
    'all-items': 'Use a pager or a fixed number of items.',
    'or-group': 'Filters can only be combined with AND.',
    'two-sorts': 'Only one sort can apply at a time.',
    'custom-text': 'Global: Custom text is not in the Scolta index',
    'contextual-filter': 'Global: Null is not in the Scolta index',
    'exposed-operator': 'Scolta index: promoted: exposed operators and grouped filters are not supported.',
    'result-summary': 'The result summary is rendered on the server',
  };
  for (const [feature, text] of Object.entries(messages)) {
    execFileSync('docker', ['compose', '-f', 'demo/docker-compose.yml', 'exec', '-T', 'php',
      'drush', 'php:script', 'scripts/unsupported-view.php', feature]);
    await page.goto('/admin/structure/views/view/scolta_unsupported');
    await page.getByRole('button', { name: 'Save' }).click();
    const message = page.locator('[data-drupal-messages]').first();
    await expect(message).toContainText(`Display "Default": ${text}`);
    await message.screenshot({ path: `docs/screenshots/error-${feature}.png` });
  }
  execFileSync('docker', ['compose', '-f', 'demo/docker-compose.yml', 'exec', '-T', 'php',
    'drush', 'entity:delete', 'view', 'scolta_unsupported']);
});

test('without JavaScript the Scolta view has no rows', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto('/articles-scolta');
  await expect(page.locator('.views-row')).toHaveCount(0);
  await shot(page, 'articles-scolta-no-js');
});
