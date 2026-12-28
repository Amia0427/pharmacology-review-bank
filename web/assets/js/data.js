/**
 * data.js — Unified async data fetcher with in-memory promise caching and
 * fast lookup helpers for manifest, guides, questions, textbook KPs, and compendiums.
 * NOTE: Strictly excludes any mock exam data.
 */

const BASE = './data';

const promiseCache = new Map();
let manifestData = null;
let chapterMetaByCode = null;
let questionsData = null;
let questionByIdMap = null;

function normalizeCode(code) {
  if (code === null || code === undefined) return '';
  const s = String(code).trim();
  if (/^\d+$/.test(s)) return s.padStart(2, '0');
  return s;
}

function fetchJsonCached(key, filename, onLoaded) {
  if (promiseCache.has(key)) {
    return promiseCache.get(key);
  }
  const p = fetch(`${BASE}/${filename}`, { cache: 'default' })
    .then((res) => {
      if (!res.ok) {
        throw new Error(`加载数据失败 (${filename}): HTTP ${res.status}`);
      }
      return res.json();
    })
    .then((data) => {
      if (onLoaded) onLoaded(data);
      return data;
    })
    .catch((err) => {
      // Allow subsequent retries if a transient offline/network error occurred
      promiseCache.delete(key);
      throw err;
    });

  promiseCache.set(key, p);
  return p;
}

export function loadManifest() {
  return fetchJsonCached('manifest', 'manifest.json', (data) => {
    manifestData = data;
    chapterMetaByCode = new Map();
    if (data && Array.isArray(data.chapters)) {
      for (const ch of data.chapters) {
        chapterMetaByCode.set(normalizeCode(ch.code), ch);
      }
    }
  });
}

export function loadGuides() {
  return fetchJsonCached('guides', 'guides.json');
}

export function loadQuestions() {
  return fetchJsonCached('questions', 'questions.json', (data) => {
    questionsData = Array.isArray(data) ? data : [];
    questionByIdMap = new Map();
    for (const q of questionsData) {
      if (q && q.id) questionByIdMap.set(q.id, q);
    }
  });
}

export function loadKnowledgePoints() {
  return fetchJsonCached('knowledge_points', 'knowledge_points.json');
}

export function loadCompendiums() {
  return fetchJsonCached('compendiums', 'compendiums.json');
}

/**
 * Returns chapter metadata for a chapter code (`"00"`..`"42"`).
 * Returns synchronously once manifest is cached (compatible with both sync callers
 * and `await getChapterMeta(code)`), or returns a Promise if manifest is not yet loaded.
 */
export function getChapterMeta(code) {
  const key = normalizeCode(code);
  if (chapterMetaByCode) {
    return chapterMetaByCode.get(key) || null;
  }
  return loadManifest().then(() => (chapterMetaByCode ? chapterMetaByCode.get(key) || null : null));
}

/**
 * Returns question object by ID (`"rev-00-001"`).
 * Synchronous once questions are cached, or Promise on cold cache.
 */
export function getQuestionById(id) {
  if (!id) return null;
  if (questionByIdMap) {
    return questionByIdMap.get(id) || null;
  }
  return loadQuestions().then(() => (questionByIdMap ? questionByIdMap.get(id) || null : null));
}
