/*
 * search.js — makes the Search page work.
 *
 * Uses:
 *   SEARCH_FILTERS, SEARCH_RESULTS        from search-data.js
 *   filterResults, buildCountLabel, ...   from search-logic.js
 *
 * What it does:
 *   - reads ?q= and ?category= from the page address
 *   - shows the matching results, 4 at a time, with the search words highlighted
 *   - loads 4 more when the visitor scrolls to the bottom
 *   - handles the search box, the ✕ (clear) button and the filter buttons
 *   - keeps the page address and the browser tab title up to date
 */

// ── The parts of the page this script changes ───────────────────────────────
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');
const clearButton = document.getElementById('clear-search');
const filterChips = document.getElementById('filter-chips');
const resultCount = document.getElementById('result-count');
const resultsList = document.getElementById('results');
const noResults = document.getElementById('no-results');
const noResultsQuery = document.getElementById('no-results-query');
const resultsLoader = document.getElementById('results-loader');
const loadingMore = document.getElementById('loading-more');
const endOfResults = document.getElementById('end-of-results');
const cardTemplate = document.getElementById('result-card-template');

// ── What the page is showing right now ──────────────────────────────────────
const startingSearch = readSearchAddress(window.location.search);
let currentQuery = startingSearch.query; // the search being shown
let currentCategory = startingSearch.category; // "all" or one category
let matches = []; // every result that matches the current search
let pagesShown = 1; // how many groups of 4 are on screen
let isLoadingMore = false;

// ── Start the page ──────────────────────────────────────────────────────────
searchInput.value = currentQuery;
createFilterChips();
showNewSearch();
updateClearButton();
searchInput.focus();
watchForEndOfList();

// ── Search box ──────────────────────────────────────────────────────────────
searchForm.addEventListener('submit', function (event) {
  event.preventDefault(); // stay on this page instead of reloading it
  changeSearch(searchInput.value.trim(), currentCategory);
});

searchInput.addEventListener('input', updateClearButton);

clearButton.addEventListener('click', function () {
  searchInput.value = '';
  updateClearButton();
  changeSearch('', currentCategory);
  searchInput.focus();
});

// Show the ✕ button only while there is text in the box.
function updateClearButton() {
  clearButton.hidden = searchInput.value === '';
}

// ── Filter buttons ──────────────────────────────────────────────────────────
function createFilterChips() {
  SEARCH_FILTERS.forEach(function (filter) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'filter-chip';
    chip.dataset.category = filter.value;
    chip.textContent = filter.label;
    chip.addEventListener('click', function () {
      changeSearch(currentQuery, filter.value);
    });
    filterChips.appendChild(chip);
  });
}

function updateFilterChips() {
  filterChips.querySelectorAll('.filter-chip').forEach(function (chip) {
    const isSelected = chip.dataset.category === currentCategory;
    chip.classList.toggle('is-active', isSelected);
    chip.setAttribute('aria-pressed', String(isSelected));
  });
}

// Shows how many results each tradition has for the current search,
// e.g. "Quran (2)". The "All" button has no count.
function updateFilterCounts() {
  const counts = countByTradition(SEARCH_RESULTS, currentQuery);
  SEARCH_FILTERS.forEach(function (filter) {
    if (filter.value === 'all') return;
    const chip = filterChips.querySelector('[data-category="' + filter.value + '"]');
    chip.textContent = buildChipLabel(filter.label, counts[filter.value] || 0);
  });
}

// ── Showing results ─────────────────────────────────────────────────────────

// Called when the search or the category changes.
function changeSearch(query, category) {
  if (query === currentQuery && category === currentCategory) return; // nothing changed
  currentQuery = query;
  currentCategory = category;
  showNewSearch();
}

// Shows the first 4 results for the current search and updates the page.
function showNewSearch() {
  matches = filterResults(SEARCH_RESULTS, currentQuery, currentCategory);
  pagesShown = 1;
  resultsList.replaceChildren(); // remove the old result cards
  showMoreCards();

  updateFilterChips();
  updateFilterCounts();
  showCountLabel();
  noResults.hidden = matches.length > 0;
  noResultsQuery.textContent = '"' + currentQuery + '"';
  document.title = buildPageTitle(currentQuery);
  updatePageAddress();
}

// Adds cards until (pagesShown × 4) results are on screen.
function showMoreCards() {
  const showUpTo = Math.min(pagesShown * PAGE_SIZE, matches.length);
  for (let index = resultsList.children.length; index < showUpTo; index++) {
    resultsList.appendChild(createResultCard(matches[index], index));
  }
  const allShown = resultsList.children.length >= matches.length;
  endOfResults.hidden = !(allShown && matches.length > 0);
}

// Fills a copy of the <template id="result-card-template"> in search.html.
function createResultCard(result, index) {
  const card = cardTemplate.content.firstElementChild.cloneNode(true);

  card.querySelector('.result-source').textContent = result.source;
  card.querySelector('.result-era').textContent = result.era;
  showHighlighted(card.querySelector('.result-title'), result.title);
  showHighlighted(card.querySelector('.result-excerpt'), result.excerpt);
  card.querySelector('.result-author').textContent = result.author;

  const category = card.querySelector('.result-category');
  category.textContent = capitalise(result.category);
  category.dataset.category = result.category; // picks the badge colour in styles.css

  card.querySelector('.result-title-link').setAttribute('href', resultLink(result));
  const openLink = card.querySelector('.result-open-link');
  openLink.setAttribute('href', resultLink(result));
  openLink.setAttribute('aria-label', 'Open ' + result.title);

  // Cards in each group of 4 slide in one after another.
  card.style.animationDelay = (index % PAGE_SIZE) * 0.06 + 's';
  return card;
}

// Puts text into an element, wrapping the search words in <mark>.
// Text is always added as plain text, never as HTML, so it is safe.
function showHighlighted(element, text) {
  element.replaceChildren();
  splitForHighlight(text, currentQuery).forEach(function (part) {
    if (part.isMatch) {
      const mark = document.createElement('mark');
      mark.textContent = part.text;
      element.appendChild(mark);
    } else {
      element.appendChild(document.createTextNode(part.text));
    }
  });
}

function showCountLabel() {
  resultCount.textContent = buildCountLabel(currentQuery, currentCategory, matches.length);
  // Restart the fade-in: remove the class, make the browser notice, add it back.
  resultCount.classList.remove('fade-in');
  void resultCount.offsetWidth;
  resultCount.classList.add('fade-in');
}

// Keeps the address bar in step, e.g. search.html?q=mercy&category=hadith,
// without reloading the page.
function updatePageAddress() {
  try {
    window.history.replaceState(null, '', buildSearchAddress(currentQuery, currentCategory));
  } catch (error) {
    // Some browsers do not allow this when the page is opened straight from a
    // file on disk. The search still works; only the address is not updated.
  }
}

// ── Loading more when scrolling to the bottom ───────────────────────────────
function watchForEndOfList() {
  if (!('IntersectionObserver' in window)) return;

  const observer = new IntersectionObserver(
    function (entries) {
      if (entries[0].isIntersecting) loadMoreResults(observer);
    },
    { threshold: 0.1 },
  );
  observer.observe(resultsLoader);
}

function loadMoreResults(observer) {
  const hasMore = resultsList.children.length < matches.length;
  if (!hasMore || isLoadingMore) return;

  isLoadingMore = true;
  loadingMore.hidden = false; // "Loading more results…"

  // Short pause so the visitor sees that more results are coming.
  setTimeout(function () {
    pagesShown = pagesShown + 1;
    showMoreCards();
    isLoadingMore = false;
    loadingMore.hidden = true;

    // If the bottom of the list is still on screen, this makes the browser
    // check again, so the next group loads too.
    observer.unobserve(resultsLoader);
    observer.observe(resultsLoader);
  }, 700);
}
