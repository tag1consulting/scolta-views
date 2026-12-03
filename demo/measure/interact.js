/**
 * @file
 * Times changes made inside a loaded listing: node demo/measure/interact.js [out.json].
 *
 * Three views take the same steps: the Scolta view, which reruns the
 * listing in the browser; the SQL view's AJAX display, which replaces the
 * listing in place; and the SQL view's page, which submits and loads a new
 * page. Each step is timed from the click on Apply or on a pager link,
 * recorded by the page as it happens, to a mark the page sets when the new
 * rows are in the document: the listing's "scolta-views:rendered", and for
 * the SQL views a mark set once the rows are inserted (AJAX) or parsed (a
 * new page). The Scolta time is split at the listing's own marks into
 * compute (filter, order, page), fetching the rows' fragments and building
 * them; the AJAX time into the response and the rest.
 *
 * The steps run in order in one page ("session"), and each on its own from
 * a fresh load of the listing before it ("alone"). Each is then repeated in
 * a second page of the same browser context, with the HTTP cache the first
 * left behind ("run 2"). Every step checks its node IDs against the SQL
 * page's for the same query.
 *
 * Options: --reps=5, --conditions=unthrottled,4G,4G-cpu and
 * --views=scolta,sql-ajax,sql.
 */

import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { drush } from './drush.js';

const base = process.env.BASE_URL ?? 'http://localhost:8080';
const option = (name, fallback) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const reps = Number(option('reps', 5));
const fourG = { offline: false, latency: 170, downloadThroughput: 9e6 / 8, uploadThroughput: 9e6 / 8 };
const conditions = Object.fromEntries(Object.entries({
  unthrottled: { network: null, cpu: 1 },
  '4G': { network: fourG, cpu: 1 },
  '4G-cpu': { network: fourG, cpu: 4 },
}).filter(([name]) => option('conditions', 'unthrottled,4G,4G-cpu').split(',').includes(name)));
const views = Object.fromEntries(Object.entries({
  scolta: '/articles-scolta',
  'sql-ajax': '/articles-sql-ajax',
  sql: '/articles-sql',
}).filter(([name]) => option('views', 'scolta,sql-ajax,sql').split(',').includes(name)));

const rows = (sql) => drush('sql:query', sql).split('\n').map((line) => line.split('\t'));
const [[popular], [second]] = rows("SELECT d.name FROM taxonomy_term_field_data d JOIN node__field_tags t ON t.field_tags_target_id = d.tid GROUP BY d.tid, d.name ORDER BY COUNT(*) DESC, d.tid LIMIT 2");
// The category that leaves the most rows once the session has filtered on
// either tag and on articles that are not promoted.
const [[category]] = rows(`SELECT c.name FROM node_field_data n
  JOIN node__field_category nc ON nc.entity_id = n.nid JOIN taxonomy_term_field_data c ON c.tid = nc.field_category_target_id
  WHERE n.promote = 0 AND n.nid IN (SELECT t.entity_id FROM node__field_tags t JOIN taxonomy_term_field_data d ON d.tid = t.field_tags_target_id WHERE d.name IN ('${popular}', '${second}'))
  GROUP BY c.tid, c.name ORDER BY COUNT(*) DESC LIMIT 1`);
const burst = rows("SELECT name FROM taxonomy_term_field_data WHERE vid = 'category' ORDER BY tid LIMIT 5").map(([name]) => name);
const tids = Object.fromEntries(rows("SELECT name, tid FROM taxonomy_term_field_data"));

const start = { tags: [], any: [], category: 'All', promoted: 'All', sort_by: 'created', sort_order: 'DESC', page: 0 };
const form = (change) => (state) => ({ ...state, ...change, page: 0 });
const steps = [
  ['add a popular tag', form({ tags: [popular] })],
  ['add a second tag, all of', form({ tags: [popular, second] })],
  ['switch the tags to any of', form({ tags: [], any: [popular, second] })],
  ['change category', form({ category })],
  // Not promoted keeps nine rows in ten, so the listing still has pages.
  ['toggle promoted', form({ promoted: '0' })],
  ['sort by title', form({ sort_by: 'title' })],
  ['flip the direction', form({ sort_order: 'ASC' })],
  ['next page', (state) => ({ ...state, page: state.page + 1 })],
  // Page 200, or the last page when the listing has fewer.
  ['jump to page 200', (state, pages) => ({ ...state, page: Math.min(199, pages - 1) })],
  ['clear all filters', form({ tags: [], any: [], category: 'All', promoted: 'All' })],
  ['5 filter changes, 300 ms apart', form({ category: burst.at(-1) })],
];

function query(state, sql) {
  const value = (name) => (sql && name !== 'All' ? tids[name] : name);
  const params = new URLSearchParams();
  state.tags.forEach((tag) => params.append('tags[]', value(tag)));
  state.any.forEach((tag) => params.append('any_tags[]', value(tag)));
  params.set('category', value(state.category));
  params.set('promoted', state.promoted);
  params.set('sort_by', state.sort_by);
  params.set('sort_order', state.sort_order);
  params.set('page', state.page);
  return `?${params}`;
}

const url = (view, state) => `${base}${views[view]}${query(state, view !== 'scolta')}`;

// Runs in every document before its scripts. Records each click, the user's
// action, in session storage so that it survives a page load, and marks the
// listing's rows once they are all in the document: at once when a script
// inserted them, or when the parser has moved past them.
function instrument() {
  const epoch = () => performance.timeOrigin + performance.now();
  window.addEventListener('click', () => {
    const actions = JSON.parse(sessionStorage.getItem('interact') ?? '[]');
    sessionStorage.setItem('interact', JSON.stringify([...actions, epoch()]));
  }, true);
  const seen = new WeakSet();
  const mark = () => {
    document.querySelectorAll('.view-content').forEach((content) => {
      if (!seen.has(content) && (document.readyState !== 'loading' || content.nextElementSibling)) {
        seen.add(content);
        performance.mark('interact:rows');
      }
    });
  };
  new MutationObserver(mark).observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', mark);
}

const ids = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.views-field-title a')].map((link) => link.getAttribute('href')).join(' '));

// The SQL page's rows and page count for a state, the answer every view
// must reach.
const expected = new Map();
async function reference(browser, state) {
  const key = query(state, true);
  if (!expected.has(key)) {
    const page = await browser.newPage();
    await page.goto(url('sql', state));
    const pages = await page.evaluate(() => {
      const last = document.querySelector('.pager__item--last a')?.href;
      const current = Number(new URLSearchParams(window.location.search).get('page') ?? 0);
      return last ? Number(new URL(last).searchParams.get('page')) + 1 : current + 1;
    });
    expected.set(key, { ids: await ids(page), pages });
    await page.close();
  }
  return expected.get(key);
}

async function open(context, condition, view, state) {
  const page = await context.newPage();
  await page.addInitScript(instrument);
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  if (condition.network) {
    await session.send('Network.emulateNetworkConditions', condition.network);
  }
  await session.send('Emulation.setCPUThrottlingRate', { rate: condition.cpu });
  // Every request from the first action on: over the wire, or from the
  // HTTP cache.
  const requests = new Map();
  page.counting = false;
  page.requests = requests;
  session.on('Network.requestWillBeSent', (event) => {
    if (page.counting && !event.request.url.startsWith('data:')) {
      requests.set(event.requestId, { url: event.request.url, cached: false, bytes: 0 });
    }
  });
  session.on('Network.requestServedFromCache', (event) => {
    if (requests.has(event.requestId)) {
      requests.get(event.requestId).cached = true;
    }
  });
  session.on('Network.responseReceived', (event) => {
    if (requests.has(event.requestId) && (event.response.fromDiskCache || event.response.fromPrefetchCache)) {
      requests.get(event.requestId).cached = true;
    }
  });
  session.on('Network.dataReceived', (event) => {
    if (requests.has(event.requestId)) {
      requests.get(event.requestId).body = (requests.get(event.requestId).body ?? 0) + event.dataLength;
    }
  });
  session.on('Network.loadingFinished', (event) => {
    if (requests.has(event.requestId)) {
      requests.get(event.requestId).bytes = event.encodedDataLength;
    }
  });
  // The AJAX display would send the query string it was loaded with along
  // with every change (see DemoHooks::ajaxRenderAlter()), so it starts bare
  // and reaches the state through its form.
  await page.goto(view === 'sql-ajax' ? `${base}${views[view]}` : url(view, state));
  await settle(page, view, 0);
  if (view === 'sql-ajax' && query(state) !== query(start)) {
    const clicked = Date.now();
    await setForm(page, state);
    await apply(page);
    await settle(page, view, clicked);
  }
  if (view === 'sql-ajax' && state.page) {
    const clicked = Date.now();
    await goToPage(page, state.page);
    await settle(page, view, clicked);
  }
  return page;
}

// Waits for the rows of the last action: the Scolta view's render after
// it, the AJAX response's rows once no request is left, or the rows of a
// page loaded after it.
const settled = {
  scolta: (after) => document.querySelector('[data-scolta-views]').getAttribute('aria-busy') === 'false'
    && performance.getEntriesByName('scolta-views:rendered').some((mark) => performance.timeOrigin + mark.startTime > after),
  'sql-ajax': (after) => !window.jQuery.active
    && performance.getEntriesByName('interact:rows').some((mark) => performance.timeOrigin + mark.startTime > after),
  sql: (after) => performance.timeOrigin > after && document.readyState === 'complete'
    && performance.getEntriesByName('interact:rows').length > 0,
};

async function settle(page, view, after) {
  for (;;) {
    try {
      await page.waitForFunction(settled[view], after, { timeout: 120000 });
      return;
    }
    catch (error) {
      // A page load destroys the context the wait runs in; wait in the next.
      if (!/context was destroyed|navigation/.test(error.message)) {
        const state = await page.evaluate(() => ({
          url: window.location.href,
          readyState: document.readyState,
          timeOrigin: performance.timeOrigin,
          marks: performance.getEntriesByType('mark').map((mark) => [mark.name, performance.timeOrigin + mark.startTime]),
        }));
        throw new Error(`${error.message}\nwaiting after ${after}: ${JSON.stringify(state)}`);
      }
    }
  }
}

async function setForm(page, state) {
  const select = (label, values) =>
    page.locator('.views-exposed-form').getByLabel(label, { exact: true }).selectOption(values);
  await select('Tags', state.tags.map((label) => ({ label })));
  await select('Any of tags', state.any.map((label) => ({ label })));
  await select('Category', state.category === 'All' ? 'All' : { label: state.category });
  await select('Promoted', state.promoted);
  await select('Sort by', state.sort_by);
  await select('Order', state.sort_order);
}

const apply = (page) => page.locator('.views-exposed-form').getByRole('button', { name: 'Apply' }).click();

// Clicks the pager link to a page. Views' full pager links at most four
// pages away, so a jump points the last page link at the page wanted, and
// the data the AJAX pager bound to it when it attached.
async function goToPage(page, number) {
  await page.evaluate((number) => {
    const links = [...document.querySelectorAll('.pager a')];
    const link = links.find((a) => new URL(a.href).searchParams.get('page') === String(number)) ?? links.at(-1);
    const target = new URL(link.href);
    target.searchParams.set('page', number);
    link.href = target;
    if (link.dataset.page) {
      link.dataset.page = number;
    }
    window.Drupal.ajax?.instances.forEach((ajax) => {
      if (ajax?.element === link) {
        ajax.submit.page = String(number);
      }
    });
    link.setAttribute('data-interact', '');
  }, number);
  await page.locator('[data-interact]').click();
}

// Takes one step, times it and checks its rows.
async function step(page, view, name, before, after, answer) {
  await page.evaluate(() => sessionStorage.removeItem('interact'));
  page.requests.clear();
  page.counting = true;
  let retries = 0;
  if (name.startsWith('5 filter')) {
    for (const [i, category] of burst.entries()) {
      // The SQL page may be replaced while its form is filled in; the user
      // fills in the new one.
      for (;;) {
        try {
          await setForm(page, { ...before, category, page: 0 });
          await apply(page);
          break;
        }
        catch (error) {
          if (!/context was destroyed|navigation|detached/.test(error.message)) {
            throw error;
          }
        }
      }
      if (i < burst.length - 1) {
        await page.waitForTimeout(300);
      }
    }
  }
  else if (after.page !== before.page && after.page) {
    await goToPage(page, after.page);
  }
  else {
    await setForm(page, after);
    await apply(page);
  }
  let actions;
  for (;;) {
    actions = await page.evaluate(() => JSON.parse(sessionStorage.getItem('interact')));
    await settle(page, view, actions.at(-1));
    if (await ids(page) === answer.ids) {
      break;
    }
    // Drupal ignores a click on Apply while the view's last request runs;
    // the user clicks again.
    if (view !== 'sql-ajax' || retries === 3) {
      throw new Error(`${view}, ${name}: rows differ from the SQL page's\n${await ids(page)}\n${answer.ids}`);
    }
    retries += 1;
    await apply(page);
  }
  page.counting = false;
  const marks = await page.evaluate(() => {
    const at = (name) => performance.getEntriesByName(name).map((mark) => performance.timeOrigin + mark.startTime);
    const ajax = performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/views/ajax'));
    return {
      rendered: at('scolta-views:rendered'),
      computed: at('scolta-views:computed'),
      fetched: at('scolta-views:fetched'),
      rows: at('interact:rows'),
      response: ajax.map((entry) => performance.timeOrigin + entry.responseEnd),
    };
  });
  const first = actions[0];
  const last = actions.at(-1);
  const latest = (list) => list.filter((time) => time > last).at(-1);
  const result = { retries };
  const since = (end) => (actions.length > 1 ? { afterLast: Math.round(end - last) } : {});
  if (view === 'scolta') {
    const end = latest(marks.rendered);
    const computed = marks.computed.filter((time) => time > last && time <= end).at(-1);
    const fetched = latest(marks.fetched);
    Object.assign(result, since(end), {
      ms: end - first,
      compute: computed - last,
      fetch: fetched - computed,
      build: end - fetched,
    });
  }
  else {
    result.ms = latest(marks.rows) - first;
    Object.assign(result, since(latest(marks.rows)));
    if (view === 'sql-ajax') {
      result.response = latest(marks.response) - last;
    }
  }
  const sum = (list, key) => list.reduce((total, request) => total + (request[key] ?? 0), 0);
  const requests = [...page.requests.values()];
  const wire = requests.filter((request) => !request.cached);
  const cache = requests.filter((request) => request.cached);
  result.wire = { requests: wire.length, bytes: sum(wire, 'bytes') };
  result.cache = { requests: cache.length, bytes: sum(cache, 'body') };
  for (const key of ['ms', 'compute', 'fetch', 'build', 'response']) {
    if (key in result) {
      result[key] = Math.round(result[key]);
    }
  }
  return result;
}

drush('config:set', 'views.view.articles_sql', 'display.default.display_options.cache.type', 'none', '-y');
drush('config:set', 'views.view.articles_scolta', 'display.default.display_options.cache.type', 'none', '-y');
// The page cache would answer a repeated query without running the view.
drush('pm:uninstall', 'page_cache', '-y');
drush('cache:rebuild');

const browser = await chromium.launch();
const out = process.argv.at(-1).endsWith('.json') ? process.argv.at(-1) : null;
const results = [];
// Records a step, or the error that stopped it; written as it goes, so an
// interrupted run keeps what it measured.
async function record(entry, page, plan) {
  try {
    Object.assign(entry, await step(page, entry.view, plan.name, plan.before, plan.after, plan.answer));
  }
  catch (error) {
    entry.error = error.message;
  }
  results.push(entry);
  console.log(JSON.stringify(entry));
  if (out) {
    writeFileSync(out, JSON.stringify(results, null, 1));
  }
  return !entry.error;
}
try {
  // The state before each step and the one it leads to.
  const plan = [];
  let state = start;
  for (const [name, next] of steps) {
    const { pages } = await reference(browser, state);
    const after = next(state, pages);
    plan.push({ name, before: state, after, pages });
    state = after;
  }
  // On its own, the jump starts from the listing as it first loads, which
  // has 200 pages.
  const alone = plan.map((entry) => (entry.name === 'jump to page 200'
    ? { ...entry, before: start, after: { ...start, page: Math.min(199, plan[0].pages - 1) } }
    : entry));
  for (const entry of [...plan, ...alone]) {
    entry.answer = await reference(browser, entry.after);
  }

  for (let rep = 1; rep <= reps; rep++) {
    for (const [conditionName, condition] of Object.entries(conditions)) {
      for (const view of Object.keys(views)) {
        const context = await browser.newContext();
        for (const run of [1, 2]) {
          const page = await open(context, condition, view, start);
          for (const entry of plan) {
            if (!await record({ mode: 'session', run, rep, condition: conditionName, view, step: entry.name }, page, entry)) {
              break;
            }
          }
          await page.close();
        }
        await context.close();
        for (const entry of alone) {
          const fresh = await browser.newContext();
          for (const run of [1, 2]) {
            const page = await open(fresh, condition, view, entry.before);
            await record({ mode: 'alone', run, rep, condition: conditionName, view, step: entry.name }, page, entry);
            await page.close();
          }
          await fresh.close();
        }
      }
    }
  }
}
finally {
  await browser.close();
  drush('pm:install', 'page_cache', '-y');
  drush('config:set', 'views.view.articles_sql', 'display.default.display_options.cache.type', 'tag', '-y');
  drush('config:set', 'views.view.articles_scolta', 'display.default.display_options.cache.type', 'tag', '-y');
}
