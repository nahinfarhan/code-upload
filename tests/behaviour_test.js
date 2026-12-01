/*
 * Behaviour tests: each page is opened in a simulated browser (jsdom) with its
 * JavaScript running, then we click, type and scroll like a visitor would.
 *
 * Run from the project folder with:
 *   node --test "html_claude/tests/*_test.js"
 *
 * jsdom comes from the project's existing node_modules folder, so nothing new
 * needs to be installed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jsdom from 'jsdom';

const { JSDOM, VirtualConsole, requestInterceptor } = jsdom;

const SITE_FOLDER = path.join(import.meta.dirname, '..');
const SITE_ADDRESS = 'http://localhost/';

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
};

// Serve files from the html_claude folder as if they were on a web server.
// Anything outside the site (Google Fonts) gets an empty reply.
const serveSiteFiles = requestInterceptor((request) => {
  if (!request.url.startsWith(SITE_ADDRESS)) {
    return new Response('', { headers: { 'Content-Type': 'text/css' } });
  }
  const relativePath = decodeURIComponent(new URL(request.url).pathname.slice(1));
  const filePath = path.join(SITE_FOLDER, relativePath);
  if (!filePath.startsWith(SITE_FOLDER) || !fs.existsSync(filePath)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(fs.readFileSync(filePath), {
    headers: { 'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream' },
  });
});

/*
 * A pretend IntersectionObserver. jsdom cannot tell what is on screen, so the
 * tests call `scrollIntoView(element)` to say "this element is now visible".
 */
function installFakeIntersectionObserver(window) {
  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.targets = new Set();
      observers.push(this);
    }
    observe(element) {
      this.targets.add(element);
    }
    unobserve(element) {
      this.targets.delete(element);
    }
    disconnect() {
      this.targets.clear();
    }
  };
  return function scrollIntoView(element) {
    for (const observer of observers) {
      if (observer.targets.has(element)) {
        observer.callback([{ target: element, isIntersecting: true }], observer);
      }
    }
  };
}

/*
 * Open a page with its scripts running and wait until it has finished loading.
 * Any JavaScript error on the page makes the test fail.
 */
async function openPage(fileName, { addressEnding = '', withoutIntersectionObserver = false } = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => {
    // Following a link is not supported by jsdom; that is expected in tests.
    if (!String(error.message).startsWith('Not implemented: navigation')) errors.push(error);
  });

  let scrollIntoView = null;
  const dom = new JSDOM(fs.readFileSync(path.join(SITE_FOLDER, fileName), 'utf8'), {
    url: SITE_ADDRESS + fileName + addressEnding,
    runScripts: 'dangerously',
    resources: { interceptors: [serveSiteFiles] },
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      if (withoutIntersectionObserver) {
        delete window.IntersectionObserver;
      } else {
        scrollIntoView = installFakeIntersectionObserver(window);
      }
    },
  });

  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  return { window: dom.window, document: dom.window.document, scrollIntoView, errors };
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function typeInto(page, input, text) {
  input.value = text;
  input.dispatchEvent(new page.window.Event('input', { bubbles: true }));
}

function submit(page, form) {
  const event = new page.window.Event('submit', { bubbles: true, cancelable: true });
  form.dispatchEvent(event);
  return event;
}

// ── shared behaviour (site.js) ───────────────────────────────────────────────

test('site.js: marks the page as having JavaScript', async () => {
  const page = await openPage('index.html');
  assert.ok(page.document.documentElement.classList.contains('js'));
  assert.deepEqual(page.errors, []);
});

test('site.js: mobile menu opens, closes, and closes after choosing a link', async () => {
  const page = await openPage('browse.html');
  const button = page.document.querySelector('.menu-toggle');
  const menu = page.document.querySelector('.mobile-menu');
  const openIcon = button.querySelector('.icon-open');
  const closeIcon = button.querySelector('.icon-close');

  assert.ok(menu.hidden);
  assert.ok(!openIcon.hasAttribute('hidden'));
  assert.ok(closeIcon.hasAttribute('hidden'));

  button.click();
  assert.ok(!menu.hidden, 'menu opens');
  assert.ok(openIcon.hasAttribute('hidden'));
  assert.ok(!closeIcon.hasAttribute('hidden'));

  button.click();
  assert.ok(menu.hidden, 'menu closes');
  assert.ok(!openIcon.hasAttribute('hidden'));

  button.click();
  menu.querySelector('a').click();
  assert.ok(menu.hidden, 'menu closes after a link is chosen');
  assert.ok(closeIcon.hasAttribute('hidden'));
  assert.deepEqual(page.errors, []);
});

test('site.js: header gets a shadow only after scrolling more than 20px', async () => {
  const page = await openPage('index.html');
  const header = page.document.querySelector('.site-header');
  const scrollTo = (y) => {
    Object.defineProperty(page.window, 'scrollY', { value: y, configurable: true });
    page.window.dispatchEvent(new page.window.Event('scroll'));
  };

  assert.ok(!header.classList.contains('is-scrolled'));
  scrollTo(20);
  assert.ok(!header.classList.contains('is-scrolled'), '20px is not enough');
  scrollTo(21);
  assert.ok(header.classList.contains('is-scrolled'));
  scrollTo(0);
  assert.ok(!header.classList.contains('is-scrolled'));
});

test('site.js: footer shows the current year', async () => {
  const page = await openPage('about.html');
  const year = String(new Date().getFullYear());
  for (const element of page.document.querySelectorAll('.current-year')) {
    assert.equal(element.textContent, year);
  }
});

test('site.js: sections fade in, one after another, when scrolled into view', async () => {
  const page = await openPage('index.html');
  const group = page.document.querySelector('.reveal-group');
  const items = [...group.querySelectorAll('.reveal')];
  assert.ok(items.length > 1);
  assert.ok(items.every((item) => !item.classList.contains('is-visible')), 'hidden before');

  page.scrollIntoView(group);
  assert.ok(items.every((item) => item.classList.contains('is-visible')), 'visible after');
  const step = Number(group.dataset.stagger);
  items.forEach((item, index) => {
    assert.equal(item.style.transitionDelay, `${Math.round(index * step * 100) / 100}s`);
  });
});

test('site.js: a single item fades in when scrolled into view', async () => {
  const page = await openPage('about.html');
  const single = [...page.document.querySelectorAll('.reveal')].find(
    (element) => !element.closest('.reveal-group'),
  );
  assert.ok(single, 'about page has stand-alone fade-in items');
  assert.ok(!single.classList.contains('is-visible'));
  page.scrollIntoView(single);
  assert.ok(single.classList.contains('is-visible'));
});

test('site.js: without IntersectionObserver everything is shown straight away', async () => {
  const page = await openPage('browse.html', { withoutIntersectionObserver: true });
  const hidden = [...page.document.querySelectorAll('.reveal')].filter(
    (element) => !element.classList.contains('is-visible'),
  );
  assert.deepEqual(hidden, []);
  assert.deepEqual(page.errors, []);
});

test('home: an empty search does nothing', async () => {
  const page = await openPage('index.html');
  const form = page.document.querySelector('form.home-search');
  const input = form.querySelector('input[name="q"]');
  assert.equal(submit(page, form).defaultPrevented, true);
  typeInto(page, input, '    ');
  assert.equal(submit(page, form).defaultPrevented, true);
});

test('home: a real search is sent to the search page', async () => {
  const page = await openPage('index.html');
  const form = page.document.querySelector('form.home-search');
  typeInto(page, form.querySelector('input[name="q"]'), 'mercy');
  assert.equal(submit(page, form).defaultPrevented, false);
});

test('404: "Go Back" goes to the previous page', async () => {
  const page = await openPage('404.html');
  let wentBack = false;
  page.window.history.back = () => {
    wentBack = true;
  };
  page.document.querySelector('[data-go-back]').click();
  assert.ok(wentBack);
});

// ── search page (search.js) ──────────────────────────────────────────────────

function searchPage(page) {
  const $ = (id) => page.document.getElementById(id);
  return {
    form: $('search-form'),
    input: $('search-input'),
    clearButton: $('clear-search'),
    count: $('result-count'),
    noResults: $('no-results'),
    loadingMore: $('loading-more'),
    endOfResults: $('end-of-results'),
    loader: $('results-loader'),
    cards: () => [...$('results').querySelectorAll('.result-card')],
    titles: () => [...$('results').querySelectorAll('.result-title')].map((h) => h.textContent),
    chip: (category) => page.document.querySelector(`.filter-chip[data-category="${category}"]`),
    pressedChips: () =>
      [...page.document.querySelectorAll('.filter-chip[aria-pressed="true"]')].map((b) => b.dataset.category),
    chipLabels: () => [...page.document.querySelectorAll('.filter-chip')].map((b) => b.textContent),
  };
}

test('search: with no search it shows the first 4 of all 12 texts', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  assert.equal(s.cards().length, 4);
  assert.equal(s.count.textContent, 'Showing 12 texts');
  assert.equal(page.document.title, 'Search Islamic Literature — IslamicAsk');
  assert.deepEqual(s.pressedChips(), ['all']);
  assert.equal(page.document.activeElement, s.input, 'search box has focus');
  assert.ok(s.noResults.hidden);
  assert.deepEqual(page.errors, []);
});

test('search: shows the seven filter buttons in order, each tradition with its count', async () => {
  const page = await openPage('search.html');
  const chips = [...page.document.querySelectorAll('.filter-chip')].map((b) => [b.textContent, b.dataset.category]);
  assert.deepEqual(chips, [
    ['All', 'all'],
    ['Quran (2)', 'quran'],
    ['Hadith (2)', 'hadith'],
    ['Tafsir (2)', 'tafsir'],
    ['Fiqh (2)', 'fiqh'],
    ['Seerah (2)', 'seerah'],
    ['Kalam (2)', 'kalam'],
  ]);
});

test('search: tradition counts follow the search in the address', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=ghazali' });
  assert.deepEqual(searchPage(page).chipLabels(), [
    'All', 'Quran (0)', 'Hadith (0)', 'Tafsir (0)', 'Fiqh (0)', 'Seerah (0)', 'Kalam (2)',
  ]);
});

test('search: tradition counts update after a new search and after clearing it', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  typeInto(page, s.input, 'prophet');
  submit(page, s.form);
  assert.deepEqual(s.chipLabels(), [
    'All', 'Quran (0)', 'Hadith (1)', 'Tafsir (0)', 'Fiqh (0)', 'Seerah (2)', 'Kalam (0)',
  ]);

  s.clearButton.click();
  assert.deepEqual(s.chipLabels(), [
    'All', 'Quran (2)', 'Hadith (2)', 'Tafsir (2)', 'Fiqh (2)', 'Seerah (2)', 'Kalam (2)',
  ]);
});

test('search: tradition counts stay the same when a filter is clicked', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=prophet' });
  const s = searchPage(page);
  const before = s.chipLabels();
  s.chip('hadith').click();
  assert.deepEqual(s.titles(), ['Hadith on Mercy — Sahih Muslim']);
  assert.deepEqual(s.chipLabels(), before);
});

test('search: a tradition showing (0) still works as a filter', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=ghazali' });
  const s = searchPage(page);
  assert.equal(s.chip('quran').textContent, 'Quran (0)');
  s.chip('quran').click();
  assert.deepEqual(s.pressedChips(), ['quran']);
  assert.equal(s.cards().length, 0);
  assert.ok(!s.noResults.hidden);
  assert.equal(page.window.location.search, '?q=ghazali&category=quran');
});

test('search: reads the search and category from the address', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=ghazali&category=kalam' });
  const s = searchPage(page);
  assert.equal(s.input.value, 'ghazali');
  assert.deepEqual(s.titles(), [
    'The Incoherence of the Philosophers — Al-Ghazali',
    'Revival of the Religious Sciences — Introduction',
  ]);
  assert.equal(s.count.textContent, '2 results for "ghazali" in kalam');
  assert.deepEqual(s.pressedChips(), ['kalam']);
  assert.equal(page.document.title, '"ghazali" — IslamicAsk Search');
  const marks = [...page.document.querySelectorAll('#results mark')].map((m) => m.textContent);
  assert.ok(marks.includes('Ghazali'), 'the match is highlighted');
});

test('search: a result card shows all its details and links to the 404 page', async () => {
  const page = await openPage('search.html');
  const card = searchPage(page).cards()[0];
  const field = (name) => card.querySelector('.result-' + name);
  assert.equal(field('source').textContent, 'Quran · Surah 1');
  assert.equal(field('era').textContent, '610 CE');
  assert.equal(field('title').textContent, 'Surah Al-Fatiha — The Opening');
  assert.ok(field('excerpt').textContent.startsWith('In the name of Allah'));
  assert.equal(field('category').textContent, 'Quran');
  assert.equal(field('author').textContent, 'Revelation');
  assert.equal(field('title-link').getAttribute('href'), '404.html');
  assert.equal(field('open-link').getAttribute('href'), '404.html');
  assert.equal(field('open-link').getAttribute('aria-label'), 'Open Surah Al-Fatiha — The Opening');
});

test('search: submitting trims the search and updates the address', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  typeInto(page, s.input, '  mercy  ');
  assert.equal(submit(page, s.form).defaultPrevented, true, 'page does not reload');
  assert.deepEqual(s.titles(), ['Hadith on Mercy — Sahih Muslim']);
  assert.equal(s.count.textContent, '1 result for "mercy"');
  assert.equal(page.window.location.search, '?q=mercy');
  assert.equal(s.input.value, '  mercy  ', 'the box keeps what was typed');
  assert.equal(page.document.title, '"mercy" — IslamicAsk Search');
});

test('search: the clear button appears while typing and resets the search', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=mercy' });
  const s = searchPage(page);
  assert.ok(!s.clearButton.hidden, 'shown when the box has text');

  s.clearButton.click();
  assert.equal(s.input.value, '');
  assert.ok(s.clearButton.hidden);
  assert.equal(s.cards().length, 4);
  assert.equal(s.count.textContent, 'Showing 12 texts');
  assert.equal(page.window.location.search, '');
  assert.equal(page.document.activeElement, s.input);

  typeInto(page, s.input, 'x');
  assert.ok(!s.clearButton.hidden);
  typeInto(page, s.input, '');
  assert.ok(s.clearButton.hidden);
});

test('search: clicking a filter shows only that tradition and updates the address', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  s.chip('hadith').click();
  assert.deepEqual(s.titles(), [
    'Hadith on Intentions — Sahih al-Bukhari',
    'Hadith on Mercy — Sahih Muslim',
  ]);
  assert.equal(s.count.textContent, 'Showing all 2 hadith texts');
  assert.deepEqual(s.pressedChips(), ['hadith']);
  assert.ok(s.chip('hadith').classList.contains('is-active'));
  assert.ok(!s.chip('all').classList.contains('is-active'));
  assert.equal(page.window.location.search, '?category=hadith');

  s.chip('all').click();
  assert.equal(page.window.location.search, '');
  assert.equal(s.count.textContent, 'Showing 12 texts');
});

test('search: no matches shows the "no results" message', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=zzzz' });
  const s = searchPage(page);
  assert.equal(s.cards().length, 0);
  assert.ok(!s.noResults.hidden);
  assert.ok(s.noResults.textContent.replace(/\s+/g, ' ').includes('No results found for "zzzz"'));
  assert.ok(s.noResults.textContent.includes('Try a different term or remove the category filter.'));
  assert.ok(s.endOfResults.hidden, '"End of results" is not shown when nothing was found');
});

test('search: an unknown category shows nothing and no filter is selected', async () => {
  const page = await openPage('search.html', { addressEnding: '?category=unknown' });
  const s = searchPage(page);
  assert.equal(s.cards().length, 0);
  assert.deepEqual(s.pressedChips(), []);
});

test('search: empty values are removed from the address on load', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=&category=all' });
  assert.equal(page.window.location.search, '');
});

test('search: typed HTML is shown as text and never run', async () => {
  const attack = '<img src=x onerror=alert(1)>';
  const page = await openPage('search.html', { addressEnding: '?q=' + encodeURIComponent(attack) });
  const s = searchPage(page);
  assert.equal(page.document.querySelector('main img'), null, 'no image was created');
  assert.ok(s.noResults.textContent.includes(attack), 'shown as plain text');
  assert.ok(s.count.textContent.includes(attack));
});

test('search: special characters like "&" are searched and shown as typed', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=%26' });
  const s = searchPage(page);
  assert.deepEqual(s.titles(), ['Tafsir of Surah Al-Ikhlas — Al-Jalalayn']);
  assert.equal(page.document.querySelector('#results .result-author').textContent, 'Al-Suyuti & Al-Mahalli');
  assert.equal(s.count.textContent, '1 result for "&"');
});

test('search: highlighting only ever adds <mark> elements', async () => {
  const page = await openPage('search.html', { addressEnding: '?q=al' });
  const highlighted = page.document.querySelectorAll('#results .result-title, #results .result-excerpt');
  assert.ok(highlighted.length > 0);
  for (const element of highlighted) {
    for (const child of element.children) assert.equal(child.tagName, 'MARK');
  }
  assert.ok(page.document.querySelectorAll('#results mark').length > 0);
});

test('search: scrolling to the bottom loads 4 more each time until the end', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  assert.equal(s.cards().length, 4);
  assert.ok(s.endOfResults.hidden);

  page.scrollIntoView(s.loader);
  assert.ok(!s.loadingMore.hidden, '"Loading more results…" is shown');
  await wait(750);
  assert.ok(s.loadingMore.hidden);
  assert.equal(s.cards().length, 8);

  page.scrollIntoView(s.loader);
  await wait(750);
  assert.equal(s.cards().length, 12);
  assert.ok(!s.endOfResults.hidden, '"End of results" is shown');

  page.scrollIntoView(s.loader);
  assert.ok(s.loadingMore.hidden, 'nothing more to load');
  await wait(750);
  assert.equal(s.cards().length, 12);
  assert.deepEqual(page.errors, []);
});

test('search: a new filter starts again from the first 4 results', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  page.scrollIntoView(s.loader);
  await wait(750);
  assert.equal(s.cards().length, 8);
  s.chip('quran').click();
  assert.equal(s.cards().length, 2);
  s.chip('all').click();
  assert.equal(s.cards().length, 4);
});

test('search: clicking the filter that is already selected changes nothing (same as the original)', async () => {
  const page = await openPage('search.html');
  const s = searchPage(page);
  page.scrollIntoView(s.loader);
  await wait(750);
  assert.equal(s.cards().length, 8);
  s.chip('all').click();
  assert.equal(s.cards().length, 8);
});
