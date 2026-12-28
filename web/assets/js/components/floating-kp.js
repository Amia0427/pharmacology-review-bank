/**
 * floating-kp.js — Signature Floating Knowledge-Point Window.
 *
 * Responsive dual-mode study assistant aligned with `floating.css`:
 * - Mobile (< 768px): Frosted-glass bottom sheet with touch/pointer drag handle,
 *   snapping smoothly to half (56vh), full (92vh), or close on downward swipe.
 * - Tablet / Desktop (>= 768px): Draggable non-modal floating glass card
 *   constrained to viewport bounds, remembering position across open/close.
 * - Docked Split Mode (>= 900px): One-click dock into `#kp-dock-slot` with
 *   `#app-shell.kp-docked` for side-by-side question solving + study.
 * - Live Question Sync: `syncQuestion(q)` seamlessly refreshes matched traps,
 *   mnemonics, twists, textbook KPs, and syllabus outline on question change.
 */

import { loadGuides, loadKnowledgePoints, getChapterMeta } from '../data.js';
import { store, showToast } from '../store.js';
import { escapeHtml, renderInline, renderRichText, highlightTerms } from '../richtext.js';
import { matchKnowledgeForQuestion } from '../matcher.js';

const MASTERY_LABELS = {
  master: '掌握',
  familiar: '熟悉',
  understand: '了解',
};

const OUTLINE_SECTIONS = [
  { key: 'master', label: '掌握（核心必考）', tone: 'master' },
  { key: 'familiar', label: '熟悉（高频重点）', tone: 'familiar' },
  { key: 'understand', label: '了解（基础认知）', tone: 'understand' },
  { key: 'key_points', label: '本章重点', tone: 'key' },
  { key: 'difficult_points', label: '本章难点', tone: 'diff' },
];

const state = {
  initialized: false,
  open: false,
  mode: 'chapter', // 'question' | 'chapter'
  chapterCode: null,
  question: null,
  guide: null,
  kps: [],
  matchResult: null,
  activeTab: 'guide', // 'guide' | 'textbook' | 'outline'
  textbookQuery: '',
  sheetSnap: 'half', // 'half' | 'full'
  floatPos: null,    // { left, top }
  loadSeq: 0,
  navigateFn: null,
  resizeTimer: null,
  lastLayoutMode: null, // 'sheet' | 'float' | 'docked'
};

function normalizeCode(code) {
  if (code === null || code === undefined) return '';
  const s = String(code).trim();
  return /^\d+$/.test(s) ? s.padStart(2, '0') : s;
}

function getLayoutMode() {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1024;
  if (w < 768) return 'sheet';
  if (w >= 900 && store.getSettings().kpDocked) return 'docked';
  return 'float';
}

function canDock() {
  return typeof window !== 'undefined' && window.innerWidth >= 900;
}

function getRoots() {
  return {
    shell: document.getElementById('app-shell'),
    dockSlot: document.getElementById('kp-dock-slot'),
    floatRoot: document.getElementById('floating-kp-root'),
  };
}

function navigateTo(hash) {
  if (typeof state.navigateFn === 'function') {
    state.navigateFn(hash);
  } else {
    window.location.hash = hash;
  }
}

function clampFloatPos(pos, panelWidth = 420, panelHeight = 520) {
  const margin = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxLeft = Math.max(margin, vw - Math.min(panelWidth, vw - margin * 2) - margin);
  const maxTop = Math.max(margin, vh - Math.min(panelHeight, vh - margin * 2) - margin);
  return {
    left: Math.min(Math.max(margin, pos.left), maxLeft),
    top: Math.min(Math.max(margin, pos.top), maxTop),
  };
}

function getDefaultFloatPos() {
  const w = Math.min(420, window.innerWidth - 24);
  return clampFloatPos({
    left: window.innerWidth - w - 24,
    top: 76,
  });
}

function renderWithHL(rawHtml, terms) {
  return terms && terms.length > 0 ? highlightTerms(rawHtml, terms) : rawHtml;
}

function renderTrapCard(trap, keywords, isMatched) {
  const hl = isMatched ? keywords : [];
  return `
    <article class="kp-card is-trap-card ${isMatched ? 'is-matched' : ''}">
      <div class="kp-card-head">
        <h4 class="kp-card-title">${renderWithHL(renderInline(trap.topic || ''), hl)}</h4>
        ${isMatched ? '<span class="kp-match-badge">本题高相关</span>' : ''}
      </div>
      <div class="kp-card-body">
        ${
          trap.confusion
            ? `<div class="kp-trap-row"><strong style="color:var(--trap);">易混直觉：</strong>${renderWithHL(renderInline(trap.confusion), hl)}</div>`
            : ''
        }
        ${
          trap.clarification
            ? `<div class="kp-trap-row" style="margin-top:4px;"><strong style="color:var(--accent);">精准鉴别：</strong>${renderWithHL(renderInline(trap.clarification), hl)}</div>`
            : ''
        }
      </div>
    </article>
  `;
}

function renderMnemonicCard(mn, keywords, isMatched) {
  const hl = isMatched ? keywords : [];
  return `
    <article class="kp-card kp-card-mnemonic ${isMatched ? 'is-matched' : ''}">
      <div class="kp-card-head">
        <h4 class="kp-card-title">${renderWithHL(renderInline(mn.title || '速记口诀'), hl)}</h4>
        ${isMatched ? '<span class="kp-match-badge">本题高相关</span>' : ''}
      </div>
      ${
        mn.formula
          ? `<div class="kp-card-body" style="padding:8px 10px;border-radius:8px;background:var(--accent-softer);color:var(--accent);font-weight:600;">${renderWithHL(renderInline(mn.formula), hl)}</div>`
          : ''
      }
      ${
        mn.breakdown
          ? `<div class="kp-card-body">${renderWithHL(renderRichText(mn.breakdown), hl)}</div>`
          : ''
      }
    </article>
  `;
}

function renderTwistCard(tw, keywords, isMatched) {
  const hl = isMatched ? keywords : [];
  return `
    <article class="kp-card kp-card-twist ${isMatched ? 'is-matched' : ''}">
      <div class="kp-card-head">
        <h4 class="kp-card-title">${renderWithHL(renderInline(tw.pattern_name || '变形套路'), hl)}</h4>
        ${isMatched ? '<span class="kp-match-badge">本题高相关</span>' : ''}
      </div>
      <div class="kp-card-body">
        ${
          tw.how_it_twists
            ? `<div><strong style="color:var(--trap);">常见变形：</strong>${renderWithHL(renderInline(tw.how_it_twists), hl)}</div>`
            : ''
        }
        ${
          tw.counter_strategy
            ? `<div style="margin-top:4px;"><strong style="color:var(--accent);">反制策略：</strong>${renderWithHL(renderInline(tw.counter_strategy), hl)}</div>`
            : ''
        }
      </div>
    </article>
  `;
}

function renderGuideTab() {
  const guide = state.guide;
  if (!guide || !guide.study_guide) {
    return `<div class="kp-card"><div class="kp-card-body">暂无本章精讲内容</div></div>`;
  }
  const sg = guide.study_guide;
  const m = state.matchResult || {
    keywords: [],
    matchedTraps: [],
    otherTraps: sg.common_traps || [],
    matchedMnemonics: [],
    otherMnemonics: sg.mnemonics || [],
    matchedTwists: [],
    otherTwists: sg.twist_patterns || [],
  };

  const hasMatched =
    m.matchedTraps.length + m.matchedMnemonics.length + m.matchedTwists.length > 0;
  const otherTotal =
    m.otherTraps.length + m.otherMnemonics.length + m.otherTwists.length;

  let html = '';

  if (state.mode === 'question' && hasMatched) {
    if (m.matchedTraps.length > 0) {
      html += `<div class="kp-section-title"><span>高相关易错陷阱</span><span>${m.matchedTraps.length} 条</span></div>`;
      html += m.matchedTraps.map((t) => renderTrapCard(t, m.keywords, true)).join('');
    }
    if (m.matchedMnemonics.length > 0) {
      html += `<div class="kp-section-title"><span>高相关速记口诀</span><span>${m.matchedMnemonics.length} 条</span></div>`;
      html += m.matchedMnemonics.map((mn) => renderMnemonicCard(mn, m.keywords, true)).join('');
    }
    if (m.matchedTwists.length > 0) {
      html += `<div class="kp-section-title"><span>高相关变形套路</span><span>${m.matchedTwists.length} 条</span></div>`;
      html += m.matchedTwists.map((tw) => renderTwistCard(tw, m.keywords, true)).join('');
    }
  } else if (state.mode === 'question') {
    html += `<div class="kp-card"><div class="kp-card-body">未在单条易错/口诀中命中强相关项，已为你展开本章核心主线精讲，亦可切换至「教材原文」检索细节。</div></div>`;
  }

  // Collapsible core summary
  const openSummary = state.mode === 'chapter' || !hasMatched;
  if (sg.core_summary) {
    html += `
      <details class="kp-details" ${openSummary ? 'open' : ''}>
        <summary>本章核心主线精讲</summary>
        <div class="kp-details-body kp-card-body">
          ${renderWithHL(renderRichText(sg.core_summary), state.mode === 'question' ? m.keywords : [])}
        </div>
      </details>
    `;
  }

  // Remaining chapter traps / mnemonics / twists
  if (otherTotal > 0) {
    const label =
      state.mode === 'question' && hasMatched
        ? `本章其余易错 / 口诀 / 变形（${otherTotal} 条）`
        : `本章全部易错 / 口诀 / 变形（${otherTotal} 条）`;
    const openOthers = state.mode === 'chapter';
    html += `
      <details class="kp-details" ${openOthers ? 'open' : ''}>
        <summary>${escapeHtml(label)}</summary>
        <div class="kp-details-body">
          ${m.otherTraps.length ? `<div class="kp-section-title"><span>易错陷阱</span><span>${m.otherTraps.length}</span></div>${m.otherTraps.map((t) => renderTrapCard(t, [], false)).join('')}` : ''}
          ${m.otherMnemonics.length ? `<div class="kp-section-title"><span>速记口诀</span><span>${m.otherMnemonics.length}</span></div>${m.otherMnemonics.map((mn) => renderMnemonicCard(mn, [], false)).join('')}` : ''}
          ${m.otherTwists.length ? `<div class="kp-section-title"><span>变形套路</span><span>${m.otherTwists.length}</span></div>${m.otherTwists.map((tw) => renderTwistCard(tw, [], false)).join('')}` : ''}
        </div>
      </details>
    `;
  }

  return html;
}

function renderTextbookTab() {
  const m = state.matchResult || { keywords: [], matchedKps: [], otherKps: state.kps || [] };
  const query = state.textbookQuery.trim();
  const qLower = query.toLowerCase();

  const allOrdered = [
    ...m.matchedKps.map((kp) => ({ kp, isMatched: true })),
    ...m.otherKps.map((kp) => ({ kp, isMatched: false })),
  ];

  const filtered = query
    ? allOrdered.filter(({ kp }) => {
        const hay = `${kp.heading || ''} ${(kp.section_path || []).join(' ')} ${kp.content || ''}`.toLowerCase();
        return hay.includes(qLower);
      })
    : allOrdered;

  const hlTerms = query ? [query, ...m.keywords] : m.keywords;

  const listHtml =
    filtered.length > 0
      ? filtered
          .map(({ kp, isMatched }) => {
            const pathText = Array.isArray(kp.section_path) ? kp.section_path.join(' · ') : '';
            const useTerms = isMatched || query ? hlTerms : [];
            return `
              <article class="kp-card ${isMatched ? 'is-matched' : ''}">
                <div class="kp-card-head">
                  <div>
                    ${pathText ? `<div class="kp-card-path">${escapeHtml(pathText)}</div>` : ''}
                    <h4 class="kp-card-title">${renderWithHL(renderInline(kp.heading || '教材要点'), useTerms)}</h4>
                  </div>
                  ${isMatched ? '<span class="kp-match-badge">本题高相关</span>' : ''}
                </div>
                <div class="kp-card-body">
                  ${renderWithHL(renderRichText(kp.content || ''), useTerms)}
                </div>
              </article>
            `;
          })
          .join('')
      : `<div class="kp-card"><div class="kp-card-body">未在当前章教材原文中找到 “${escapeHtml(query)}”</div></div>`;

  return `
    <div class="kp-filter-wrap">
      <input
        type="search"
        class="kp-filter-input"
        data-kp-filter
        value="${escapeHtml(state.textbookQuery)}"
        placeholder="筛查本章教材原文（共 ${allOrdered.length} 条）…"
        aria-label="筛查本章教材原文"
      />
    </div>
    ${listHtml}
  `;
}

function renderOutlineTab() {
  const outline = state.guide?.syllabus_outline;
  if (!outline) {
    return `<div class="kp-card"><div class="kp-card-body">暂无本章考纲信息</div></div>`;
  }
  const activeLevel = state.matchResult?.masteryKey || state.question?.mastery_level || null;

  return OUTLINE_SECTIONS.map((sec) => {
    const items = Array.isArray(outline[sec.key]) ? outline[sec.key] : [];
    const isCurrent = Boolean(activeLevel && sec.key === activeLevel);
    return `
      <section class="kp-outline-group ${isCurrent ? 'is-active-level' : ''}">
        <div class="kp-outline-label">
          <span>${escapeHtml(sec.label)}</span>
          ${isCurrent ? '<span class="kp-match-badge">当前题要求层级</span>' : ''}
        </div>
        ${
          items.length > 0
            ? `<ul class="kp-outline-list">${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`
            : `<div class="kp-card-body" style="font-size:12.5px;color:var(--text-tertiary);">本项无单独要求</div>`
        }
      </section>
    `;
  }).join('');
}

function buildPanelHtml(layoutMode) {
  const code = state.chapterCode || '00';
  const meta = getChapterMeta(code);
  const title = state.guide?.title || (meta && !meta.then ? meta.title : `第${code}章`);
  const teachingMode = state.guide?.teaching_mode || (meta && !meta.then ? meta.teaching_mode : null);
  const m = state.matchResult;
  const kpCount = state.kps.length;
  const matchedGuideCount = m
    ? m.matchedTraps.length + m.matchedMnemonics.length + m.matchedTwists.length
    : 0;
  const matchedKpCount = m ? m.matchedKps.length : 0;

  const isSheet = layoutMode === 'sheet';
  const isDocked = layoutMode === 'docked';
  const dockable = canDock();

  const panelClasses = [
    'kp-panel',
    'is-open',
    isSheet ? `snap-${state.sheetSnap}` : '',
    isDocked ? 'is-docked' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const focusBanner =
    state.mode === 'question' && state.question
      ? `
        <div class="kp-focus-banner">
          <span class="kp-focus-tag">🏷 ${renderInline(state.question.knowledge_tag || '当前题考点')}</span>
          ${
            state.question.mastery_level
              ? `<span class="kp-match-badge">${escapeHtml(MASTERY_LABELS[state.question.mastery_level] || state.question.mastery_level)}</span>`
              : ''
          }
          <span>命中 ${matchedGuideCount} 精讲 · ${matchedKpCount} 原文</span>
        </div>
      `
      : '';

  let bodyHtml = '';
  if (!state.guide) {
    bodyHtml = `<div class="kp-card"><div class="kp-card-body">正在载入第${escapeHtml(code)}章知识点…</div></div>`;
  } else if (state.activeTab === 'guide') {
    bodyHtml = renderGuideTab();
  } else if (state.activeTab === 'textbook') {
    bodyHtml = renderTextbookTab();
  } else {
    bodyHtml = renderOutlineTab();
  }

  return `
    ${isSheet ? '<div class="kp-backdrop is-open" data-kp-backdrop></div>' : ''}
    <section
      class="${panelClasses}"
      data-kp-panel
      role="${isSheet ? 'dialog' : 'complementary'}"
      aria-label="知识点关联浮窗"
    >
      ${isSheet ? '<div class="kp-drag-handle" data-kp-drag-handle title="上下拖动或轻点切换展开"></div>' : ''}
      <header class="kp-header" data-kp-header>
        <div class="kp-title-wrap">
          <div class="kp-eyebrow">
            <span>第${escapeHtml(code)}章</span>
            ${teachingMode ? `<span>· ${teachingMode === 'lecture' ? '大课讲授' : '自主学习'}</span>` : ''}
          </div>
          <h3 class="kp-title">${escapeHtml(title)}</h3>
          ${
            state.mode === 'question'
              ? '<div class="kp-subtitle">智能联动当前题目 · 切题自动更新</div>'
              : '<div class="kp-subtitle">章节精讲与教材原文速查</div>'
          }
        </div>
        <div class="kp-header-actions">
          ${
            isSheet
              ? `<button type="button" class="kp-action-btn" data-kp-snap-toggle title="${state.sheetSnap === 'full' ? '还原半屏' : '展开全屏'}" aria-label="切换展开高度">${state.sheetSnap === 'full' ? '半屏' : '全屏'}</button>`
              : ''
          }
          ${
            dockable
              ? `<button type="button" class="kp-action-btn kp-dock-toggle ${isDocked ? 'is-active' : ''}" data-kp-dock-toggle title="${isDocked ? '切换为自由悬浮窗' : '停靠至右侧分屏'}">${isDocked ? '悬浮模式' : '停靠侧栏'}</button>`
              : ''
          }
          <button type="button" class="kp-action-btn" data-kp-close aria-label="关闭知识点浮窗" title="关闭 (Esc)">✕</button>
        </div>
      </header>

      ${focusBanner}

      <div class="kp-tabs" role="tablist" aria-label="知识点标签">
        <button type="button" role="tab" class="kp-tab ${state.activeTab === 'guide' ? 'is-active' : ''}" aria-selected="${state.activeTab === 'guide'}" data-kp-tab="guide">
          <span>精讲与口诀</span>
          ${matchedGuideCount > 0 && state.mode === 'question' ? `<span class="kp-tab-count">${matchedGuideCount}</span>` : ''}
        </button>
        <button type="button" role="tab" class="kp-tab ${state.activeTab === 'textbook' ? 'is-active' : ''}" aria-selected="${state.activeTab === 'textbook'}" data-kp-tab="textbook">
          <span>教材原文</span>
          <span class="kp-tab-count">${kpCount}</span>
        </button>
        <button type="button" role="tab" class="kp-tab ${state.activeTab === 'outline' ? 'is-active' : ''}" aria-selected="${state.activeTab === 'outline'}" data-kp-tab="outline">
          <span>考纲要求</span>
        </button>
      </div>

      <div class="kp-body" data-kp-body>
        ${bodyHtml}
      </div>

      <footer class="kp-footer">
        <span style="color:var(--text-tertiary);font-size:12px;">${state.mode === 'question' ? '点击题干考点标签亦可随时唤出' : '支持实时关键词筛查'}</span>
        <a href="#/chapters/${escapeHtml(code)}" class="kp-footer-link" data-kp-goto-chapter>前往本章完整精讲 →</a>
      </footer>
    </section>
  `;
}

function attachMobileSheetDrag(panel, dragTargets) {
  let dragging = false;
  let pointerId = null;
  let startY = 0;
  let startHeight = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocityY = 0;
  let moved = false;

  const onPointerDown = (e) => {
    if (e.target.closest('button, a, input')) return;
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    startY = e.clientY;
    lastY = e.clientY;
    lastTime = performance.now();
    velocityY = 0;
    startHeight = panel.getBoundingClientRect().height;
    panel.classList.add('is-dragging');
    panel.style.height = `${startHeight}px`;
    try {
      e.currentTarget.setPointerCapture(pointerId);
    } catch {
      // ignore
    }
  };

  const onPointerMove = (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const now = performance.now();
    const dyTotal = e.clientY - startY;
    if (Math.abs(dyTotal) > 6) moved = true;
    const dt = Math.max(1, now - lastTime);
    velocityY = (e.clientY - lastY) / dt;
    lastY = e.clientY;
    lastTime = now;

    const vh = window.innerHeight;
    const nextHeight = Math.max(120, Math.min(vh * 0.94, startHeight - dyTotal));
    panel.style.height = `${nextHeight}px`;
  };

  const onPointerEnd = (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    panel.classList.remove('is-dragging');
    const finalHeight = panel.getBoundingClientRect().height;
    const dyTotal = e.clientY - startY;
    panel.style.height = '';

    // Tap on drag handle toggles half <-> full
    if (!moved && e.currentTarget.hasAttribute('data-kp-drag-handle')) {
      state.sheetSnap = state.sheetSnap === 'half' ? 'full' : 'half';
      panel.classList.toggle('snap-half', state.sheetSnap === 'half');
      panel.classList.toggle('snap-full', state.sheetSnap === 'full');
      const btn = panel.querySelector('[data-kp-snap-toggle]');
      if (btn) btn.textContent = state.sheetSnap === 'full' ? '半屏' : '全屏';
      return;
    }

    const vh = window.innerHeight;
    const swipedDownToClose =
      velocityY > 0.55 ||
      (state.sheetSnap === 'half' && dyTotal > 90) ||
      finalHeight < vh * 0.3;

    if (swipedDownToClose) {
      floatingKP.close();
      return;
    }

    if (velocityY < -0.5 || finalHeight >= vh * 0.72) {
      state.sheetSnap = 'full';
    } else {
      state.sheetSnap = 'half';
    }
    panel.classList.toggle('snap-half', state.sheetSnap === 'half');
    panel.classList.toggle('snap-full', state.sheetSnap === 'full');
    const btn = panel.querySelector('[data-kp-snap-toggle]');
    if (btn) btn.textContent = state.sheetSnap === 'full' ? '半屏' : '全屏';
  };

  for (const el of dragTargets) {
    if (!el) continue;
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerEnd);
    el.addEventListener('pointercancel', onPointerEnd);
  }
}

function attachFloatDrag(panel, header) {
  if (!header) return;
  let dragging = false;
  let pointerId = null;
  let offsetX = 0;
  let offsetY = 0;

  header.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input')) return;
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    pointerId = e.pointerId;
    const rect = panel.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    panel.classList.add('is-dragging');
    try {
      header.setPointerCapture(pointerId);
    } catch {
      // ignore
    }
    e.preventDefault();
  });

  header.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const rect = panel.getBoundingClientRect();
    const clamped = clampFloatPos(
      { left: e.clientX - offsetX, top: e.clientY - offsetY },
      rect.width,
      rect.height
    );
    state.floatPos = clamped;
    panel.style.left = `${clamped.left}px`;
    panel.style.top = `${clamped.top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  });

  const stopDrag = (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    panel.classList.remove('is-dragging');
  };

  header.addEventListener('pointerup', stopDrag);
  header.addEventListener('pointercancel', stopDrag);
}

function bindPanelInteractions(container, layoutMode) {
  const panel = container.querySelector('[data-kp-panel]');
  if (!panel) return;

  if (layoutMode === 'float') {
    const pos = state.floatPos ? clampFloatPos(state.floatPos) : getDefaultFloatPos();
    state.floatPos = pos;
    panel.style.left = `${pos.left}px`;
    panel.style.top = `${pos.top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    attachFloatDrag(panel, panel.querySelector('[data-kp-header]'));
  } else if (layoutMode === 'sheet') {
    attachMobileSheetDrag(panel, [
      panel.querySelector('[data-kp-drag-handle]'),
      panel.querySelector('[data-kp-header]'),
    ]);
  }

  const backdrop = container.querySelector('[data-kp-backdrop]');
  if (backdrop) {
    backdrop.addEventListener('click', () => floatingKP.close());
  }

  panel.querySelector('[data-kp-close]')?.addEventListener('click', () => {
    floatingKP.close();
  });

  panel.querySelector('[data-kp-snap-toggle]')?.addEventListener('click', () => {
    state.sheetSnap = state.sheetSnap === 'full' ? 'half' : 'full';
    panel.classList.toggle('snap-half', state.sheetSnap === 'half');
    panel.classList.toggle('snap-full', state.sheetSnap === 'full');
    const btn = panel.querySelector('[data-kp-snap-toggle]');
    if (btn) btn.textContent = state.sheetSnap === 'full' ? '半屏' : '全屏';
  });

  panel.querySelector('[data-kp-dock-toggle]')?.addEventListener('click', () => {
    const nextDocked = !store.getSettings().kpDocked;
    store.updateSettings({ kpDocked: nextDocked });
    render();
    showToast(nextDocked ? '已停靠至右侧分屏，可边做题边对照' : '已切换为自由悬浮模式', 'info');
  });

  panel.querySelectorAll('[data-kp-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const nextTab = tabBtn.getAttribute('data-kp-tab');
      if (!nextTab || nextTab === state.activeTab) return;
      state.activeTab = nextTab;
      render();
    });
  });

  const bindTextbookFilter = () => {
    const filterInput = panel.querySelector('[data-kp-filter]');
    if (!filterInput) return;
    filterInput.addEventListener('input', (e) => {
      state.textbookQuery = e.target.value;
      const bodyEl = panel.querySelector('[data-kp-body]');
      if (!bodyEl) return;
      const caret = filterInput.selectionStart;
      bodyEl.innerHTML = renderTextbookTab();
      const newInput = bodyEl.querySelector('[data-kp-filter]');
      if (newInput) {
        newInput.focus();
        try {
          newInput.setSelectionRange(caret, caret);
        } catch {
          // ignore
        }
      }
      bindTextbookFilter();
    });
  };
  bindTextbookFilter();

  panel.querySelector('[data-kp-goto-chapter]')?.addEventListener('click', (e) => {
    e.preventDefault();
    const code = state.chapterCode || '00';
    if (layoutMode === 'sheet') {
      floatingKP.close();
    }
    navigateTo(`#/chapters/${code}`);
  });
}

function render() {
  const { shell, dockSlot, floatRoot } = getRoots();
  if (!floatRoot) return;

  if (!state.open) {
    shell?.classList.remove('kp-docked');
    if (dockSlot) dockSlot.innerHTML = '';
    floatRoot.innerHTML = '';
    state.lastLayoutMode = null;
    return;
  }

  const layoutMode = getLayoutMode();
  state.lastLayoutMode = layoutMode;
  const html = buildPanelHtml(layoutMode);

  if (layoutMode === 'docked' && dockSlot) {
    floatRoot.innerHTML = '';
    dockSlot.innerHTML = html;
    shell?.classList.add('kp-docked');
    bindPanelInteractions(dockSlot, layoutMode);
  } else {
    shell?.classList.remove('kp-docked');
    if (dockSlot) dockSlot.innerHTML = '';
    floatRoot.innerHTML = html;
    bindPanelInteractions(floatRoot, layoutMode);
  }
}

async function loadAndMatch(code, question) {
  const seq = ++state.loadSeq;
  const padded = normalizeCode(code);
  state.chapterCode = padded;
  state.question = question || null;
  state.mode = question ? 'question' : 'chapter';

  if (!state.guide || normalizeCode(state.guide.code) !== padded) {
    state.guide = null;
    state.kps = [];
    state.matchResult = null;
  }
  render();

  try {
    const [guides, allKps] = await Promise.all([loadGuides(), loadKnowledgePoints()]);
    if (seq !== state.loadSeq || !state.open) return;

    state.guide = guides[padded] || null;
    state.kps = Array.isArray(allKps[padded]) ? allKps[padded] : [];
    state.matchResult = question
      ? matchKnowledgeForQuestion(question, state.guide, state.kps)
      : {
          keywords: [],
          matchedTraps: [],
          otherTraps: state.guide?.study_guide?.common_traps || [],
          matchedMnemonics: [],
          otherMnemonics: state.guide?.study_guide?.mnemonics || [],
          matchedTwists: [],
          otherTwists: state.guide?.study_guide?.twist_patterns || [],
          matchedKps: [],
          otherKps: state.kps,
          masteryKey: null,
        };
    render();
  } catch (err) {
    console.error('[floating-kp] Load error:', err);
    if (seq === state.loadSeq && state.open) {
      showToast('加载知识点数据失败，请稍后重试', 'error');
    }
  }
}

export const floatingKP = {
  init(opts = {}) {
    if (opts.navigate) state.navigateFn = opts.navigate;
    if (state.initialized) return;
    state.initialized = true;

    window.addEventListener('resize', () => {
      if (!state.open) return;
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(() => {
        const nextMode = getLayoutMode();
        if (nextMode !== state.lastLayoutMode) {
          render();
        } else if (nextMode === 'float' && state.floatPos) {
          const panel = document.querySelector('#floating-kp-root [data-kp-panel]');
          if (panel) {
            const rect = panel.getBoundingClientRect();
            const clamped = clampFloatPos(state.floatPos, rect.width, rect.height);
            state.floatPos = clamped;
            panel.style.left = `${clamped.left}px`;
            panel.style.top = `${clamped.top}px`;
          }
        }
      }, 120);
    });
  },

  openForQuestion(question, opts = {}) {
    if (!question) return;
    const wasOpen = state.open;
    state.open = true;
    if (opts.tab && ['guide', 'textbook', 'outline'].includes(opts.tab)) {
      state.activeTab = opts.tab;
    } else if (!wasOpen) {
      state.activeTab = 'guide';
    }
    state.textbookQuery = typeof opts.query === 'string' ? opts.query : '';
    if (getLayoutMode() === 'sheet' && !opts.preserveSnap) {
      state.sheetSnap = 'half';
    }
    loadAndMatch(question.code, question);
  },

  openForChapter(code, opts = {}) {
    const padded = normalizeCode(code);
    if (!padded) return;
    state.open = true;
    state.activeTab =
      opts.tab && ['guide', 'textbook', 'outline'].includes(opts.tab) ? opts.tab : 'guide';
    state.textbookQuery = typeof opts.query === 'string' ? opts.query : '';
    if (getLayoutMode() === 'sheet') {
      state.sheetSnap = 'half';
    }
    loadAndMatch(padded, null);
  },

  syncQuestion(question) {
    if (!state.open || !question) return;
    if (state.mode === 'question' && state.question?.id === question.id) return;
    state.textbookQuery = '';
    loadAndMatch(question.code, question);
  },

  close() {
    if (!state.open) return;
    state.open = false;
    state.loadSeq++;
    render();
  },

  isOpen() {
    return state.open;
  },

  toggleForQuestion(question, opts = {}) {
    if (!question) return;
    if (state.open && state.mode === 'question' && state.question?.id === question.id) {
      this.close();
    } else {
      this.openForQuestion(question, opts);
    }
  },
};
