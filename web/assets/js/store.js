/**
 * store.js — Persistent study progress, eye-care theme & typography settings,
 * wrong book, bookmarks, personal notes, JSON / Sync-Code backup, and Toast notifications.
 */

const STORAGE_KEY = 'pharm_review_v1';
const SYNC_PREFIX = 'PHARM1:';

const THEME_COLORS = {
  warm: '#F6F2E9',
  sage: '#EBF1EC',
  night: '#141817',
};

const DEFAULT_SETTINGS = {
  theme: 'warm',
  fontSize: 'md',
  lineHeight: 'comfortable',
  quizMode: 'practice',
  autoNextOnCorrect: false,
  autoRemoveWrong: false,
  kpDocked: false,
};

function createDefaultState() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    answers: {},       // { [qId]: { selected, isCorrect, selfGrade, attempts, wrongCount, updatedAt } }
    wrongBook: {},     // { [qId]: { count, lastWrongAt, reason } }
    bookmarks: {},     // { [qId]: timestamp }
    notes: {},         // { [qId]: string }
    readChapters: {},  // { [code]: timestamp }
    lastSession: null, // { route, label, chapterCode, questionId, mode, updatedAt }
  };
}

function safeNormalizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;

  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  base.settings = {
    theme: ['warm', 'sage', 'night'].includes(s.theme) ? s.theme : DEFAULT_SETTINGS.theme,
    fontSize: ['sm', 'md', 'lg', 'xl'].includes(s.fontSize) ? s.fontSize : DEFAULT_SETTINGS.fontSize,
    lineHeight: ['compact', 'comfortable', 'relaxed'].includes(s.lineHeight)
      ? s.lineHeight
      : DEFAULT_SETTINGS.lineHeight,
    quizMode: ['practice', 'study'].includes(s.quizMode) ? s.quizMode : DEFAULT_SETTINGS.quizMode,
    autoNextOnCorrect: Boolean(s.autoNextOnCorrect),
    autoRemoveWrong: Boolean(s.autoRemoveWrong),
    kpDocked: Boolean(s.kpDocked),
  };

  if (raw.answers && typeof raw.answers === 'object') {
    base.answers = { ...raw.answers };
  }
  if (raw.wrongBook && typeof raw.wrongBook === 'object') {
    base.wrongBook = { ...raw.wrongBook };
  }
  if (Array.isArray(raw.bookmarks)) {
    for (const id of raw.bookmarks) {
      if (typeof id === 'string') base.bookmarks[id] = Date.now();
    }
  } else if (raw.bookmarks && typeof raw.bookmarks === 'object') {
    base.bookmarks = { ...raw.bookmarks };
  }
  if (raw.notes && typeof raw.notes === 'object') {
    base.notes = { ...raw.notes };
  }
  if (Array.isArray(raw.readChapters)) {
    for (const code of raw.readChapters) {
      if (typeof code === 'string') base.readChapters[code] = Date.now();
    }
  } else if (raw.readChapters && typeof raw.readChapters === 'object') {
    base.readChapters = { ...raw.readChapters };
  }
  if (raw.lastSession && typeof raw.lastSession === 'object') {
    base.lastSession = { ...raw.lastSession };
  }

  return base;
}

function loadInitialState() {
  try {
    if (typeof localStorage === 'undefined') return createDefaultState();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return safeNormalizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

let state = loadInitialState();
const listeners = new Set();

function applyVisualSettings(settings) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', settings.theme);
  root.setAttribute('data-font-size', settings.fontSize);
  root.setAttribute('data-line-height', settings.lineHeight);

  const metaColor = THEME_COLORS[settings.theme] || THEME_COLORS.warm;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta && document.head) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  if (meta) {
    meta.setAttribute('content', metaColor);
  }
}

function persist() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch (err) {
    console.warn('[store] Failed to save to localStorage:', err);
  }
}

function notify() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (err) {
      console.error('[store] Subscriber error:', err);
    }
  }
}

function normalizeChapterCode(code) {
  if (code === null || code === undefined) return '';
  const s = String(code).trim();
  return /^\d+$/.test(s) ? s.padStart(2, '0') : s;
}

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeUtf8Base64(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// Apply stored theme/typography immediately on module load
applyVisualSettings(state.settings);

export const store = {
  getState() {
    return state;
  },

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  getSettings() {
    return { ...state.settings };
  },

  updateSettings(patch) {
    if (!patch || typeof patch !== 'object') return this.getSettings();
    const merged = safeNormalizeState({ settings: { ...state.settings, ...patch } }).settings;
    state.settings = merged;
    applyVisualSettings(merged);
    persist();
    notify();
    return { ...merged };
  },

  recordAnswer(qId, { selected = null, isCorrect = null, selfGrade = null } = {}) {
    if (!qId) return null;
    const now = Date.now();
    const prev = state.answers[qId] || { attempts: 0, wrongCount: 0 };

    let resolvedCorrect = isCorrect;
    if (selfGrade === 'mastered') {
      resolvedCorrect = true;
    } else if (selfGrade === 'fuzzy' || selfGrade === 'unmastered') {
      resolvedCorrect = false;
    }

    const isWrong = resolvedCorrect === false;
    const entry = {
      selected,
      isCorrect: Boolean(resolvedCorrect),
      selfGrade: selfGrade || null,
      attempts: (prev.attempts || 0) + 1,
      wrongCount: (prev.wrongCount || 0) + (isWrong ? 1 : 0),
      updatedAt: now,
    };

    state.answers[qId] = entry;

    if (isWrong) {
      const prevWrong = state.wrongBook[qId];
      state.wrongBook[qId] = {
        count: (prevWrong?.count || 0) + 1,
        lastWrongAt: now,
        reason: selfGrade || 'wrong',
      };
    } else if (state.settings.autoRemoveWrong && state.wrongBook[qId]) {
      delete state.wrongBook[qId];
    }

    persist();
    notify();
    return entry;
  },

  getAnswer(qId) {
    return qId && state.answers[qId] ? state.answers[qId] : null;
  },

  toggleBookmark(qId) {
    if (!qId) return false;
    let nowBookmarked;
    if (state.bookmarks[qId]) {
      delete state.bookmarks[qId];
      nowBookmarked = false;
    } else {
      state.bookmarks[qId] = Date.now();
      nowBookmarked = true;
    }
    persist();
    notify();
    return nowBookmarked;
  },

  isBookmarked(qId) {
    return Boolean(qId && state.bookmarks[qId]);
  },

  setNote(qId, text) {
    if (!qId) return;
    const trimmed = String(text ?? '').trim();
    if (!trimmed) {
      delete state.notes[qId];
    } else {
      state.notes[qId] = trimmed;
    }
    persist();
    notify();
  },

  getNote(qId) {
    return (qId && state.notes[qId]) || '';
  },

  removeFromWrongBook(qId) {
    if (!qId || !state.wrongBook[qId]) return;
    delete state.wrongBook[qId];
    persist();
    notify();
  },

  clearWrongBookByChapter(code) {
    const padded = normalizeChapterCode(code);
    if (!padded) return 0;
    const prefix = `rev-${padded}-`;
    let removed = 0;
    for (const qId of Object.keys(state.wrongBook)) {
      if (qId.startsWith(prefix)) {
        delete state.wrongBook[qId];
        removed++;
      }
    }
    if (removed > 0) {
      persist();
      notify();
    }
    return removed;
  },

  getWrongIds() {
    return Object.entries(state.wrongBook)
      .sort((a, b) => (b[1]?.lastWrongAt || 0) - (a[1]?.lastWrongAt || 0))
      .map(([id]) => id);
  },

  getWrongEntry(qId) {
    return (qId && state.wrongBook[qId]) || null;
  },

  getBookmarkedIds() {
    return Object.entries(state.bookmarks)
      .sort((a, b) => (b[1] || 0) - (a[1] || 0))
      .map(([id]) => id);
  },

  markChapterRead(code, bool = true) {
    const padded = normalizeChapterCode(code);
    if (!padded) return;
    if (bool) {
      state.readChapters[padded] = Date.now();
    } else {
      delete state.readChapters[padded];
    }
    persist();
    notify();
  },

  isChapterRead(code) {
    const padded = normalizeChapterCode(code);
    return Boolean(padded && state.readChapters[padded]);
  },

  setLastSession(obj) {
    if (!obj || typeof obj !== 'object') {
      state.lastSession = null;
    } else {
      state.lastSession = {
        ...obj,
        updatedAt: Date.now(),
      };
    }
    persist();
    notify();
  },

  getLastSession() {
    return state.lastSession ? { ...state.lastSession } : null;
  },

  getStats(questions = []) {
    const byChapter = {};
    let total = 0;
    let answered = 0;
    let correct = 0;
    let wrong = 0;

    if (Array.isArray(questions) && questions.length > 0) {
      total = questions.length;
      for (const q of questions) {
        const code = normalizeChapterCode(q.code);
        if (!byChapter[code]) {
          byChapter[code] = {
            total: 0,
            answered: 0,
            correct: 0,
            wrong: 0,
            accuracy: 0,
            wrongBookCount: 0,
          };
        }
        const bucket = byChapter[code];
        bucket.total++;
        if (state.wrongBook[q.id]) {
          bucket.wrongBookCount++;
        }
        const ans = state.answers[q.id];
        if (ans) {
          answered++;
          bucket.answered++;
          if (ans.isCorrect) {
            correct++;
            bucket.correct++;
          } else {
            wrong++;
            bucket.wrong++;
          }
        }
      }
      for (const bucket of Object.values(byChapter)) {
        bucket.accuracy = bucket.answered > 0 ? Math.round((bucket.correct / bucket.answered) * 100) : 0;
      }
    } else {
      const entries = Object.values(state.answers);
      answered = entries.length;
      correct = entries.filter((e) => e && e.isCorrect).length;
      wrong = answered - correct;
      total = answered;
    }

    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    return {
      total,
      answered,
      correct,
      wrong,
      accuracy,
      wrongBookCount: Object.keys(state.wrongBook).length,
      bookmarkCount: Object.keys(state.bookmarks).length,
      readChapterCount: Object.keys(state.readChapters).length,
      byChapter,
    };
  },

  exportJson() {
    return JSON.stringify(
      {
        app: 'pharm_review',
        version: 1,
        exportedAt: new Date().toISOString(),
        data: state,
      },
      null,
      2
    );
  },

  importJson(str) {
    if (typeof str !== 'string' || !str.trim()) {
      throw new Error('备份内容为空');
    }
    let parsed;
    try {
      parsed = JSON.parse(str);
    } catch {
      throw new Error('JSON 格式无法解析，请检查文件是否完整');
    }

    const candidate = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!candidate || typeof candidate !== 'object') {
      throw new Error('备份数据结构无效');
    }
    const hasKnownKey =
      'answers' in candidate ||
      'settings' in candidate ||
      'wrongBook' in candidate ||
      'bookmarks' in candidate ||
      'readChapters' in candidate;
    if (!hasKnownKey) {
      throw new Error('不是有效的药理学复习进度备份');
    }

    state = safeNormalizeState(candidate);
    applyVisualSettings(state.settings);
    persist();
    notify();
    return {
      answered: Object.keys(state.answers).length,
      wrong: Object.keys(state.wrongBook).length,
      bookmarks: Object.keys(state.bookmarks).length,
      readChapters: Object.keys(state.readChapters).length,
    };
  },

  exportSyncCode() {
    const compact = JSON.stringify(state);
    return SYNC_PREFIX + encodeUtf8Base64(compact);
  },

  importSyncCode(codeStr) {
    if (typeof codeStr !== 'string' || !codeStr.trim()) {
      throw new Error('请粘贴同步码');
    }
    let cleaned = codeStr.trim().replace(/\s+/g, '');
    if (cleaned.startsWith(SYNC_PREFIX)) {
      cleaned = cleaned.slice(SYNC_PREFIX.length);
    }
    let jsonStr;
    try {
      jsonStr = decodeUtf8Base64(cleaned);
    } catch {
      throw new Error('同步码格式错误或已损坏');
    }
    return this.importJson(jsonStr);
  },

  resetAll() {
    const preservedSettings = { ...state.settings };
    state = createDefaultState();
    state.settings = preservedSettings;
    applyVisualSettings(state.settings);
    persist();
    notify();
  },
};

/**
 * Displays a sleek auto-dismissing toast message in `#toast-root`.
 */
export function showToast(message, type = 'info') {
  if (typeof document === 'undefined' || !message) return;
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }

  // Cap simultaneous toasts to 3
  while (root.children.length >= 3) {
    root.firstElementChild?.remove();
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');
  toast.textContent = String(message);

  const dismiss = () => {
    if (toast.dataset.closing) return;
    toast.dataset.closing = '1';
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 220);
  };

  toast.addEventListener('click', dismiss);
  root.appendChild(toast);

  // Trigger enter transition
  requestAnimationFrame(() => toast.classList.add('is-visible'));
  setTimeout(dismiss, 2600);
}
