/**
 * @file
 * Renders a Scolta listing into the container the view printed.
 */

import { formatDate, pageCount, run } from './listing.js';

const { Drupal, drupalSettings, once } = window;

function renderValue(row, field) {
  const source = field.source === 'url' ? row.url : row[field.source][field.key];
  if (source === undefined || source === '') {
    return null;
  }
  const value = [source].flat().join(', ');
  switch (field.format) {
    case 'link': {
      const link = document.createElement('a');
      link.href = row.url;
      link.textContent = value;
      return link;
    }
    case 'image': {
      const image = document.createElement('img');
      image.src = value;
      image.alt = '';
      image.loading = 'lazy';
      return image;
    }
    case 'date':
      return document.createTextNode(formatDate(value));
    default:
      return document.createTextNode(value);
  }
}

function renderRow(row, fields) {
  const element = document.createElement('div');
  element.className = 'views-row';
  fields.forEach((field) => {
    const value = renderValue(row, field);
    if (!value) {
      return;
    }
    const wrapper = document.createElement('div');
    wrapper.className = `views-field views-field-${field.id.replaceAll('_', '-')}`;
    if (field.label) {
      const label = document.createElement('span');
      label.className = 'views-label';
      label.textContent = `${field.label}: `;
      wrapper.append(label);
    }
    const content = document.createElement('div');
    content.className = 'field-content';
    content.append(value);
    wrapper.append(content);
    element.append(wrapper);
  });
  return element;
}

function pagerItem(label, page, current) {
  const item = document.createElement('li');
  item.className = 'pager__item';
  const link = document.createElement('a');
  link.textContent = label;
  link.dataset.page = page;
  if (page === current) {
    item.classList.add('is-active');
    link.setAttribute('aria-current', 'page');
  }
  const query = new URLSearchParams(window.location.search);
  query.set('page', page);
  link.href = `?${query}`;
  item.append(link);
  return item;
}

function renderPager(type, page, pages) {
  const nav = document.createElement('nav');
  nav.className = 'pager';
  nav.setAttribute('aria-label', Drupal.t('Pagination'));
  const items = document.createElement('ul');
  items.className = 'pager__items';
  if (page > 0) {
    if (type === 'full') {
      items.append(pagerItem(Drupal.t('« First'), 0, page));
    }
    items.append(pagerItem(Drupal.t('‹ Previous'), page - 1, page));
  }
  if (type === 'full') {
    const first = Math.max(0, Math.min(page - 4, pages - 9));
    for (let i = first; i < Math.min(pages, first + 9); i++) {
      items.append(pagerItem(String(i + 1), i, page));
    }
  }
  if (page < pages - 1) {
    items.append(pagerItem(Drupal.t('Next ›'), page + 1, page));
    if (type === 'full') {
      items.append(pagerItem(Drupal.t('Last »'), pages - 1, page));
    }
  }
  nav.append(items);
  return nav;
}

/**
 * One listing: the spec from the server plus the visitor's current choices.
 */
class Listing {
  constructor(container, spec) {
    this.container = container;
    this.spec = spec;
    this.state = {
      filters: spec.filters,
      sort: spec.sort,
      page: spec.pager.page,
    };
    // The running render's; a newer render aborts it, which cancels its
    // fragment requests and drops its result.
    this.controller = null;
    this.rows = document.createElement('div');
    this.container.append(this.rows);
    // The element of each row on screen, by page URL, so a row that stays
    // through a change is kept rather than built again.
    this.shown = new Map();
    this.empty = container.querySelector('[data-scolta-views-empty]');
    this.form = container
      .closest('.view')
      ?.querySelector('.views-exposed-form');
    this.form?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submit();
    });
    this.container.addEventListener('click', (event) => {
      const link = event.target.closest('[data-page]');
      if (link) {
        event.preventDefault();
        this.go(Number(link.dataset.page), link.href);
      }
    });
    window.addEventListener('popstate', (event) => {
      if (event.state?.[spec.id]) {
        this.state = event.state[spec.id];
        this.render();
      }
    });
    this.remember('replaceState', window.location.href);
    this.render();
  }

  remember(method, url) {
    window.history[method]({ ...window.history.state, [this.spec.id]: this.state }, '', url);
  }

  submit() {
    const input = new URLSearchParams(new FormData(this.form));
    const chosen = (name) =>
      [...input.getAll(name), ...input.getAll(`${name}[]`)].filter(
        (value) => value !== '' && value !== 'All',
      );
    const exposed = this.spec.exposedFilters.map(({ identifier, ...filter }) => ({
      ...filter,
      values: chosen(identifier),
    }));
    let { sort } = this.state;
    const field = this.spec.exposedSorts[input.get('sort_by')];
    if (field) {
      sort = { field, order: (input.get('sort_order') ?? sort?.order ?? 'asc').toLowerCase() };
    }
    this.state = {
      filters: [...this.spec.filters.filter((filter) => !filter.identifier), ...exposed],
      sort,
      page: 0,
    };
    this.remember('pushState', `?${input}`);
    this.render();
  }

  go(page, url) {
    this.state = { ...this.state, page };
    if (this.spec.pager.type === 'scolta_load_more') {
      this.render(true);
      return;
    }
    this.remember('pushState', url);
    this.render();
    this.container.scrollIntoView({ block: 'nearest' });
  }

  async render(append = false) {
    const { itemsPerPage, offset, type } = this.spec.pager;
    const { page } = this.state;
    this.controller?.abort();
    const { signal } = (this.controller = new AbortController());
    this.container.setAttribute('aria-busy', 'true');
    let result;
    try {
      result = await run(this.spec.index, this.state, offset + page * itemsPerPage, itemsPerPage, signal);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      this.container.setAttribute('aria-busy', 'false');
      throw error;
    }
    if (signal.aborted) {
      return;
    }
    // With "computed" from the listing and "rendered" below, splits a render
    // into filtering, fetching the rows and building them.
    performance.mark('scolta-views:fetched');
    const { total, rows } = result;
    const elements = rows.map((row) => this.shown.get(row.url) ?? renderRow(row, this.spec.fields));
    const shown = new Map(rows.map((row, i) => [row.url, elements[i]]));
    if (append) {
      this.rows.append(...elements);
      this.shown = new Map([...this.shown, ...shown]);
    } else {
      this.rows.replaceChildren(...elements);
      this.shown = shown;
    }
    this.empty.hidden = total > 0;
    this.container.querySelector('.pager')?.remove();
    const pages = pageCount(total, this.spec.pager);
    if (type === 'scolta_load_more' && page < pages - 1) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'pager button';
      more.textContent = Drupal.t('Load more');
      more.dataset.page = page + 1;
      this.container.append(more);
    } else if ((type === 'full' || type === 'mini') && pages > 1) {
      this.container.append(renderPager(type, page, pages));
    }
    this.container.setAttribute('aria-busy', 'false');
    performance.mark('scolta-views:rendered');
  }
}

Drupal.behaviors.scoltaViews = {
  attach(context) {
    once('scolta-views', '[data-scolta-views]', context).forEach((container) => {
      const id = container.dataset.scoltaViews;
      // eslint-disable-next-line no-new
      new Listing(container, { ...drupalSettings.scoltaViews[id], id });
    });
  },
};
