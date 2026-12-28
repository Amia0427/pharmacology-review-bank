/**
 * search-modal.js — Global debounced live search across 580 questions,
 * 43 chapter study guides, 508 textbook knowledge points, and 3 compendiums.
 * Strictly excludes mock exams.
 */

import {
  loadQuestions,
  loadGuides,
  loadKnowledgePoints,
  loadCompendiums,
} from '../data.js';
import { escapeHtml, renderInline, highlightTerms } from '../richtext.js';

const POPULAR_QUERIES = [
  '阿托品',
  '普萘洛尔',
  '地高辛',
  '糖皮质激素',
  '首关消除',
  '半衰期',
  '解毒剂',
  'β-内酰胺',
];

const TYPE_LABELS = {
  single_choice: '单选',
  multiple_choice: '多选',
  judge: '判断',
  fill_blank: '填空',
  term: '名解',
  essay: '简答',
};

const state = {
  ctx: null,
  open: false,
  query: '',
  activeGroup: 'all', // 'all' | 'questions' | 'guides' | 'kps' | 'compendiums'
  debounceTimer: null,
  corpus: null,
  loadingCorpus: false,
};

function normalize(str) {
  return String(str || '').toLowerCase();
}

function makeSnippet(text, query, maxLen = 96) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }
  const start = Math.max(0, idx - 26);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

async function ensureCorpus() {
  if (state.corpus) return state.corpus;
  if (state.loadingCorpus) return null;
  state.loadingCorpus = true;
  try {
    const [questions, guides, kpsByCode, compendiums] = await Promise.all([
      loadQuestions(),
      loadGuides(),
      loadKnowledgePoints(),
      loadCompendiums(),
    ]);

    const guideList = Object.values(guides || {}).sort(
      (a, b) => (a.syllabus_chapter_num ?? 0) - (b.syllabus_chapter_num ?? 0)
    );

    const kpList = [];
    for (const [code, list] of Object.entries(kpsByCode || {})) {
      if (!Array.isArray(list)) continue;
      for (const kp of list) {
        kpList.push({ ...kp, code });
      }
    }

    const compList = [];
    // Mnemonics
    const mn = compendiums?.mnemonics;
    if (mn) {
      for (const top of mn.sprint_top15 || []) {
        compList.push({
          tab: 'mnemonics',
          badge: '考前15大口诀',
          code: top.chapter_code || '',
          title: top.topic || '',
          body: `${top.formula || ''} ${top.exam_focus || ''}`,
        });
      }
      for (const sys of mn.systems || []) {
        for (const ch of sys.chapters || []) {
          for (const it of ch.items || []) {
            compList.push({
              tab: 'mnemonics',
              badge: `口诀 · 第${ch.code}章`,
              code: ch.code,
              title: it.title || '',
              body: `${it.formula || ''} ${it.breakdown || ''}`,
            });
          }
        }
      }
    }
    // Traps
    const tr = compendiums?.traps;
    if (tr) {
      for (const tbl of tr.cross_tables || []) {
        for (const row of tbl.rows || []) {
          const joined = Array.isArray(row) ? row.join(' · ') : Object.values(row || {}).join(' · ');
          compList.push({
            tab: 'traps',
            badge: tbl.title || '跨章总表',
            code: '',
            title: Array.isArray(row) ? String(row[1] || row[0] || tbl.title) : tbl.title,
            body: joined,
          });
        }
      }
      for (const sys of tr.systems || []) {
        for (const ch of sys.chapters || []) {
          for (const it of ch.items || []) {
            compList.push({
              tab: 'traps',
              badge: `易错 · 第${ch.code}章`,
              code: ch.code,
              title: it.topic || '',
              body: `${it.confusion || ''} ${it.clarification || ''}`,
            });
          }
        }
      }
    }
    // Twists
    const tw = compendiums?.twists;
    if (tw) {
      for (const atlas of tw.pattern_atlas || []) {
        compList.push({
          tab: 'twists',
          badge: `套路图谱 ${atlas.code || ''}`,
          code: '',
          title: atlas.name || '',
          body: `${atlas.signals || ''} ${atlas.strategy || ''}`,
        });
      }
      for (const sys of tw.systems || []) {
        for (const ch of sys.chapters || []) {
          for (const it of ch.items || []) {
            compList.push({
              tab: 'twists',
              badge: `变形 · 第${ch.code}章`,
              code: ch.code,
              title: it.pattern_name || '',
              body: `${it.how_it_twists || ''} ${it.counter_strategy || ''}`,
            });
          }
        }
      }
    }

    state.corpus = { questions, guideList, kpList, compList };
    return state.corpus;
  } finally {
    state.loadingCorpus = false;
  }
}

function runSearch(rawQuery) {
  const q = rawQuery.trim();
  if (!q || !state.corpus) {
    return { questions: [], guides: [], kps: [], compendiums: [] };
  }
  const terms = q.split(/\s+/).filter(Boolean).map(normalize);
  const matchesAll = (hay) => {
    const low = normalize(hay);
    return terms.every((t) => low.includes(t));
  };

  // 1. Questions
  const qHits = [];
  for (const item of state.corpus.questions) {
    const optsText = item.options ? Object.values(item.options).join(' ') : '';
    const sharedText = item.shared_options ? Object.values(item.shared_options).join(' ') : '';
    const hay = `${item.knowledge_tag || ''} ${item.stem || ''} ${optsText} ${sharedText} ${item.explanation || ''} ${item.chapter_title || ''}`;
    if (matchesAll(hay)) {
      const score =
        (normalize(item.knowledge_tag).includes(terms[0]) ? 5 : 0) +
        (normalize(item.stem).includes(terms[0]) ? 3 : 0) +
        1;
      qHits.push({ item, score });
    }
  }
  qHits.sort((a, b) => b.score - a.score);

  // 2. Chapter guides
  const gHits = [];
  for (const g of state.corpus.guideList) {
    const sg = g.study_guide || {};
    const trapsText = (sg.common_traps || []).map((t) => `${t.topic} ${t.clarification}`).join(' ');
    const mnText = (sg.mnemonics || []).map((m) => `${m.title} ${m.formula}`).join(' ');
    const twText = (sg.twist_patterns || []).map((t) => `${t.pattern_name} ${t.counter_strategy}`).join(' ');
    const hay = `第${g.code}章 ${g.title} ${sg.core_summary || ''} ${trapsText} ${mnText} ${twText}`;
    if (matchesAll(hay)) {
      const score = normalize(g.title).includes(terms[0]) ? 6 : 2;
      const snippetSource = normalize(g.title).includes(terms[0])
        ? sg.core_summary || ''
        : [sg.core_summary, trapsText, mnText, twText].find((s) => normalize(s).includes(terms[0])) || sg.core_summary || '';
      gHits.push({ item: g, score, snippet: makeSnippet(snippetSource, terms[0], 96) });
    }
  }
  gHits.sort((a, b) => b.score - a.score);

  // 3. Textbook knowledge points
  const kpHits = [];
  for (const kp of state.corpus.kpList) {
    const hay = `${kp.heading || ''} ${(kp.section_path || []).join(' ')} ${kp.content || ''}`;
    if (matchesAll(hay)) {
      const score = normalize(kp.heading).includes(terms[0]) ? 5 : 2;
      kpHits.push({ item: kp, score });
    }
  }
  kpHits.sort((a, b) => b.score - a.score);

  // 4. Compendiums
  const cHits = [];
  for (const c of state.corpus.compList) {
    const hay = `${c.title} ${c.body} ${c.badge}`;
    if (matchesAll(hay)) {
      const score = normalize(c.title).includes(terms[0]) ? 4 : 2;
      cHits.push({ item: c, score });
    }
  }
  cHits.sort((a, b) => b.score - a.score);

  return {
    questions: qHits,
    guides: gHits,
    kps: kpHits,
    compendiums: cHits,
  };
}

function renderResultsMarkup() {
  const q = state.query.trim();
  if (!q) {
    return `
      <div class="search-empty-state">
        <p class="search-empty-title">全库秒查：580 题 · 43 章精讲 · 508 条教材原文 · 3 大速查汇编</p>
        <div class="search-hot-wrap">
          <span class="search-hot-label">高频检索：</span>
          <div class="search-hot-chips">
            ${POPULAR_QUERIES.map(
              (term) =>
                `<button type="button" class="search-hot-chip" data-search-suggest="${escapeHtml(term)}">${escapeHtml(term)}</button>`
            ).join('')}
          </div>
        </div>
      </div>
    `;
  }

  if (!state.corpus) {
    return `<div class="search-loading">正在建立全库检索索引…</div>`;
  }

  const res = runSearch(q);
  const terms = q.split(/\s+/).filter(Boolean);
  const total =
    res.questions.length + res.guides.length + res.kps.length + res.compendiums.length;

  const tabsHtml = `
    <div class="search-group-tabs" role="tablist">
      <button type="button" class="search-group-tab ${state.activeGroup === 'all' ? 'is-active' : ''}" data-search-group="all">全部 (${total})</button>
      <button type="button" class="search-group-tab ${state.activeGroup === 'questions' ? 'is-active' : ''}" data-search-group="questions">题目 (${res.questions.length})</button>
      <button type="button" class="search-group-tab ${state.activeGroup === 'guides' ? 'is-active' : ''}" data-search-group="guides">章节精讲 (${res.guides.length})</button>
      <button type="button" class="search-group-tab ${state.activeGroup === 'kps' ? 'is-active' : ''}" data-search-group="kps">教材原文 (${res.kps.length})</button>
      <button type="button" class="search-group-tab ${state.activeGroup === 'compendiums' ? 'is-active' : ''}" data-search-group="compendiums">速查汇编 (${res.compendiums.length})</button>
    </div>
  `;

  if (total === 0) {
    return `
      ${tabsHtml}
      <div class="search-empty-state">
        <p class="search-empty-title">未找到与 “${escapeHtml(q)}” 匹配的内容</p>
        <p class="search-empty-sub">试试缩短关键词或搜索药物通用名、受体亚型（如 α1、M3、地高辛）</p>
      </div>
    `;
  }

  const perGroupLimit = state.activeGroup === 'all' ? 8 : 40;
  let sections = '';

  if ((state.activeGroup === 'all' || state.activeGroup === 'questions') && res.questions.length > 0) {
    const slice = res.questions.slice(0, perGroupLimit);
    sections += `
      <div class="search-section">
        <div class="search-section-head">题库试题 (${res.questions.length})</div>
        ${slice
          .map(({ item }) => {
            const typeLabel = TYPE_LABELS[item.question_type] || item.question_type;
            return `
              <button type="button" class="search-result-item" data-open-question="${escapeHtml(item.id)}">
                <div class="search-item-meta">
                  <span class="search-badge">第${escapeHtml(item.code)}章</span>
                  <span class="search-badge-soft">${escapeHtml(typeLabel)}</span>
                  <span class="search-tag-text">${highlightTerms(renderInline(item.knowledge_tag || ''), terms)}</span>
                </div>
                <div class="search-item-snippet">${highlightTerms(renderInline(makeSnippet(item.stem, terms[0], 110)), terms)}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  if ((state.activeGroup === 'all' || state.activeGroup === 'guides') && res.guides.length > 0) {
    const slice = res.guides.slice(0, perGroupLimit);
    sections += `
      <div class="search-section">
        <div class="search-section-head">章节精讲 (${res.guides.length})</div>
        ${slice
          .map(
            ({ item, snippet }) => `
              <button type="button" class="search-result-item" data-open-chapter="${escapeHtml(item.code)}">
                <div class="search-item-meta">
                  <span class="search-badge">第${escapeHtml(item.code)}章</span>
                  <span class="search-item-title">${highlightTerms(escapeHtml(item.title), terms)}</span>
                </div>
                <div class="search-item-snippet">${highlightTerms(renderInline(snippet), terms)}</div>
              </button>
            `
          )
          .join('')}
      </div>
    `;
  }

  if ((state.activeGroup === 'all' || state.activeGroup === 'kps') && res.kps.length > 0) {
    const slice = res.kps.slice(0, perGroupLimit);
    sections += `
      <div class="search-section">
        <div class="search-section-head">教材原文知识点 (${res.kps.length})</div>
        ${slice
          .map(
            ({ item }) => `
              <button type="button" class="search-result-item" data-open-kp-code="${escapeHtml(item.code)}" data-open-kp-query="${escapeHtml(item.heading || q)}">
                <div class="search-item-meta">
                  <span class="search-badge">第${escapeHtml(item.code)}章</span>
                  <span class="search-item-title">${highlightTerms(renderInline(item.heading || '教材提要'), terms)}</span>
                </div>
                <div class="search-item-snippet">${highlightTerms(renderInline(makeSnippet(item.content, terms[0], 110)), terms)}</div>
              </button>
            `
          )
          .join('')}
      </div>
    `;
  }

  if ((state.activeGroup === 'all' || state.activeGroup === 'compendiums') && res.compendiums.length > 0) {
    const slice = res.compendiums.slice(0, perGroupLimit);
    sections += `
      <div class="search-section">
        <div class="search-section-head">跨章速查汇编 (${res.compendiums.length})</div>
        ${slice
          .map(
            ({ item }) => `
              <button type="button" class="search-result-item" data-open-comp="${escapeHtml(item.tab)}">
                <div class="search-item-meta">
                  <span class="search-badge-soft">${escapeHtml(item.badge)}</span>
                  <span class="search-item-title">${highlightTerms(renderInline(item.title), terms)}</span>
                </div>
                <div class="search-item-snippet">${highlightTerms(renderInline(makeSnippet(item.body, terms[0], 110)), terms)}</div>
              </button>
            `
          )
          .join('')}
      </div>
    `;
  }

  return `${tabsHtml}<div class="search-results-scroll">${sections}</div>`;
}

function updateResultsDom() {
  const root = document.getElementById('search-modal-root');
  const container = root?.querySelector('[data-search-results]');
  if (!container) return;
  container.innerHTML = renderResultsMarkup();
  bindResultActions(container);
}

function bindResultActions(container) {
  container.querySelectorAll('[data-search-suggest]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const term = btn.getAttribute('data-search-suggest') || '';
      state.query = term;
      state.activeGroup = 'all';
      const input = document.querySelector('#search-modal-root [data-search-input]');
      if (input) {
        input.value = term;
        input.focus();
      }
      updateResultsDom();
    });
  });

  container.querySelectorAll('[data-search-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeGroup = btn.getAttribute('data-search-group') || 'all';
      updateResultsDom();
    });
  });

  container.querySelectorAll('[data-open-question]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qid = btn.getAttribute('data-open-question');
      searchModal.close();
      if (qid && state.ctx?.navigate) {
        state.ctx.navigate(`#/quiz?qid=${encodeURIComponent(qid)}`);
      }
    });
  });

  container.querySelectorAll('[data-open-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-open-chapter');
      searchModal.close();
      if (code && state.ctx?.navigate) {
        state.ctx.navigate(`#/chapters/${code}`);
      }
    });
  });

  container.querySelectorAll('[data-open-kp-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-open-kp-code');
      const kpQuery = btn.getAttribute('data-open-kp-query') || state.query;
      searchModal.close();
      if (code && state.ctx?.floatingKP) {
        state.ctx.floatingKP.openForChapter(code, { tab: 'textbook', query: kpQuery });
      }
    });
  });

  container.querySelectorAll('[data-open-comp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-open-comp') || 'mnemonics';
      searchModal.close();
      if (state.ctx?.navigate) {
        state.ctx.navigate(`#/compendiums/${tab}`);
      }
    });
  });
}

function renderModal() {
  const root = document.getElementById('search-modal-root');
  if (!root) return;
  if (!state.open) {
    root.innerHTML = '';
    return;
  }

  root.innerHTML = `
    <div class="modal-backdrop search-backdrop is-open" data-search-backdrop>
      <div class="search-modal" role="dialog" aria-modal="true" aria-label="全局搜索">
        <div class="search-modal-header">
          <span class="search-input-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            class="search-modal-input"
            data-search-input
            value="${escapeHtml(state.query)}"
            placeholder="搜索药名、受体、不良反应、口诀或题干…"
            autocomplete="off"
          />
          <button type="button" class="search-close-btn" data-search-close aria-label="关闭搜索">Esc</button>
        </div>
        <div class="search-modal-body" data-search-results>
          ${renderResultsMarkup()}
        </div>
      </div>
    </div>
  `;

  const backdrop = root.querySelector('[data-search-backdrop]');
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) searchModal.close();
  });

  root.querySelector('[data-search-close]')?.addEventListener('click', () => searchModal.close());

  const input = root.querySelector('[data-search-input]');
  if (input) {
    input.focus();
    input.select();
    input.addEventListener('input', (e) => {
      state.query = e.target.value;
      clearTimeout(state.debounceTimer);
      state.debounceTimer = setTimeout(() => updateResultsDom(), 150);
    });
  }

  const resultsBox = root.querySelector('[data-search-results]');
  if (resultsBox) bindResultActions(resultsBox);
}

export const searchModal = {
  init(ctx) {
    state.ctx = ctx;
  },

  open() {
    if (state.open) return;
    state.open = true;
    renderModal();
    ensureCorpus().then(() => {
      if (state.open && state.query.trim()) {
        updateResultsDom();
      }
    });
  },

  close() {
    if (!state.open) return;
    state.open = false;
    clearTimeout(state.debounceTimer);
    renderModal();
  },

  isOpen() {
    return state.open;
  },
};
