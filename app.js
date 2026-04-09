/* ============================================================
   LeadHunter — App Logic
   Apify Google Maps Scraper Integration
   ============================================================ */

'use strict';

// ── State ──────────────────────────────────────────────────
const state = {
  apifyToken: '',
  runId: null,
  allLeads: [],
  filteredLeads: [],
  displayedCount: 0,
  pageSize: 30,
  sortKey: 'rank',
  currentRunAborted: false,
  totalLeadsGenerated: 0,
};

// ── Apify Actor ID for Google Maps Scraper ─────────────────
const ACTOR_ID = 'compass~crawler-google-places';

// ── Initialization ─────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  loadSavedToken();
  loadStats();
  setupSettingsPanel();
  loadHistory();
});

// ── Token Management ───────────────────────────────────────
function loadSavedToken() {
  const saved = localStorage.getItem('leadhunter_token');
  if (saved) {
    state.apifyToken = saved;
    document.getElementById('apify-token').value = saved;
    document.getElementById('api-status-stat').className = 'stat-number api-status-dot connected';
    document.getElementById('api-status-stat').title = 'API token configured';
  }
}

function loadStats() {
  const total = parseInt(localStorage.getItem('leadhunter_total') || '0');
  state.totalLeadsGenerated = total;
  document.getElementById('total-leads-stat').textContent = total.toLocaleString();

  const lastRun = localStorage.getItem('leadhunter_lastrun');
  if (lastRun) {
    const date = new Date(lastRun);
    const now = new Date();
    const diffMs = now - date;
    const diffH = Math.floor(diffMs / 3600000);
    const diffD = Math.floor(diffH / 24);
    if (diffD > 0) document.getElementById('last-run-stat').textContent = `${diffD}d ago`;
    else if (diffH > 0) document.getElementById('last-run-stat').textContent = `${diffH}h ago`;
    else document.getElementById('last-run-stat').textContent = 'Just now';
  }
}

function saveToken() {
  const token = document.getElementById('apify-token').value.trim();
  if (!token) { showToast('Please enter an API token', 'error'); return; }
  if (!token.startsWith('apify_api_') && !token.startsWith('eyJ')) {
    showToast('Token format looks incorrect. Check your Apify dashboard.', 'error');
    return;
  }
  state.apifyToken = token;
  localStorage.setItem('leadhunter_token', token);
  document.getElementById('api-status-stat').className = 'stat-number api-status-dot connected';
  showToast('API token saved successfully! ✓', 'success');
  toggleSettings(false);
}

document.getElementById('save-token-btn').addEventListener('click', saveToken);

document.getElementById('toggle-token-visibility').addEventListener('click', () => {
  const input = document.getElementById('apify-token');
  const icon = document.getElementById('eye-icon');
  if (input.type === 'password') {
    input.type = 'text';
    icon.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>';
  } else {
    input.type = 'password';
    icon.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  }
});

// ── Settings Panel ─────────────────────────────────────────
function setupSettingsPanel() {
  document.getElementById('settings-toggle-btn').addEventListener('click', () => toggleSettings());
  document.getElementById('close-settings-btn').addEventListener('click', () => toggleSettings(false));
}

function toggleSettings(force = undefined) {
  const panel = document.getElementById('settings-panel');
  const shouldShow = force !== undefined ? force : !panel.classList.contains('visible');
  panel.classList.toggle('visible', shouldShow);
}

// ── Main Generate Flow ─────────────────────────────────────
async function generateLeads() {
  // Validate
  if (!state.apifyToken) {
    showToast('Please configure your Apify API token first', 'error');
    toggleSettings(true);
    return;
  }
  const query = document.getElementById('search-query').value.trim();
  const location = document.getElementById('location').value.trim();
  if (!query) { showToast('Please enter a business type to search for', 'error'); return; }
  if (!location) { showToast('Please enter a location', 'error'); return; }

  const maxResults = parseInt(document.getElementById('max-results').value);
  const minRating = parseFloat(document.getElementById('min-rating').value);
  const skipClosed = document.getElementById('skip-closed').checked;
  const requirePhone = document.getElementById('has-phone').checked;
  const requireWebsite = document.getElementById('has-website').checked;

  // Reset state
  state.currentRunAborted = false;
  state.allLeads = [];
  state.filteredLeads = [];
  state.displayedCount = 0;
  state.runId = null;

  // UI transitions
  document.getElementById('generate-btn').disabled = true;
  document.getElementById('results-section').style.display = 'none';
  showStatus();

  try {
    // Step 1: Start Actor run
    setStep(1, 'active');
    updateStatus('Starting Google Maps Scraper', 'Connecting to Apify platform...');
    setProgress(10);

    const runInfo = await startActorRun(query, location, maxResults);
    if (state.currentRunAborted) return;

    state.runId = runInfo.id;
    setStep(1, 'done');
    setStep(2, 'active');
    updateStatus('Searching Google Maps', `Scanning ${location} for "${query}"...`);
    setProgress(25);

    // Step 2+3: Poll for run completion
    const result = await pollRunUntilFinished(runInfo.id);
    if (state.currentRunAborted) return;

    setStep(2, 'done');
    setStep(3, 'active');
    updateStatus('Extracting Data', 'Scraping business details, contacts & ratings...');
    setProgress(70);

    // Step 4: Fetch results
    await new Promise(r => setTimeout(r, 800)); // brief pause for UX
    setStep(3, 'done');
    setStep(4, 'active');
    updateStatus('Processing Results', 'Filtering and organizing your leads...');
    setProgress(85);

    const rawLeads = await fetchDatasetItems(result.defaultDatasetId);
    if (state.currentRunAborted) return;

    // Filter by rating & other criteria
    let leads = filterLeadsData(rawLeads, minRating, skipClosed, requirePhone, requireWebsite);

    setProgress(100);
    setStep(4, 'done');
    await new Promise(r => setTimeout(r, 500));

    // Update stats
    state.totalLeadsGenerated += leads.length;
    localStorage.setItem('leadhunter_total', state.totalLeadsGenerated);
    localStorage.setItem('leadhunter_lastrun', new Date().toISOString());
    document.getElementById('total-leads-stat').textContent = state.totalLeadsGenerated.toLocaleString();
    loadStats();

    // Show results
    state.allLeads = leads;
    state.filteredLeads = [...leads];
    hideStatus();
    renderResults(query, location);
    saveRunToHistory(query, location, leads);
    showToast(`✨ Found ${leads.length} leads!`, 'success');

  } catch (err) {
    if (state.currentRunAborted) return;
    console.error('Lead generation error:', err);
    hideStatus();
    showToast(err.message || 'Something went wrong. Check your API token and try again.', 'error');
    document.getElementById('generate-btn').disabled = false;
  }
}

// ── Apify API Calls ────────────────────────────────────────
async function startActorRun(searchTerm, location, maxResults) {
  const input = {
    searchStringsArray: [searchTerm],
    locationQuery: location,
    maxCrawledPlacesPerSearch: maxResults,
    language: 'en',
    maxImages: 0,
    maxReviews: 0,
    scrapeDirectories: false,
    scrapePlaceDetailPage: true,
    scrapeReviewerInfo: false,
    includeHistogram: false,
    includeOpeningHours: true,
    includePeopleAlsoSearch: false,
  };

  const res = await apifyFetch(
    `https://api.apify.com/v2/acts/${encodeURIComponent(ACTOR_ID)}/runs`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to start actor (HTTP ${res.status}). Check your API token.`);
  }
  const data = await res.json();
  return data.data;
}

async function pollRunUntilFinished(runId) {
  const maxAttempts = 180; // 9 minutes max
  const pollInterval = 3000;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (state.currentRunAborted) throw new Error('Cancelled');
    await new Promise(r => setTimeout(r, pollInterval));

    const res = await apifyFetch(`https://api.apify.com/v2/actor-runs/${runId}`);
    if (!res.ok) continue;

    const data = await res.json();
    const run = data.data;
    const status = run.status;

    // Update progress based on estimated time
    const elapsed = attempt * 3;
    const pct = Math.min(25 + Math.floor(elapsed / 2), 68);
    setProgress(pct);

    if (status === 'SUCCEEDED') return run;
    if (status === 'FAILED' || status === 'ABORTED' || status === 'TIMED-OUT') {
      throw new Error(`Actor run ${status.toLowerCase()}. Try reducing the number of results or check your Apify usage.`);
    }
    // RUNNING or READY — keep polling
  }
  throw new Error('Run timed out. Try with fewer results.');
}

async function fetchDatasetItems(datasetId) {
  const res = await apifyFetch(
    `https://api.apify.com/v2/datasets/${datasetId}/items?clean=true&format=json`
  );
  if (!res.ok) throw new Error('Failed to fetch results from Apify dataset');
  return await res.json();
}

// ── Apify fetch wrapper ────────────────────────────────────
async function apifyFetch(url, options = {}) {
  const headers = {
    'Authorization': `Bearer ${state.apifyToken}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  return fetch(url, { ...options, headers });
}

// ── Data Filtering ─────────────────────────────────────────
function filterLeadsData(rawLeads, minRating, skipClosed, requirePhone = false, requireWebsite = false) {
  return rawLeads.filter(lead => {
    if (skipClosed && lead.permanentlyClosed) return false;
    if (minRating > 0 && (lead.totalScore || 0) < minRating) return false;
    if (requirePhone && !lead.phone) return false;
    if (requireWebsite && !lead.website) return false;
    return true;
  });
}

// ── Render Results ─────────────────────────────────────────
function renderResults(query, location) {
  const section = document.getElementById('results-section');
  section.style.display = 'block';
  document.getElementById('generate-btn').disabled = false;

  const leads = state.filteredLeads;
  document.getElementById('results-count-badge').textContent = leads.length;
  document.getElementById('results-subtitle').textContent =
    `"${query}" in ${location} — generated ${new Date().toLocaleString()}`;

  // Stats
  const withPhone = leads.filter(l => l.phone).length;
  const withWebsite = leads.filter(l => l.website).length;
  const avgRating = leads.length > 0
    ? (leads.reduce((s, l) => s + (l.totalScore || 0), 0) / leads.length).toFixed(1)
    : '—';

  document.getElementById('r-stat-total').textContent = leads.length;
  document.getElementById('r-stat-phone').textContent = withPhone;
  document.getElementById('r-stat-website').textContent = withWebsite;
  document.getElementById('r-stat-rating').textContent = avgRating;

  // Render grid
  state.displayedCount = 0;
  renderLeadsGrid(true);
}

function renderLeadsGrid(reset = false) {
  const grid = document.getElementById('leads-grid');
  if (reset) grid.innerHTML = '';

  const leads = state.filteredLeads;
  const from = state.displayedCount;
  const to = Math.min(from + state.pageSize, leads.length);

  if (leads.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <div class="empty-state-icon">🔍</div>
        <div class="empty-state-title">No leads match your filters</div>
        <div class="empty-state-desc">Try adjusting your search query, location, or filter criteria.</div>
      </div>`;
    document.getElementById('load-more-wrapper').style.display = 'none';
    return;
  }

  for (let i = from; i < to; i++) {
    const lead = leads[i];
    const card = buildLeadCard(lead, i);
    grid.appendChild(card);
  }
  state.displayedCount = to;

  const hasMore = to < leads.length;
  document.getElementById('load-more-wrapper').style.display = hasMore ? 'block' : 'none';
  if (hasMore) {
    document.getElementById('load-more-btn').textContent =
      `Load More (${leads.length - to} remaining)`;
  }
}

function buildLeadCard(lead, index) {
  const card = document.createElement('div');
  card.className = 'lead-card';
  card.style.animationDelay = `${(index % state.pageSize) * 0.04}s`;
  card.dataset.index = index;
  card.addEventListener('click', () => openModal(lead));

  const stars = ratingToStars(lead.totalScore);
  const emoji = getCategoryEmoji(lead.categoryName);
  const isClosed = lead.permanentlyClosed || lead.temporarilyClosed;

  card.innerHTML = `
    <div class="card-top">
      <div class="card-icon">${emoji}</div>
      <div class="card-title-wrap">
        <div class="card-name">${escHtml(lead.title || 'Unknown Business')}</div>
        <span class="card-category">${escHtml(lead.categoryName || 'Business')}</span>
      </div>
      ${lead.totalScore ? `
      <div class="card-rating">
        <span class="rating-score">${lead.totalScore}</span>
        <span class="rating-stars">${stars}</span>
        <span class="rating-count">${(lead.reviewsCount || 0).toLocaleString()} reviews</span>
      </div>` : ''}
    </div>
    <div class="card-info">
      ${lead.address ? `
      <div class="info-row">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
        <span class="info-text">${escHtml(lead.address)}</span>
      </div>` : ''}
      ${lead.phone ? `
      <div class="info-row">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
        <a href="tel:${lead.phone}" class="info-link" onclick="event.stopPropagation()">${escHtml(lead.phone)}</a>
      </div>` : ''}
      ${lead.website ? `
      <div class="info-row">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
        <a href="${lead.website}" target="_blank" class="info-link" onclick="event.stopPropagation()">${formatWebsite(lead.website)}</a>
      </div>` : ''}
    </div>
    <div class="card-tags">
      ${lead.phone ? '<span class="tag tag-phone">📞 Has Phone</span>' : ''}
      ${lead.website ? '<span class="tag tag-web">🌐 Has Website</span>' : ''}
      ${isClosed ? '<span class="tag tag-closed">Closed</span>' : ''}
    </div>`;

  return card;
}

// ── Modal ──────────────────────────────────────────────────
function openModal(lead) {
  const overlay = document.getElementById('modal-overlay');
  const content = document.getElementById('modal-content');
  const stars = ratingToStars(lead.totalScore);

  const hoursHtml = lead.openingHours?.length > 0 ? `
    <div class="modal-section">
      <div class="modal-section-title">Opening Hours</div>
      <div class="modal-hours">
        ${lead.openingHours.map(h => `
          <div class="hour-row">
            <span class="hour-day">${h.day}</span>
            <span class="hour-time">${h.hours}</span>
          </div>`).join('')}
      </div>
    </div>` : '';

  content.innerHTML = `
    <div class="modal-biz-header">
      <div class="modal-biz-name">${escHtml(lead.title || 'Unknown Business')}</div>
      <div class="modal-biz-cat">${escHtml(lead.categoryName || 'Business')}</div>
      ${lead.totalScore ? `
      <div class="modal-rating-row">
        <span class="modal-score">${lead.totalScore}</span>
        <span class="modal-stars">${stars}</span>
        <span class="modal-reviews">${(lead.reviewsCount || 0).toLocaleString()} reviews</span>
      </div>` : ''}
    </div>

    <div class="modal-section">
      <div class="modal-section-title">Contact Information</div>
      ${lead.address ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">Address</span>
        <span class="modal-detail-value">${escHtml(lead.address)}</span>
      </div>` : ''}
      ${lead.phone ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">Phone</span>
        <a href="tel:${lead.phone}" class="modal-detail-link">${escHtml(lead.phone)}</a>
      </div>` : ''}
      ${lead.website ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">Website</span>
        <a href="${lead.website}" target="_blank" class="modal-detail-link">${escHtml(lead.website)}</a>
      </div>` : ''}
      ${lead.city ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">City</span>
        <span class="modal-detail-value">${escHtml([lead.city, lead.state, lead.countryCode].filter(Boolean).join(', '))}</span>
      </div>` : ''}
    </div>

    <div class="modal-section">
      <div class="modal-section-title">Business Details</div>
      ${lead.price ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">Price Range</span>
        <span class="modal-detail-value">${escHtml(lead.price)}</span>
      </div>` : ''}
      <div class="modal-detail-row">
        <span class="modal-detail-label">Status</span>
        <span class="modal-detail-value">${lead.permanentlyClosed ? '🔴 Permanently Closed' : lead.temporarilyClosed ? '🟡 Temporarily Closed' : '🟢 Open'}</span>
      </div>
      ${lead.placeId ? `
      <div class="modal-detail-row">
        <span class="modal-detail-label">Google Maps</span>
        <a href="${lead.url || `https://www.google.com/maps/place/?q=place_id:${lead.placeId}`}" target="_blank" class="modal-detail-link">View on Google Maps ↗</a>
      </div>` : ''}
    </div>

    ${hoursHtml}

    <div style="display:flex;gap:8px;margin-top:16px;">
      ${lead.phone ? `<a href="tel:${lead.phone}" class="btn-primary btn-sm" style="text-decoration:none">📞 Call</a>` : ''}
      ${lead.website ? `<a href="${lead.website}" target="_blank" class="btn-secondary" style="text-decoration:none">🌐 Visit Website</a>` : ''}
    </div>`;

  overlay.classList.add('visible');
}

function closeModal(event) {
  if (event && event.target !== document.getElementById('modal-overlay') && !event.target.closest('.modal-close')) return;
  document.getElementById('modal-overlay').classList.remove('visible');
}

// ── Filter & Sort ──────────────────────────────────────────
function filterLeads() {
  const query = document.getElementById('filter-input').value.toLowerCase();
  state.filteredLeads = state.allLeads.filter(lead => {
    if (!query) return true;
    return (
      (lead.title || '').toLowerCase().includes(query) ||
      (lead.address || '').toLowerCase().includes(query) ||
      (lead.phone || '').toLowerCase().includes(query) ||
      (lead.website || '').toLowerCase().includes(query) ||
      (lead.categoryName || '').toLowerCase().includes(query)
    );
  });
  applySortToFiltered();
  state.displayedCount = 0;
  renderLeadsGrid(true);
  document.getElementById('results-count-badge').textContent = state.filteredLeads.length;
}

function sortLeads(key) {
  state.sortKey = key;
  document.querySelectorAll('.sort-btn').forEach(b => b.classList.toggle('active', b.dataset.sort === key));
  applySortToFiltered();
  state.displayedCount = 0;
  renderLeadsGrid(true);
}

function applySortToFiltered() {
  const key = state.sortKey;
  state.filteredLeads.sort((a, b) => {
    if (key === 'rating') return (b.totalScore || 0) - (a.totalScore || 0);
    if (key === 'reviews') return (b.reviewsCount || 0) - (a.reviewsCount || 0);
    if (key === 'name') return (a.title || '').localeCompare(b.title || '');
    return (a.rank || 0) - (b.rank || 0); // rank / relevance
  });
}

function loadMore() { renderLeadsGrid(false); }

// ── History ────────────────────────────────────────────────
const HISTORY_KEY = 'leadhunter_history';
const HISTORY_MAX = 20;

function loadHistory() {
  renderHistory();
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch { return []; }
}

function saveRunToHistory(query, location, leads) {
  const history = getHistory();
  const entry = {
    id: Date.now(),
    query,
    location,
    leadCount: leads.length,
    timestamp: new Date().toISOString(),
    leads,
  };
  history.unshift(entry); // newest first
  if (history.length > HISTORY_MAX) history.length = HISTORY_MAX;
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  renderHistory();
}

function deleteHistoryRun(id, event) {
  event.stopPropagation();
  const history = getHistory().filter(e => e.id !== id);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  renderHistory();
  showToast('Run removed from history', 'info');
}

function clearHistory() {
  if (!confirm('Clear all history? This cannot be undone.')) return;
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
  showToast('History cleared', 'info');
}

function toggleHistory() {
  document.getElementById('history-section').classList.toggle('expanded');
}

function loadHistoryRun(entry) {
  state.allLeads = entry.leads;
  state.filteredLeads = [...entry.leads];
  state.displayedCount = 0;
  document.getElementById('search-query').value = entry.query;
  document.getElementById('location').value = entry.location;
  renderResults(entry.query, entry.location);
  showToast(`📂 Loaded "${entry.query}" — ${entry.leads.length} leads`, 'success');
  window.scrollTo({ top: document.getElementById('results-section').offsetTop - 80, behavior: 'smooth' });
}

function renderHistory() {
  const history = getHistory();
  const list = document.getElementById('history-list');
  const badge = document.getElementById('history-count-badge');
  const footer = document.getElementById('history-footer');

  badge.textContent = history.length;
  footer.style.display = history.length > 0 ? 'flex' : 'none';

  if (history.length === 0) {
    list.innerHTML = `
      <div class="history-empty">
        <div class="history-empty-icon">📭</div>
        No runs yet — generate leads to build your history
      </div>`;
    return;
  }

  list.innerHTML = history.map(entry => {
    const date = new Date(entry.timestamp);
    const timeAgo = formatTimeAgo(date);
    const emoji = getCategoryEmoji(entry.query);
    return `
      <div class="history-run" onclick="loadHistoryRun(${JSON.stringify(entry).replace(/"/g, '&quot;')})">
        <div class="history-run-left">
          <div class="history-run-emoji">${emoji}</div>
          <div class="history-run-info">
            <div class="history-run-query">${escHtml(entry.query)}</div>
            <div class="history-run-meta">
              <span class="history-chip chip-location">📍 ${escHtml(entry.location)}</span>
              <span class="history-chip chip-count">✅ ${entry.leadCount} leads</span>
              <span class="history-chip chip-time">🕑 ${timeAgo}</span>
            </div>
          </div>
        </div>
        <div class="history-run-actions">
          <button class="btn-history-load" onclick="event.stopPropagation(); loadHistoryRun(${JSON.stringify(entry).replace(/"/g, '&quot;')})">Load Results</button>
          <button class="btn-history-delete" onclick="deleteHistoryRun(${entry.id}, event)" title="Remove">✕</button>
        </div>
      </div>`;
  }).join('');
}

function formatTimeAgo(date) {
  const diffMs = Date.now() - date.getTime();
  const diffM = Math.floor(diffMs / 60000);
  const diffH = Math.floor(diffM / 60);
  const diffD = Math.floor(diffH / 24);
  if (diffD > 0) return `${diffD}d ago`;
  if (diffH > 0) return `${diffH}h ago`;
  if (diffM > 0) return `${diffM}m ago`;
  return 'Just now';
}

function newSearch() {
  document.getElementById('results-section').style.display = 'none';
  document.getElementById('generate-btn').disabled = false;
  document.getElementById('filter-input').value = '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ── Cancel Run ─────────────────────────────────────────────
async function cancelRun() {
  state.currentRunAborted = true;
  if (state.runId) {
    try {
      await apifyFetch(`https://api.apify.com/v2/actor-runs/${state.runId}/abort`, { method: 'POST' });
    } catch (e) { /* ignore */ }
  }
  hideStatus();
  document.getElementById('generate-btn').disabled = false;
  showToast('Run cancelled', 'info');
}

// ── Status UI ──────────────────────────────────────────────
function showStatus() {
  const section = document.getElementById('status-section');
  section.style.display = 'block';
  ['step-1','step-2','step-3','step-4'].forEach(id => {
    const el = document.getElementById(id);
    el.classList.remove('active', 'done');
  });
  setProgress(0);
}

function hideStatus() {
  document.getElementById('status-section').style.display = 'none';
}

function updateStatus(title, subtitle) {
  document.getElementById('status-title').textContent = title;
  document.getElementById('status-subtitle').textContent = subtitle;
}

function setStep(num, state) {
  const el = document.getElementById(`step-${num}`);
  el.classList.remove('active', 'done');
  if (state === 'active') el.classList.add('active');
  if (state === 'done') el.classList.add('done');
}

function setProgress(pct) {
  document.getElementById('progress-fill').style.width = `${pct}%`;
}

// ── Export ─────────────────────────────────────────────────
function exportCSV() {
  const leads = state.filteredLeads;
  if (leads.length === 0) { showToast('No leads to export', 'error'); return; }

  const cols = ['Name', 'Category', 'Address', 'City', 'State', 'Country', 'Phone', 'Website', 'Rating', 'ReviewCount', 'Status', 'GoogleMapsURL'];
  const rows = [cols.join(',')];
  leads.forEach(l => {
    rows.push([
      csvEscape(l.title),
      csvEscape(l.categoryName),
      csvEscape(l.address),
      csvEscape(l.city),
      csvEscape(l.state),
      csvEscape(l.countryCode),
      csvEscape(l.phone),
      csvEscape(l.website),
      l.totalScore || '',
      l.reviewsCount || '',
      l.permanentlyClosed ? 'Closed' : 'Active',
      csvEscape(l.url),
    ].join(','));
  });

  downloadFile(rows.join('\n'), `leads_${slugify(document.getElementById('search-query').value)}_${Date.now()}.csv`, 'text/csv');
  showToast(`Exported ${leads.length} leads as CSV`, 'success');
}

function exportJSON() {
  const leads = state.filteredLeads;
  if (leads.length === 0) { showToast('No leads to export', 'error'); return; }
  const json = JSON.stringify(leads, null, 2);
  downloadFile(json, `leads_${slugify(document.getElementById('search-query').value)}_${Date.now()}.json`, 'application/json');
  showToast(`Exported ${leads.length} leads as JSON`, 'success');
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Toast ──────────────────────────────────────────────────
function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span class="toast-icon">${icons[type]}</span><span class="toast-msg">${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => { toast.style.opacity = '0'; toast.style.transform = 'translateX(20px)'; toast.style.transition = '0.3s ease'; setTimeout(() => toast.remove(), 300); }, 3500);
}

// ── Helpers ────────────────────────────────────────────────
function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function csvEscape(val) {
  if (!val) return '';
  return `"${String(val).replace(/"/g, '""')}"`;
}

function slugify(str) {
  return (str || 'leads').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
}

function formatWebsite(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch { return url.slice(0, 35); }
}

function ratingToStars(score) {
  if (!score) return '';
  const full = Math.floor(score);
  const half = score - full >= 0.5 ? 1 : 0;
  const empty = 5 - full - half;
  return '⭐'.repeat(full) + (half ? '✨' : '') + '☆'.repeat(empty);
}

function getCategoryEmoji(category) {
  if (!category) return '🏢';
  const cat = category.toLowerCase();
  if (cat.includes('restaurant') || cat.includes('food') || cat.includes('cafe') || cat.includes('bar') || cat.includes('pizza') || cat.includes('sushi')) return '🍽️';
  if (cat.includes('dentist') || cat.includes('dental') || cat.includes('orthodont')) return '🦷';
  if (cat.includes('doctor') || cat.includes('medical') || cat.includes('clinic') || cat.includes('hospital')) return '🏥';
  if (cat.includes('lawyer') || cat.includes('attorney') || cat.includes('legal')) return '⚖️';
  if (cat.includes('gym') || cat.includes('fitness') || cat.includes('yoga') || cat.includes('pilates')) return '💪';
  if (cat.includes('hotel') || cat.includes('motel') || cat.includes('inn') || cat.includes('resort')) return '🏨';
  if (cat.includes('beauty') || cat.includes('salon') || cat.includes('spa') || cat.includes('nail')) return '💅';
  if (cat.includes('real estate') || cat.includes('realtor') || cat.includes('property')) return '🏠';
  if (cat.includes('car') || cat.includes('auto') || cat.includes('tyre') || cat.includes('tire')) return '🚗';
  if (cat.includes('school') || cat.includes('university') || cat.includes('college') || cat.includes('tutor')) return '🎓';
  if (cat.includes('plumb')) return '🔧';
  if (cat.includes('electric')) return '⚡';
  if (cat.includes('roofing') || cat.includes('roof')) return '🏗️';
  if (cat.includes('landscap') || cat.includes('garden')) return '🌿';
  if (cat.includes('photo') || cat.includes('studio')) return '📸';
  if (cat.includes('tech') || cat.includes('software') || cat.includes('it service') || cat.includes('computer')) return '💻';
  if (cat.includes('market') || cat.includes('grocery') || cat.includes('supermarket')) return '🛒';
  if (cat.includes('pet') || cat.includes('vet') || cat.includes('veterinar')) return '🐾';
  if (cat.includes('travel') || cat.includes('tour')) return '✈️';
  if (cat.includes('insurance')) return '🛡️';
  if (cat.includes('accounting') || cat.includes('financial') || cat.includes('tax')) return '💼';
  return '🏢';
}
