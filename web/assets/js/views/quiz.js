import { loadManifest, loadQuestions } from '../data.js';
import { store, showToast } from '../store.js';
import { escapeHtml, renderInline, renderRichText } from '../richtext.js';

const TYPE_LABELS = {
  single_choice: '单选题',
  multiple_choice: '多选题',
  judge: '判断题',
  fill_blank: '填空题',
  term: '名词解释',
  essay: '简答论述',
};

const MASTERY_LABELS = {
  master: '掌握',
  familiar: '熟悉',
  understand: '了解',
};

const ABILITY_LABELS = {
  knowledge: '知识',
  application: '应用',
};

function getQuestionTypeBadge(q) {
  if (q.question_type === 'single_choice') {
    if (q.subtype === 'A1') return 'A1单选';
    if (q.subtype === 'A2') return 'A2病例';
    if (q.subtype === 'B') return 'B型配伍';
    return '单选题';
  }
  return TYPE_LABELS[q.question_type] || q.question_type;
}

function isSubjective(q) {
  return q.question_type === 'fill_blank' || q.question_type === 'term' || q.question_type === 'essay';
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getAnswerMap() {
  const st = store.getState ? store.getState() : {};
  return st.answers || {};
}

function isAnsweredRecord(rec) {
  return Boolean(
    rec && (rec.updatedAt || rec.answeredAt || rec.selected !== undefined || rec.selfGrade || rec.isCorrect !== undefined)
  );
}

function normalizeMultiAnswer(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .split('')
    .sort()
    .join('');
}

function getSortedOptionEntries(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj).sort((a, b) => a[0].localeCompare(b[0]));
}

function filterQuestions(allQuestions, filters, manifest) {
  const answers = getAnswerMap();
  const wrongSet = new Set(store.getWrongIds ? store.getWrongIds() : []);
  const bookmarkSet = new Set(store.getBookmarkedIds ? store.getBookmarkedIds() : []);

  // Explicit single qid or qids list
  if (filters.qid) {
    const found = allQuestions.find((q) => q.id === filters.qid);
    return found ? [found] : [];
  }
  if (Array.isArray(filters.qids) && filters.qids.length > 0) {
    const set = new Set(filters.qids);
    const list = allQuestions.filter((q) => set.has(q.id));
    return filters.order === 'random' ? shuffleArray(list) : list;
  }

  let systemCodes = null;
  if (filters.system && filters.system !== 'all' && manifest?.systems) {
    const sys = manifest.systems.find((s) => s.id === filters.system);
    if (sys) systemCodes = new Set(sys.codes);
  }

  let list = allQuestions.filter((q) => {
    if (filters.chapter && filters.chapter !== 'all') {
      const targetCode = String(filters.chapter).padStart(2, '0');
      if (q.code !== targetCode) return false;
    } else if (systemCodes && !systemCodes.has(q.code)) {
      return false;
    }
    if (filters.teaching_mode && filters.teaching_mode !== 'all' && q.teaching_mode !== filters.teaching_mode) {
      return false;
    }
    if (filters.mastery_level && filters.mastery_level !== 'all' && q.mastery_level !== filters.mastery_level) {
      return false;
    }
    if (
      filters.ability_dimension &&
      filters.ability_dimension !== 'all' &&
      q.ability_dimension !== filters.ability_dimension
    ) {
      return false;
    }
    if (filters.question_type && filters.question_type !== 'all' && q.question_type !== filters.question_type) {
      return false;
    }
    if (filters.status === 'unanswered' && isAnsweredRecord(answers[q.id])) {
      return false;
    }
    if (filters.status === 'wrong' && !wrongSet.has(q.id)) {
      return false;
    }
    if (filters.status === 'bookmarked' && !bookmarkSet.has(q.id)) {
      return false;
    }
    return true;
  });

  const limit = Number(filters.random || filters.limit || 0);
  if (filters.prioritizeUnanswered && limit > 0) {
    const unanswered = shuffleArray(list.filter((q) => !isAnsweredRecord(answers[q.id])));
    const answered = shuffleArray(list.filter((q) => isAnsweredRecord(answers[q.id])));
    list = [...unanswered, ...answered].slice(0, limit);
  } else {
    if (filters.order === 'random' || Number(filters.random) > 0) {
      list = shuffleArray(list);
    }
    if (limit > 0 && list.length > limit) {
      list = list.slice(0, limit);
    }
  }

  return list;
}

function parseInitialConfig(params, ctx) {
  const launchCfg = ctx.getQuizLaunchConfig ? ctx.getQuizLaunchConfig() : null;
  if (launchCfg && typeof launchCfg === 'object' && Object.keys(launchCfg).length > 0) {
    return { autoStart: true, config: { ...launchCfg } };
  }

  // Merge flat params, nested params.query, and hash query string fallback
  const merged = {};
  if (typeof window !== 'undefined' && window.location.hash.includes('?')) {
    const qs = window.location.hash.slice(window.location.hash.indexOf('?') + 1);
    const sp = new URLSearchParams(qs);
    for (const [k, v] of sp.entries()) merged[k] = v;
  }
  if (params && typeof params === 'object') {
    if (params.query && typeof params.query === 'object') {
      if (params.query instanceof URLSearchParams) {
        for (const [k, v] of params.query.entries()) merged[k] = v;
      } else {
        Object.assign(merged, params.query);
      }
    }
    Object.assign(merged, params);
  }
  const p = merged;
  const hasQuery = Boolean(
    p.chapter ||
      p.code ||
      p.system ||
      p.teaching_mode ||
      p.mastery_level ||
      p.ability_dimension ||
      p.question_type ||
      p.status ||
      p.wrong ||
      p.bookmarked ||
      p.random ||
      p.qid ||
      p.mode
  );

  if (!hasQuery) {
    return { autoStart: false, config: {} };
  }

  const config = {};
  if (p.chapter || p.code) config.chapter = String(p.chapter || p.code).padStart(2, '0');
  if (p.system) config.system = p.system;
  if (p.teaching_mode) config.teaching_mode = p.teaching_mode;
  if (p.mastery_level) config.mastery_level = p.mastery_level;
  if (p.ability_dimension) config.ability_dimension = p.ability_dimension;
  if (p.question_type) config.question_type = p.question_type;
  if (p.status) config.status = p.status;
  if (p.wrong === '1' || p.wrong === 'true' || p.wrong === true) config.status = 'wrong';
  if (p.bookmarked === '1' || p.bookmarked === 'true' || p.bookmarked === true) config.status = 'bookmarked';
  if (p.random) {
    config.random = Number(p.random) || 20;
    config.order = 'random';
    config.prioritizeUnanswered = true;
  }
  if (p.qid) config.qid = p.qid;
  if (p.mode === 'practice' || p.mode === 'study') config.mode = p.mode;

  // If ONLY mode was passed without any filter, still show launcher with that mode selected
  const hasFilter = Boolean(
    config.chapter ||
      config.system ||
      config.teaching_mode ||
      config.mastery_level ||
      config.ability_dimension ||
      config.question_type ||
      config.status ||
      config.random ||
      config.qid
  );

  return { autoStart: hasFilter, config };
}

export async function renderQuiz(container, params, ctx) {
  ctx.setTopbar({
    title: '题库刷题工作台',
    meta: '580道分层精选题',
    showBack: false,
  });

  container.innerHTML = `<div class="view-loading"><div class="loading-spinner"></div><span>正在载入题库…</span></div>`;

  let manifest;
  let allQuestions;
  try {
    [manifest, allQuestions] = await Promise.all([loadManifest(), loadQuestions()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>题库加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  const chaptersByCode = new Map(manifest.chapters.map((c) => [c.code, c]));
  const settings = store.getSettings ? store.getSettings() : {};
  const initial = parseInitialConfig(params, ctx);

  // Shared state for this quiz view instance
  let phase = 'setup'; // 'setup' | 'active' | 'summary'
  let setupFilters = {
    system: initial.config.system || 'all',
    chapter: initial.config.chapter || 'all',
    teaching_mode: initial.config.teaching_mode || 'all',
    mastery_level: initial.config.mastery_level || 'all',
    ability_dimension: initial.config.ability_dimension || 'all',
    question_type: initial.config.question_type || 'all',
    status: initial.config.status || 'all',
    order: initial.config.order || 'sequential',
    limit: initial.config.random ? Number(initial.config.random) : 0,
    mode: initial.config.mode || settings.quizMode || 'practice',
  };

  let queue = [];
  let currentIndex = 0;
  let quizMode = setupFilters.mode; // 'practice' | 'study'
  let sessionTitle = initial.config.title || '';
  let sheetOpen = false;
  let autoNextTimer = null;

  // Per-round interactive state keyed by question id
  const roundState = new Map();
  // { selected: string | string[], submitted: boolean, isCorrect: boolean | null, selfGrade: string | null, revealed: boolean, scratch: string, noteOpen: boolean }

  function getRoundItem(qId) {
    if (!roundState.has(qId)) {
      roundState.set(qId, {
        selected: null,
        multiSelected: [],
        submitted: false,
        isCorrect: null,
        selfGrade: null,
        revealed: false,
        scratch: '',
        noteOpen: false,
      });
    }
    return roundState.get(qId);
  }

  function clearAutoNext() {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }

  function deriveSessionTitle(cfg) {
    if (cfg.title) return cfg.title;
    if (cfg.qid) return '单题精研';
    if (cfg.chapter && cfg.chapter !== 'all') {
      const ch = chaptersByCode.get(String(cfg.chapter).padStart(2, '0'));
      return ch ? `第${ch.code}章 · ${ch.title}` : `第${cfg.chapter}章刷题`;
    }
    if (cfg.status === 'wrong') return '错题专项重刷';
    if (cfg.status === 'bookmarked') return '收藏夹专项刷题';
    if (cfg.teaching_mode === 'lecture') return '大课讲授 27 章刷题';
    if (cfg.teaching_mode === 'self_study') return '自主学习 16 章刷题';
    if (cfg.random) return `随机小测（${cfg.random}题）`;
    return '自定义刷题';
  }

  function startSession(cfg) {
    clearAutoNext();
    const matched = filterQuestions(allQuestions, cfg, manifest);
    if (matched.length === 0) {
      showToast('当前筛选条件下没有符合的题目', 'warn');
      phase = 'setup';
      renderSetup();
      return;
    }

    queue = matched;
    currentIndex = 0;
    roundState.clear();
    sheetOpen = false;
    quizMode = cfg.mode || (store.getSettings ? store.getSettings().quizMode : 'practice') || 'practice';
    sessionTitle = deriveSessionTitle(cfg);
    phase = 'active';

    if (store.setLastSession) {
      const targetCode = cfg.chapter && cfg.chapter !== 'all' ? cfg.chapter : matched[0]?.code || null;
      const sessionHash =
        cfg.chapter && cfg.chapter !== 'all'
          ? `#/quiz?chapter=${cfg.chapter}`
          : cfg.status === 'wrong'
            ? '#/quiz?wrong=1'
            : cfg.status === 'bookmarked'
              ? '#/quiz?bookmarked=1'
              : '#/quiz';
      store.setLastSession({
        type: 'quiz',
        code: targetCode,
        chapterCode: targetCode,
        label: sessionTitle,
        mode: quizMode,
        config: { ...cfg, mode: quizMode, title: sessionTitle },
        route: sessionHash,
        hash: sessionHash,
        updatedAt: Date.now(),
      });
    }

    renderActive();
  }

  // ==================== SETUP LAUNCHER ====================
  function renderSetup() {
    clearAutoNext();
    phase = 'setup';
    ctx.setTopbar({
      title: '题库组题刷题',
      meta: '580题 · 多维精准筛选',
      showBack: false,
    });

    const matched = filterQuestions(allQuestions, setupFilters, manifest);
    const matchedCount = matched.length;
    const wrongCount = store.getWrongIds ? store.getWrongIds().length : 0;
    const bookmarkCount = store.getBookmarkedIds ? store.getBookmarkedIds().length : 0;

    const chapterOptions = manifest.systems
      .map((sys) => {
        const opts = sys.codes
          .map((code) => {
            const ch = chaptersByCode.get(code);
            if (!ch) return '';
            const selected = setupFilters.chapter === code ? 'selected' : '';
            return `<option value="${escapeHtml(code)}" ${selected}>${escapeHtml(code)} · ${escapeHtml(ch.title)} (${ch.question_stats?.total || 0}题)</option>`;
          })
          .join('');
        return `<optgroup label="${escapeHtml(sys.name)}">${opts}</optgroup>`;
      })
      .join('');

    const pillGroup = (field, options) => `
      <div class="filter-pills">
        ${options
          .map(
            ([val, label]) => `
              <button type="button" class="filter-pill ${String(setupFilters[field]) === String(val) ? 'is-active' : ''}" data-setup-field="${field}" data-setup-val="${escapeHtml(String(val))}">
                ${escapeHtml(label)}
              </button>
            `
          )
          .join('')}
      </div>
    `;

    container.innerHTML = `
      <div class="quiz-setup-view page-container">
        <header class="setup-header card">
          <div class="setup-header-copy">
            <h1 class="serif-heading setup-title">多维精准组题</h1>
            <p class="setup-subtitle">按系统章节、大纲掌握层级、能力维度与题型自由组合；刷题中随时唤出悬浮知识点。</p>
          </div>
          <div class="setup-match-box">
            <span class="setup-match-label">当前匹配题数</span>
            <strong class="setup-match-count tabular-nums" id="setup-match-count">${matchedCount}</strong>
            <span class="setup-match-unit">题</span>
          </div>
        </header>

        <section class="setup-presets">
          <button type="button" class="preset-chip" data-preset="unanswered20">未做随机20题</button>
          <button type="button" class="preset-chip" data-preset="master">全部“掌握”考点</button>
          <button type="button" class="preset-chip" data-preset="application">临床应用拔高题</button>
          <button type="button" class="preset-chip" data-preset="subjective">全部主观题</button>
          ${wrongCount > 0 ? `<button type="button" class="preset-chip is-trap" data-preset="wrong">错题本 (${wrongCount})</button>` : ''}
          ${bookmarkCount > 0 ? `<button type="button" class="preset-chip is-accent" data-preset="bookmarked">收藏夹 (${bookmarkCount})</button>` : ''}
        </section>

        <section class="setup-card card">
          <div class="setup-row-grid">
            <div class="setup-field">
              <label class="setup-label" for="setup-system-select">药理学系统</label>
              <select id="setup-system-select" class="select-input">
                <option value="all" ${setupFilters.system === 'all' ? 'selected' : ''}>全部五大系统（43章）</option>
                ${manifest.systems
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s.id)}" ${setupFilters.system === s.id ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.range || '')})</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="setup-field">
              <label class="setup-label" for="setup-chapter-select">指定章节</label>
              <select id="setup-chapter-select" class="select-input">
                <option value="all" ${setupFilters.chapter === 'all' ? 'selected' : ''}>不限章节（按上方系统）</option>
                ${chapterOptions}
              </select>
            </div>
          </div>

          <div class="setup-field">
            <span class="setup-label">授课方式</span>
            ${pillGroup('teaching_mode', [
              ['all', '全部'],
              ['lecture', '大课讲授'],
              ['self_study', '自主学习'],
            ])}
          </div>

          <div class="setup-field">
            <span class="setup-label">大纲掌握层级</span>
            ${pillGroup('mastery_level', [
              ['all', '全部'],
              ['master', '掌握'],
              ['familiar', '熟悉'],
              ['understand', '了解'],
            ])}
          </div>

          <div class="setup-field">
            <span class="setup-label">能力维度</span>
            ${pillGroup('ability_dimension', [
              ['all', '全部'],
              ['knowledge', '三基知识'],
              ['application', '临床应用'],
            ])}
          </div>

          <div class="setup-field">
            <span class="setup-label">题型筛选</span>
            ${pillGroup('question_type', [
              ['all', '全部题型'],
              ['single_choice', '单选 (A1/A2/B)'],
              ['multiple_choice', '多选'],
              ['judge', '判断'],
              ['fill_blank', '填空'],
              ['term', '名解'],
              ['essay', '简答'],
            ])}
          </div>

          <div class="setup-field">
            <span class="setup-label">做题状态</span>
            ${pillGroup('status', [
              ['all', '全部题目'],
              ['unanswered', '仅未做'],
              ['wrong', `仅错题 (${wrongCount})`],
              ['bookmarked', `仅收藏 (${bookmarkCount})`],
            ])}
          </div>

          <div class="setup-row-grid">
            <div class="setup-field">
              <span class="setup-label">出题顺序与题量</span>
              ${pillGroup('order', [
                ['sequential', '按章节顺序'],
                ['random', '随机打乱'],
              ])}
            </div>
            <div class="setup-field">
              <span class="setup-label">抽题数量上限</span>
              ${pillGroup('limit', [
                [0, '全部匹配'],
                [10, '10题'],
                [20, '20题'],
                [30, '30题'],
                [50, '50题'],
              ])}
            </div>
          </div>

          <div class="setup-field">
            <span class="setup-label">学习模式</span>
            ${pillGroup('mode', [
              ['practice', '刷题模式（作答后判分与解析）'],
              ['study', '背题模式（直接显示答案与解析）'],
            ])}
          </div>

          <div class="setup-submit-bar">
            <button type="button" class="btn btn-ghost" id="btn-setup-reset">重置筛选</button>
            <button type="button" class="btn btn-primary btn-lg" id="btn-setup-start" ${matchedCount === 0 ? 'disabled' : ''}>
              ${matchedCount > 0 ? `开始刷题 (${matchedCount} 题)` : '暂无匹配题目'}
            </button>
          </div>
        </section>
      </div>
    `;
  }

  // ==================== ACTIVE QUIZ WORKSPACE ====================
  function renderExplanationHtml(q, rState) {
    const twists = Array.isArray(q.twist_variants) ? q.twist_variants : [];
    const savedNote = store.getNote ? store.getNote(q.id) || '' : '';
    const noteOpen = rState.noteOpen || Boolean(savedNote);

    return `
      <section class="explanation-card card" aria-label="四层深度解析">
        <div class="exp-answer-banner">
          <div class="exp-answer-label">标准答案</div>
          <div class="exp-answer-value">${renderInline(q.answer || '')}</div>
        </div>

        <div class="exp-block exp-block-deep">
          <h3 class="exp-block-title">深度解析</h3>
          <div class="exp-block-body reader-prose">${renderRichText(q.explanation || '暂无解析')}</div>
        </div>

        ${
          q.pitfall_note
            ? `
          <div class="exp-block exp-block-pitfall">
            <div class="exp-callout-title">⚠ 避坑提示</div>
            <div class="exp-block-body">${renderRichText(q.pitfall_note)}</div>
          </div>
        `
            : ''
        }

        ${
          q.mnemonic_anchor
            ? `
          <div class="exp-block exp-block-mnemonic">
            <div class="exp-callout-title">✦ 记忆锚点</div>
            <div class="exp-mnemonic-text">${renderInline(q.mnemonic_anchor)}</div>
          </div>
        `
            : ''
        }

        ${
          twists.length > 0
            ? `
          <div class="exp-block exp-block-twists">
            <div class="exp-callout-title">↻ 变式延伸（做一题会一类）</div>
            <ol class="exp-twist-list">
              ${twists.map((t) => `<li>${renderInline(t)}</li>`).join('')}
            </ol>
          </div>
        `
            : ''
        }

        <div class="exp-footer-actions">
          <button type="button" class="btn btn-soft btn-sm" data-action="open-kp">
            在悬浮窗深入查看本章精讲与教材原文 →
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-note">
            ${savedNote ? '✎ 编辑本题笔记' : '+ 添加本题笔记'}
          </button>
        </div>

        <div class="exp-note-editor ${noteOpen ? '' : 'is-hidden'}" id="quiz-note-editor">
          <textarea class="textarea-input" id="quiz-note-textarea" rows="2" placeholder="记下你的易错体会、关联药物或口诀…">${escapeHtml(savedNote)}</textarea>
          <div class="exp-note-actions">
            <span class="muted-text" id="quiz-note-hint">${savedNote ? '已保存至本地学习记录' : ''}</span>
            <button type="button" class="btn btn-secondary btn-sm" data-action="save-note">保存笔记</button>
          </div>
        </div>
      </section>
    `;
  }

  function renderAnswerAreaHtml(q, rState, isStudy) {
    const showResult = isStudy || rState.submitted;

    if (q.question_type === 'single_choice') {
      const opts = getSortedOptionEntries(q.options || q.shared_options);
      const correctKey = String(q.answer || '').trim().toUpperCase();
      return `
        <div class="options-list" role="radiogroup" aria-label="单选题选项">
          ${opts
            .map(([key, text]) => {
              const cls = ['option-btn'];
              const isSelected = rState.selected === key;
              const isCorrectOpt = key === correctKey;
              if (showResult) {
                if (isCorrectOpt) cls.push('is-correct');
                if (isSelected && !isCorrectOpt) cls.push('is-wrong');
                if (isSelected) cls.push('is-selected');
              } else if (isSelected) {
                cls.push('is-selected');
              }
              return `
                <button type="button" class="${cls.join(' ')}" data-option-key="${escapeHtml(key)}" ${showResult && !isStudy ? 'disabled' : ''}>
                  <span class="option-letter">${escapeHtml(key)}</span>
                  <span class="option-text">${renderInline(text)}</span>
                  ${
                    showResult && isCorrectOpt
                      ? '<span class="option-status-icon" aria-label="正确答案">✓</span>'
                      : showResult && isSelected && !isCorrectOpt
                        ? '<span class="option-status-icon" aria-label="错误选项">✗</span>'
                        : ''
                  }
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    }

    if (q.question_type === 'multiple_choice') {
      const opts = getSortedOptionEntries(q.options || q.shared_options);
      const correctSet = new Set(normalizeMultiAnswer(q.answer).split(''));
      const chosenSet = new Set(rState.multiSelected || []);
      return `
        <div class="options-list is-multi" role="group" aria-label="多选题选项">
          ${opts
            .map(([key, text]) => {
              const cls = ['option-btn'];
              const isSelected = chosenSet.has(key);
              const isCorrectOpt = correctSet.has(key);
              let statusLabel = '';

              if (showResult) {
                if (isStudy) {
                  if (isCorrectOpt) {
                    cls.push('is-correct');
                    statusLabel = '✓';
                  }
                } else {
                  if (isSelected && isCorrectOpt) {
                    cls.push('is-correct', 'is-selected');
                    statusLabel = '✓';
                  } else if (isSelected && !isCorrectOpt) {
                    cls.push('is-wrong', 'is-selected');
                    statusLabel = '✗';
                  } else if (!isSelected && isCorrectOpt) {
                    cls.push('is-missed');
                    statusLabel = '漏选';
                  }
                }
              } else if (isSelected) {
                cls.push('is-selected');
              }

              return `
                <button type="button" class="${cls.join(' ')}" data-multi-key="${escapeHtml(key)}" ${showResult ? 'disabled' : ''}>
                  <span class="option-letter is-checkbox">${escapeHtml(key)}</span>
                  <span class="option-text">${renderInline(text)}</span>
                  ${statusLabel ? `<span class="option-status-icon">${escapeHtml(statusLabel)}</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>
        ${
          !showResult
            ? `
          <div class="multi-submit-row">
            <span class="muted-text">已选：<strong>${rState.multiSelected.length ? rState.multiSelected.slice().sort().join('、') : '未选择'}</strong></span>
            <button type="button" class="btn btn-primary" data-action="submit-multi" ${rState.multiSelected.length === 0 ? 'disabled' : ''}>
              确认提交答案
            </button>
          </div>
        `
            : ''
        }
      `;
    }

    if (q.question_type === 'judge') {
      const correctVal = String(q.answer || '').trim();
      const choices = [
        { val: '√', label: '正确', icon: '✓' },
        { val: '×', label: '错误', icon: '✗' },
      ];
      return `
        <div class="judge-grid" role="radiogroup" aria-label="判断题选项">
          ${choices
            .map((c) => {
              const cls = ['option-btn', 'judge-btn'];
              const isSelected = rState.selected === c.val;
              const isCorrectOpt = c.val === correctVal;
              if (showResult) {
                if (isCorrectOpt) cls.push('is-correct');
                if (isSelected && !isCorrectOpt) cls.push('is-wrong');
                if (isSelected) cls.push('is-selected');
              } else if (isSelected) {
                cls.push('is-selected');
              }
              return `
                <button type="button" class="${cls.join(' ')}" data-judge-val="${escapeHtml(c.val)}" ${showResult && !isStudy ? 'disabled' : ''}>
                  <span class="judge-icon">${c.icon}</span>
                  <span class="judge-label">${c.label}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    }

    // Subjective: fill_blank, term, essay
    const revealed = isStudy || rState.revealed;
    return `
      <div class="subjective-box">
        ${
          !isStudy
            ? `
          <textarea class="textarea-input subjective-scratch" id="subjective-scratch" rows="3" placeholder="先试着回忆或写下关键得分点…">${escapeHtml(rState.scratch || '')}</textarea>
        `
            : ''
        }
        ${
          !revealed
            ? `
          <div class="subjective-reveal-row">
            <button type="button" class="btn btn-primary btn-block" data-action="reveal-subjective">
              查看标准答案与深度解析
            </button>
          </div>
        `
            : `
          <div class="self-grade-wrap">
            <div class="self-grade-label">请对照下方标准答案自评掌握程度（模糊/未掌握将自动收入错题本）：</div>
            <div class="self-grade-bar" role="group" aria-label="主观题掌握度自评">
              <button type="button" class="self-grade-btn is-mastered ${rState.selfGrade === 'mastered' ? 'is-active' : ''}" data-self-grade="mastered">
                ✓ 已掌握
              </button>
              <button type="button" class="self-grade-btn is-fuzzy ${rState.selfGrade === 'fuzzy' ? 'is-active' : ''}" data-self-grade="fuzzy">
                ~ 模糊需复看
              </button>
              <button type="button" class="self-grade-btn is-unmastered ${rState.selfGrade === 'unmastered' ? 'is-active' : ''}" data-self-grade="unmastered">
                ✗ 未掌握
              </button>
            </div>
          </div>
        `
        }
      </div>
    `;
  }

  function getSheetItemStatus(q) {
    const rs = roundState.get(q.id);
    if (rs && (rs.submitted || rs.selfGrade)) {
      if (rs.selfGrade === 'fuzzy') return 'is-fuzzy';
      if (rs.isCorrect === true || rs.selfGrade === 'mastered') return 'is-correct';
      if (rs.isCorrect === false || rs.selfGrade === 'unmastered') return 'is-wrong';
    }
    return 'is-unanswered';
  }

  function renderSheetModalHtml() {
    if (!sheetOpen) return '';
    const bookmarkSet = new Set(store.getBookmarkedIds ? store.getBookmarkedIds() : []);
    let done = 0;
    let right = 0;
    let wrong = 0;
    for (const q of queue) {
      const st = getSheetItemStatus(q);
      if (st !== 'is-unanswered') done += 1;
      if (st === 'is-correct') right += 1;
      if (st === 'is-wrong' || st === 'is-fuzzy') wrong += 1;
    }

    return `
      <div class="sheet-modal-backdrop" data-action="close-sheet">
        <div class="sheet-modal card" role="dialog" aria-modal="true" aria-label="答题卡">
          <div class="sheet-modal-head">
            <div>
              <h3 class="sheet-modal-title">答题卡</h3>
              <p class="sheet-modal-sub tabular-nums">已答 ${done}/${queue.length} · 正确 ${right} · 待巩固 ${wrong}</p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="close-sheet" aria-label="关闭答题卡">关闭 ✕</button>
          </div>
          <div class="sheet-legend">
            <span><i class="legend-dot is-correct"></i>正确/已掌握</span>
            <span><i class="legend-dot is-wrong"></i>答错/未掌握</span>
            <span><i class="legend-dot is-fuzzy"></i>模糊</span>
            <span><i class="legend-dot is-unanswered"></i>未答</span>
          </div>
          <div class="sheet-grid">
            ${queue
              .map((q, idx) => {
                const st = getSheetItemStatus(q);
                const isCur = idx === currentIndex;
                const isBm = bookmarkSet.has(q.id);
                return `
                  <button type="button" class="sheet-cell tabular-nums ${st} ${isCur ? 'is-current' : ''} ${isBm ? 'is-bookmarked' : ''}" data-jump-idx="${idx}" aria-label="第${idx + 1}题">
                    ${idx + 1}
                  </button>
                `;
              })
              .join('')}
          </div>
          <div class="sheet-modal-foot">
            <button type="button" class="btn btn-secondary btn-sm" data-action="back-to-setup">重新筛选</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="finish-round">查看本轮小结</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderActive() {
    phase = 'active';
    const q = queue[currentIndex];
    if (!q) {
      renderSummary();
      return;
    }

    const rState = getRoundItem(q.id);
    const isStudy = quizMode === 'study';
    const showExplanation = isStudy || rState.submitted || (isSubjective(q) && rState.revealed);
    const isBookmarked = store.isBookmarked ? store.isBookmarked(q.id) : false;
    const pct = Math.round(((currentIndex + 1) / queue.length) * 100);
    const prevRec = store.getAnswer ? store.getAnswer(q.id) : null;
    const isLast = currentIndex === queue.length - 1;

    ctx.setTopbar({
      title: sessionTitle || '题库刷题',
      meta: `第 ${currentIndex + 1} / ${queue.length} 题`,
      showBack: true,
      onBack: () => {
        clearAutoNext();
        renderSetup();
      },
    });

    // Auto-sync floating KP window whenever current question updates
    if (ctx.floatingKP?.syncQuestion) {
      ctx.floatingKP.syncQuestion(q);
    }

    const sharedOptsEntries =
      q.subtype === 'B' && q.shared_options ? getSortedOptionEntries(q.shared_options) : [];
    let bGroupMeta = '';
    if (q.subtype === 'B' && q.b_group_id) {
      const sameGroup = queue.filter((item) => item.b_group_id === q.b_group_id);
      if (sameGroup.length > 1) {
        const pos = sameGroup.findIndex((item) => item.id === q.id) + 1;
        bGroupMeta = `同组配伍第 ${pos}/${sameGroup.length} 题`;
      }
    }

    container.innerHTML = `
      <div class="quiz-workspace page-container">
        <div class="quiz-topbar-card card">
          <div class="quiz-progress-row">
            <div class="quiz-counter tabular-nums">
              <strong>${currentIndex + 1}</strong> <span>/ ${queue.length}</span>
            </div>
            <div class="quiz-mode-switch" role="tablist" aria-label="刷题或背题模式">
              <button type="button" class="mode-seg-btn ${quizMode === 'practice' ? 'is-active' : ''}" data-set-mode="practice">刷题</button>
              <button type="button" class="mode-seg-btn ${quizMode === 'study' ? 'is-active' : ''}" data-set-mode="study">背题</button>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="back-to-setup">筛选</button>
          </div>
          <div class="progress-track is-slim">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
        </div>

        <article class="question-card card" id="quiz-question-card">
          <div class="question-meta-row">
            <span class="badge badge-type">${escapeHtml(getQuestionTypeBadge(q))}</span>
            <span class="badge badge-${escapeHtml(q.mastery_level || 'familiar')}">${escapeHtml(MASTERY_LABELS[q.mastery_level] || '考点')}</span>
            <span class="badge badge-ability">${escapeHtml(ABILITY_LABELS[q.ability_dimension] || '知识')}</span>
            <a class="chapter-chip" href="#/chapters/${escapeHtml(q.code)}" title="前往本章精讲">
              第${escapeHtml(q.code)}章 · ${escapeHtml(q.chapter_title || '')}
            </a>
            ${
              prevRec?.wrongCount > 0
                ? `<span class="badge badge-trap tabular-nums">曾错 ${prevRec.wrongCount} 次</span>`
                : ''
            }
          </div>

          <button type="button" class="kp-tag-pill" data-action="open-kp">
            <span class="kp-pill-icon" aria-hidden="true">📖</span>
            <span class="kp-pill-text">考点：${renderInline(q.knowledge_tag || '本章核心考点')}</span>
            <span class="kp-pill-cta">查看悬浮知识点</span>
          </button>

          ${
            sharedOptsEntries.length > 0
              ? `
            <div class="shared-options-card">
              <div class="shared-options-head">
                <span class="shared-options-title">B 型配伍题 · 共用备选答案 A–E</span>
                ${bGroupMeta ? `<span class="badge badge-neutral tabular-nums">${escapeHtml(bGroupMeta)}</span>` : ''}
              </div>
              <div class="shared-options-list">
                ${sharedOptsEntries
                  .map(
                    ([k, v]) => `
                      <div class="shared-opt-item">
                        <span class="shared-opt-key">${escapeHtml(k)}</span>
                        <span class="shared-opt-val">${renderInline(v)}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <div class="question-stem reader-prose">
            ${renderRichText(q.stem || '')}
          </div>

          <div class="question-answer-area">
            ${renderAnswerAreaHtml(q, rState, isStudy)}
          </div>
        </article>

        ${showExplanation ? renderExplanationHtml(q, rState) : ''}

        <div class="quiz-thumb-bar" role="toolbar" aria-label="刷题快捷操作栏">
          <button type="button" class="thumb-btn" data-action="prev" ${currentIndex === 0 ? 'disabled' : ''}>
            <span class="thumb-icon" aria-hidden="true">←</span>
            <span class="thumb-label">上一题</span>
          </button>
          <button type="button" class="thumb-btn is-kp" data-action="toggle-kp">
            <span class="thumb-icon" aria-hidden="true">✨</span>
            <span class="thumb-label">知识点</span>
          </button>
          <button type="button" class="thumb-btn ${isBookmarked ? 'is-bookmarked' : ''}" data-action="toggle-bookmark" aria-pressed="${isBookmarked ? 'true' : 'false'}">
            <span class="thumb-icon" aria-hidden="true">${isBookmarked ? '★' : '☆'}</span>
            <span class="thumb-label">${isBookmarked ? '已收藏' : '收藏'}</span>
          </button>
          <button type="button" class="thumb-btn" data-action="open-sheet">
            <span class="thumb-icon" aria-hidden="true">▦</span>
            <span class="thumb-label tabular-nums">${currentIndex + 1}/${queue.length}</span>
          </button>
          <button type="button" class="thumb-btn is-primary" data-action="${isLast ? 'finish-round' : 'next'}">
            <span class="thumb-icon" aria-hidden="true">${isLast ? '✓' : '→'}</span>
            <span class="thumb-label">${isLast ? '小结' : '下一题'}</span>
          </button>
        </div>

        ${renderSheetModalHtml()}
      </div>
    `;
  }

  // ==================== ROUND SUMMARY ====================
  function renderSummary() {
    clearAutoNext();
    phase = 'summary';
    sheetOpen = false;

    ctx.setTopbar({
      title: '本轮刷题小结',
      meta: sessionTitle || '完成回顾',
      showBack: true,
      onBack: () => renderActive(),
    });

    let answered = 0;
    let correct = 0;
    let fuzzy = 0;
    let wrong = 0;
    const wrongQids = [];

    for (const q of queue) {
      const rs = roundState.get(q.id);
      if (!rs || (!rs.submitted && !rs.selfGrade)) continue;
      answered += 1;
      if (rs.selfGrade === 'fuzzy') {
        fuzzy += 1;
        wrongQids.push(q.id);
      } else if (rs.isCorrect === true || rs.selfGrade === 'mastered') {
        correct += 1;
      } else {
        wrong += 1;
        wrongQids.push(q.id);
      }
    }

    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;

    container.innerHTML = `
      <div class="quiz-summary-view page-container">
        <section class="summary-card card">
          <div class="summary-eyebrow">本轮复习小结</div>
          <h1 class="serif-heading summary-title">${escapeHtml(sessionTitle || '刷题完成')}</h1>
          <div class="summary-accuracy tabular-nums">
            <strong>${answered > 0 ? `${accuracy}%` : '—'}</strong>
            <span>本轮正确率</span>
          </div>

          <div class="stat-kpi-grid">
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">本轮题数</span>
              <strong class="stat-kpi-value tabular-nums">${queue.length}</strong>
            </div>
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">已作答</span>
              <strong class="stat-kpi-value tabular-nums">${answered}</strong>
            </div>
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">正确/掌握</span>
              <strong class="stat-kpi-value text-correct tabular-nums">${correct}</strong>
            </div>
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">答错/模糊</span>
              <strong class="stat-kpi-value text-trap tabular-nums">${wrong + fuzzy}</strong>
            </div>
          </div>

          <div class="summary-actions">
            ${
              wrongQids.length > 0
                ? `<button type="button" class="btn btn-primary btn-lg" data-action="retry-round-wrong">重刷本轮错题 (${wrongQids.length}题)</button>`
                : `<button type="button" class="btn btn-primary btn-lg" data-action="back-to-setup">开始新一轮刷题</button>`
            }
            <button type="button" class="btn btn-secondary" data-action="review-round">返回本轮题目</button>
            <a class="btn btn-ghost" href="#/home">返回首页</a>
          </div>
        </section>
      </div>
    `;

    // Attach wrongQids for retry button
    container._roundWrongQids = wrongQids;
  }

  // ==================== ACTIONS & INTERACTIONS ====================
  function goToIndex(idx) {
    clearAutoNext();
    if (idx < 0 || idx >= queue.length) return;
    currentIndex = idx;
    sheetOpen = false;
    renderActive();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function scheduleAutoNextIfEnabled(isCorrect) {
    const curSettings = store.getSettings ? store.getSettings() : {};
    if (isCorrect && curSettings.autoNextOnCorrect && currentIndex < queue.length - 1) {
      clearAutoNext();
      autoNextTimer = setTimeout(() => {
        autoNextTimer = null;
        if (phase === 'active' && !sheetOpen && !(ctx.floatingKP?.isOpen?.())) {
          goToIndex(currentIndex + 1);
        }
      }, 650);
    }
  }

  function handleSingleChoice(key) {
    const q = queue[currentIndex];
    if (!q || quizMode === 'study') return;
    const rs = getRoundItem(q.id);
    if (rs.submitted) return;

    const correctKey = String(q.answer || '').trim().toUpperCase();
    const isCorrect = key === correctKey;
    rs.selected = key;
    rs.submitted = true;
    rs.isCorrect = isCorrect;

    if (store.recordAnswer) {
      store.recordAnswer(q.id, { selected: key, isCorrect });
    }
    renderActive();
    scheduleAutoNextIfEnabled(isCorrect);
  }

  function handleMultiToggle(key) {
    const q = queue[currentIndex];
    if (!q || quizMode === 'study') return;
    const rs = getRoundItem(q.id);
    if (rs.submitted) return;

    const idx = rs.multiSelected.indexOf(key);
    if (idx >= 0) {
      rs.multiSelected.splice(idx, 1);
    } else {
      rs.multiSelected.push(key);
    }
    renderActive();
  }

  function handleMultiSubmit() {
    const q = queue[currentIndex];
    if (!q || quizMode === 'study') return;
    const rs = getRoundItem(q.id);
    if (rs.submitted || rs.multiSelected.length === 0) return;

    const chosen = rs.multiSelected.slice().sort().join('');
    const expected = normalizeMultiAnswer(q.answer);
    const isCorrect = chosen === expected;
    rs.selected = chosen;
    rs.submitted = true;
    rs.isCorrect = isCorrect;

    if (store.recordAnswer) {
      store.recordAnswer(q.id, { selected: chosen, isCorrect });
    }
    renderActive();
    scheduleAutoNextIfEnabled(isCorrect);
  }

  function handleJudge(val) {
    const q = queue[currentIndex];
    if (!q || quizMode === 'study') return;
    const rs = getRoundItem(q.id);
    if (rs.submitted) return;

    const correctVal = String(q.answer || '').trim();
    const isCorrect = val === correctVal;
    rs.selected = val;
    rs.submitted = true;
    rs.isCorrect = isCorrect;

    if (store.recordAnswer) {
      store.recordAnswer(q.id, { selected: val, isCorrect });
    }
    renderActive();
    scheduleAutoNextIfEnabled(isCorrect);
  }

  function handleRevealSubjective() {
    const q = queue[currentIndex];
    if (!q) return;
    const rs = getRoundItem(q.id);
    const scratchEl = container.querySelector('#subjective-scratch');
    if (scratchEl) rs.scratch = scratchEl.value;
    rs.revealed = true;
    renderActive();
  }

  function handleSelfGrade(grade) {
    const q = queue[currentIndex];
    if (!q) return;
    const rs = getRoundItem(q.id);
    const scratchEl = container.querySelector('#subjective-scratch');
    if (scratchEl) rs.scratch = scratchEl.value;
    rs.revealed = true;
    rs.submitted = true;
    rs.selfGrade = grade;
    rs.isCorrect = grade === 'mastered';

    if (store.recordAnswer) {
      store.recordAnswer(q.id, {
        selected: rs.scratch || grade,
        isCorrect: grade === 'mastered',
        selfGrade: grade,
      });
    }

    const toastMap = {
      mastered: '已标记为掌握',
      fuzzy: '已标记为模糊并收入错题本',
      unmastered: '已标记为未掌握并收入错题本',
    };
    showToast(toastMap[grade] || '已保存自评', grade === 'mastered' ? 'success' : 'info');
    renderActive();
    scheduleAutoNextIfEnabled(grade === 'mastered');
  }

  function onClick(e) {
    // Setup interactions
    if (phase === 'setup') {
      const pill = e.target.closest('[data-setup-field]');
      if (pill) {
        const field = pill.dataset.setupField;
        const val = pill.dataset.setupVal;
        setupFilters[field] = field === 'limit' ? Number(val) : val;
        renderSetup();
        return;
      }

      const preset = e.target.closest('[data-preset]');
      if (preset) {
        const key = preset.dataset.preset;
        setupFilters = {
          system: 'all',
          chapter: 'all',
          teaching_mode: 'all',
          mastery_level: 'all',
          ability_dimension: 'all',
          question_type: 'all',
          status: 'all',
          order: 'sequential',
          limit: 0,
          mode: setupFilters.mode,
        };
        if (key === 'unanswered20') {
          startSession({
            random: 20,
            order: 'random',
            prioritizeUnanswered: true,
            mode: setupFilters.mode,
            title: '未做优先随机20题',
          });
          return;
        }
        if (key === 'master') setupFilters.mastery_level = 'master';
        if (key === 'application') setupFilters.ability_dimension = 'application';
        if (key === 'wrong') setupFilters.status = 'wrong';
        if (key === 'bookmarked') setupFilters.status = 'bookmarked';
        if (key === 'subjective') {
          const subjIds = allQuestions.filter((q) => isSubjective(q)).map((q) => q.id);
          startSession({ qids: subjIds, mode: setupFilters.mode, title: '全部主观题专项' });
          return;
        }
        renderSetup();
        return;
      }

      if (e.target.closest('#btn-setup-reset')) {
        setupFilters = {
          system: 'all',
          chapter: 'all',
          teaching_mode: 'all',
          mastery_level: 'all',
          ability_dimension: 'all',
          question_type: 'all',
          status: 'all',
          order: 'sequential',
          limit: 0,
          mode: 'practice',
        };
        renderSetup();
        return;
      }

      if (e.target.closest('#btn-setup-start')) {
        startSession({ ...setupFilters });
        return;
      }
      return;
    }

    // Summary interactions
    if (phase === 'summary') {
      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      const act = actionEl.dataset.action;
      if (act === 'retry-round-wrong') {
        const wrongQids = container._roundWrongQids || [];
        startSession({
          qids: wrongQids,
          mode: 'practice',
          title: `${sessionTitle} · 错题复刷`,
        });
      } else if (act === 'review-round') {
        currentIndex = 0;
        renderActive();
      } else if (act === 'back-to-setup') {
        renderSetup();
      }
      return;
    }

    // Active workspace interactions
    const q = queue[currentIndex];
    if (!q) return;

    const modeBtn = e.target.closest('[data-set-mode]');
    if (modeBtn) {
      clearAutoNext();
      const newMode = modeBtn.dataset.setMode;
      if (newMode !== quizMode) {
        quizMode = newMode;
        if (store.updateSettings) store.updateSettings({ quizMode });
        renderActive();
      }
      return;
    }

    const optBtn = e.target.closest('[data-option-key]');
    if (optBtn && !optBtn.disabled) {
      handleSingleChoice(optBtn.dataset.optionKey);
      return;
    }

    const multiBtn = e.target.closest('[data-multi-key]');
    if (multiBtn && !multiBtn.disabled) {
      handleMultiToggle(multiBtn.dataset.multiKey);
      return;
    }

    const judgeBtn = e.target.closest('[data-judge-val]');
    if (judgeBtn && !judgeBtn.disabled) {
      handleJudge(judgeBtn.dataset.judgeVal);
      return;
    }

    const gradeBtn = e.target.closest('[data-self-grade]');
    if (gradeBtn) {
      handleSelfGrade(gradeBtn.dataset.selfGrade);
      return;
    }

    const jumpBtn = e.target.closest('[data-jump-idx]');
    if (jumpBtn) {
      goToIndex(Number(jumpBtn.dataset.jumpIdx));
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const act = actionEl.dataset.action;
    if (act === 'submit-multi') {
      handleMultiSubmit();
    } else if (act === 'reveal-subjective') {
      handleRevealSubjective();
    } else if (act === 'prev') {
      goToIndex(currentIndex - 1);
    } else if (act === 'next') {
      goToIndex(currentIndex + 1);
    } else if (act === 'open-kp') {
      clearAutoNext();
      ctx.floatingKP?.openForQuestion?.(q);
    } else if (act === 'toggle-kp') {
      clearAutoNext();
      ctx.floatingKP?.toggleForQuestion?.(q);
    } else if (act === 'toggle-bookmark') {
      if (store.toggleBookmark) {
        const nowBm = store.toggleBookmark(q.id);
        showToast(nowBm ? '已加入收藏夹' : '已取消收藏', 'info');
        renderActive();
      }
    } else if (act === 'open-sheet') {
      clearAutoNext();
      sheetOpen = true;
      renderActive();
    } else if (act === 'close-sheet') {
      if (e.target === actionEl || actionEl.tagName === 'BUTTON') {
        sheetOpen = false;
        renderActive();
      }
    } else if (act === 'finish-round') {
      renderSummary();
    } else if (act === 'back-to-setup') {
      clearAutoNext();
      renderSetup();
    } else if (act === 'toggle-note') {
      clearAutoNext();
      const rs = getRoundItem(q.id);
      rs.noteOpen = !rs.noteOpen;
      const editor = container.querySelector('#quiz-note-editor');
      if (editor) {
        editor.classList.toggle('is-hidden', !rs.noteOpen);
        if (rs.noteOpen) {
          editor.querySelector('textarea')?.focus();
        }
      }
    } else if (act === 'save-note') {
      const ta = container.querySelector('#quiz-note-textarea');
      if (ta && store.setNote) {
        store.setNote(q.id, ta.value.trim());
        const hint = container.querySelector('#quiz-note-hint');
        if (hint) hint.textContent = ta.value.trim() ? '笔记已保存 ✓' : '已清空笔记';
        showToast('个人笔记已保存', 'success');
      }
    }
  }

  function onChange(e) {
    if (phase !== 'setup') return;
    if (e.target.id === 'setup-system-select') {
      setupFilters.system = e.target.value;
      setupFilters.chapter = 'all';
      renderSetup();
    } else if (e.target.id === 'setup-chapter-select') {
      setupFilters.chapter = e.target.value;
      if (setupFilters.chapter !== 'all') {
        const ch = chaptersByCode.get(setupFilters.chapter);
        if (ch?.system_id) setupFilters.system = ch.system_id;
      }
      renderSetup();
    }
  }

  function onInput(e) {
    if (phase === 'active' && e.target.id === 'subjective-scratch') {
      const q = queue[currentIndex];
      if (q) {
        getRoundItem(q.id).scratch = e.target.value;
      }
    }
  }

  // Touch swipe support on mobile (gated so vertical scroll / text selection never misfires)
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let touchTracking = false;

  function onTouchStart(e) {
    if (phase !== 'active' || sheetOpen || e.touches.length !== 1) {
      touchTracking = false;
      return;
    }
    const target = e.target;
    if (target.closest('textarea, input, select, .sheet-modal')) {
      touchTracking = false;
      return;
    }
    const card = target.closest('#quiz-question-card');
    if (!card) {
      touchTracking = false;
      return;
    }
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchStartTime = Date.now();
    touchTracking = true;
  }

  function onTouchEnd(e) {
    if (!touchTracking || phase !== 'active' || sheetOpen) return;
    touchTracking = false;

    const sel = window.getSelection ? window.getSelection().toString() : '';
    if (sel && sel.length > 0) return;

    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;
    const dt = Date.now() - touchStartTime;

    if (dt < 750 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) {
      if (dx < 0 && currentIndex < queue.length - 1) {
        goToIndex(currentIndex + 1);
      } else if (dx > 0 && currentIndex > 0) {
        goToIndex(currentIndex - 1);
      }
    }
  }

  // Keyboard shortcuts on tablet/desktop
  function onKeyDown(e) {
    if (phase !== 'active') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) {
      return;
    }
    // Skip if search modal or settings drawer is open
    if (document.querySelector('#search-modal-root .is-open, #settings-drawer-root .is-open')) {
      return;
    }

    if (sheetOpen) {
      if (e.key === 'Escape') {
        sheetOpen = false;
        renderActive();
      }
      return;
    }

    const q = queue[currentIndex];
    if (!q) return;

    if (e.key === 'ArrowLeft') {
      if (currentIndex > 0) {
        e.preventDefault();
        goToIndex(currentIndex - 1);
      }
      return;
    }
    if (e.key === 'ArrowRight') {
      if (currentIndex < queue.length - 1) {
        e.preventDefault();
        goToIndex(currentIndex + 1);
      }
      return;
    }
    if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      clearAutoNext();
      ctx.floatingKP?.toggleForQuestion?.(q);
      return;
    }

    const letters = ['A', 'B', 'C', 'D', 'E'];
    if (e.key >= '1' && e.key <= '5') {
      const idx = Number(e.key) - 1;
      if (q.question_type === 'single_choice') {
        const opts = q.options || q.shared_options || {};
        const letter = letters[idx];
        if (opts[letter]) {
          e.preventDefault();
          handleSingleChoice(letter);
        }
      } else if (q.question_type === 'multiple_choice') {
        const opts = q.options || q.shared_options || {};
        const letter = letters[idx];
        if (opts[letter]) {
          e.preventDefault();
          handleMultiToggle(letter);
        }
      } else if (q.question_type === 'judge' && (e.key === '1' || e.key === '2')) {
        e.preventDefault();
        handleJudge(e.key === '1' ? '√' : '×');
      }
      return;
    }

    if (e.key === 'Enter') {
      const rs = getRoundItem(q.id);
      if (q.question_type === 'multiple_choice' && !rs.submitted && rs.multiSelected.length > 0) {
        e.preventDefault();
        handleMultiSubmit();
      } else if (isSubjective(q) && !rs.revealed && quizMode === 'practice') {
        e.preventDefault();
        handleRevealSubjective();
      }
    }
  }

  container.addEventListener('click', onClick);
  container.addEventListener('change', onChange);
  container.addEventListener('input', onInput);
  container.addEventListener('touchstart', onTouchStart, { passive: true });
  container.addEventListener('touchend', onTouchEnd, { passive: true });
  window.addEventListener('keydown', onKeyDown);

  if (initial.autoStart) {
    startSession(initial.config);
  } else {
    renderSetup();
  }

  return () => {
    clearAutoNext();
    container.removeEventListener('click', onClick);
    container.removeEventListener('change', onChange);
    container.removeEventListener('input', onInput);
    container.removeEventListener('touchstart', onTouchStart);
    container.removeEventListener('touchend', onTouchEnd);
    window.removeEventListener('keydown', onKeyDown);
  };
}
