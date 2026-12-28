/**
 * app.js — SPA Hash Router, Navigation Sync, Topbar/Sidebar Wiring,
 * Global Shortcuts, and Offline Service Worker Registration.
 * NOTE: Strictly excludes any mock exam routes or functionality.
 */

import { loadManifest } from './data.js';
import { store, showToast } from './store.js';
import { floatingKP } from './components/floating-kp.js';
import { searchModal } from './components/search-modal.js';
import { settingsDrawer } from './components/settings-drawer.js';

import { renderHome } from './views/home.js';
import { renderChapters } from './views/chapters.js';
import { renderQuiz } from './views/quiz.js';
import { renderCompendiums } from './views/compendiums.js';
import { renderNotebook } from './views/notebook.js';

const THEME_ORDER = ['warm', 'sage', 'night'];
const THEME_NAMES = {
  warm: '暖纸宣白',
  sage: '豆沙护眼绿',
  night: '墨玉暗夜',
};

let currentCleanup = null;
let currentOnBack = null;
let pendingQuizConfig = null;
let routeSeq = 0;

function normalizeHash(hash) {
  if (!hash) return '#/home';
  const s = String(hash).trim();
  if (s.startsWith('#/')) return s;
  if (s.startsWith('#')) return `#/${s.slice(1).replace(/^\/+/, '')}`;
  if (s.startsWith('/')) return `#${s}`;
  return `#/${s}`;
}

function parseRoute(rawHash) {
  const cleaned = normalizeHash(rawHash).slice(1); // strip '#'
  const qIdx = cleaned.indexOf('?');
  const pathPart = qIdx >= 0 ? cleaned.slice(0, qIdx) : cleaned;
  const queryPart = qIdx >= 0 ? cleaned.slice(qIdx + 1) : '';

  const segments = pathPart.split('/').filter(Boolean);
  const section = segments[0] || 'home';
  const sub = segments[1] ? decodeURIComponent(segments[1]) : null;

  const query = {};
  if (queryPart) {
    const usp = new URLSearchParams(queryPart);
    for (const [k, v] of usp.entries()) {
      query[k] = v;
    }
  }

  // Allowed sections only (no mock exams!)
  const validSections = new Set(['home', 'chapters', 'quiz', 'compendiums', 'notebook']);
  const navKey = validSections.has(section) ? section : 'home';

  const params = { ...query, query };
  if (navKey === 'chapters' && sub) params.code = sub.padStart(2, '0');
  if (navKey === 'compendiums' && sub) params.tab = sub;
  if (navKey === 'notebook' && sub) params.tab = sub;

  return { navKey, sub, params };
}

function setTopbar({ title = '药理学复习', meta = '', showBack = false, onBack = null } = {}) {
  const titleEl = document.getElementById('topbar-title');
  const metaEl = document.getElementById('topbar-meta');
  const backBtn = document.getElementById('topbar-back');

  if (titleEl) titleEl.textContent = title;
  if (metaEl) {
    metaEl.textContent = meta || '';
    metaEl.hidden = !meta;
  }
  currentOnBack = typeof onBack === 'function' ? onBack : null;
  if (backBtn) {
    backBtn.hidden = !showBack;
  }
}

function syncActiveNav(navKey) {
  const selectors = ['#app-sidebar [data-nav]', '#app-bottom-nav [data-nav]'];
  for (const sel of selectors) {
    document.querySelectorAll(sel).forEach((el) => {
      const isActive = el.getAttribute('data-nav') === navKey;
      el.classList.toggle('is-active', isActive);
      if (isActive) {
        el.setAttribute('aria-current', 'page');
      } else {
        el.removeAttribute('aria-current');
      }
    });
  }
}

function updateWrongBadges() {
  const count = store.getWrongIds().length;
  const label = count > 99 ? '99+' : count > 0 ? String(count) : '';
  for (const id of ['nav-wrong-badge', 'sidebar-wrong-badge']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = label;
    el.hidden = count === 0;
  }
}

function cycleTheme() {
  const cur = store.getSettings().theme;
  const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
  store.updateSettings({ theme: next });
  showToast(`护眼主题已切换：${THEME_NAMES[next]}`, 'info');
}

const ctx = {
  navigate(hash) {
    const target = normalizeHash(hash);
    if (window.location.hash === target) {
      // Force route re-render if navigating explicitly to the same route (e.g. reset quiz setup)
      handleRouteChange();
    } else {
      window.location.hash = target;
    }
  },

  launchQuiz(config = {}) {
    pendingQuizConfig = config && typeof config === 'object' ? { ...config } : {};
    const target = '#/quiz';
    if (window.location.hash === target) {
      handleRouteChange();
    } else {
      window.location.hash = target;
    }
  },

  getQuizLaunchConfig() {
    const cfg = pendingQuizConfig;
    pendingQuizConfig = null;
    return cfg;
  },

  setTopbar,
  floatingKP,

  openSearch() {
    searchModal.open();
  },

  openSettings() {
    settingsDrawer.open();
  },
};

const VIEW_RENDERERS = {
  home: renderHome,
  chapters: renderChapters,
  quiz: renderQuiz,
  compendiums: renderCompendiums,
  notebook: renderNotebook,
};

async function handleRouteChange() {
  const seq = ++routeSeq;
  const main = document.getElementById('app-main');
  if (!main) return;

  // Cleanup previous view
  if (typeof currentCleanup === 'function') {
    try {
      currentCleanup();
    } catch (err) {
      console.error('[app] View cleanup error:', err);
    }
    currentCleanup = null;
  }

  const { navKey, params } = parseRoute(window.location.hash);

  // If user navigated away from quiz, drop any unconsumed launch config
  if (navKey !== 'quiz') {
    pendingQuizConfig = null;
  }

  syncActiveNav(navKey);

  // Scroll workspace back to top on route switch
  window.scrollTo({ top: 0, behavior: 'instant' });
  main.scrollTop = 0;

  const renderer = VIEW_RENDERERS[navKey] || renderHome;
  try {
    const maybeCleanup = await renderer(main, params, ctx);
    if (seq !== routeSeq) {
      if (typeof maybeCleanup === 'function') maybeCleanup();
      return;
    }
    currentCleanup = typeof maybeCleanup === 'function' ? maybeCleanup : null;
  } catch (err) {
    console.error(`[app] Failed to render route "${navKey}":`, err);
    if (seq === routeSeq) {
      main.innerHTML = `
        <div class="view-error">
          <h3>页面载入遇到一点问题</h3>
          <p>${String(err?.message || '请刷新重试')}</p>
          <button type="button" class="btn btn-primary" onclick="location.hash='#/home'">返回首页</button>
        </div>
      `;
    }
  }
}

function wireShellControls() {
  // Search buttons
  for (const id of ['btn-open-search', 'btn-topbar-search']) {
    document.getElementById(id)?.addEventListener('click', () => searchModal.open());
  }

  // Quick theme cycle buttons
  for (const id of ['btn-quick-theme', 'btn-topbar-theme']) {
    document.getElementById(id)?.addEventListener('click', () => cycleTheme());
  }

  // Settings drawer buttons
  for (const id of ['btn-open-settings', 'btn-topbar-settings']) {
    document.getElementById(id)?.addEventListener('click', () => settingsDrawer.open());
  }

  // Topbar back button
  document.getElementById('topbar-back')?.addEventListener('click', () => {
    if (typeof currentOnBack === 'function') {
      currentOnBack();
    } else if (window.history.length > 1) {
      window.history.back();
    } else {
      ctx.navigate('#/home');
    }
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (searchModal.isOpen()) searchModal.close();
      else searchModal.open();
      return;
    }

    if (e.key === 'Escape') {
      if (searchModal.isOpen()) {
        e.preventDefault();
        searchModal.close();
      } else if (settingsDrawer.isOpen()) {
        e.preventDefault();
        settingsDrawer.close();
      } else if (floatingKP.isOpen()) {
        e.preventDefault();
        floatingKP.close();
      }
    }
  });
}

function registerServiceWorker() {
  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[app] SW registration skipped:', err?.message || err);
    });
  }
}

async function bootstrap() {
  // Initialize global components
  floatingKP.init({ navigate: ctx.navigate });
  searchModal.init(ctx);
  settingsDrawer.init(ctx);

  wireShellControls();
  updateWrongBadges();
  store.subscribe(() => updateWrongBadges());

  // Warm manifest cache before first view renders so getChapterMeta() is instant
  try {
    await loadManifest();
  } catch (err) {
    console.warn('[app] Initial manifest preload warning:', err);
  }

  if (!window.location.hash || window.location.hash === '#') {
    window.location.replace('#/home');
  }

  window.addEventListener('hashchange', handleRouteChange);
  await handleRouteChange();

  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
