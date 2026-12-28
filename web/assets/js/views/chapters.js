import { loadManifest, loadGuides, loadKnowledgePoints, loadQuestions } from '../data.js';
import { store, showToast } from '../store.js';
import { escapeHtml, renderInline, renderRichText } from '../richtext.js';

function getAnswerMap() {
  const st = store.getState ? store.getState() : {};
  return st.answers || {};
}

function renderChapterIndex(container, manifest, questions, ctx) {
  ctx.setTopbar({
    title: '章节精讲目录',
    meta: '43章双层复习精讲',
    showBack: false,
  });

  const chaptersByCode = new Map(manifest.chapters.map((ch) => [ch.code, ch]));
  const answers = getAnswerMap();
  const qCountMap = Object.create(null);
  const ansCountMap = Object.create(null);

  for (const q of questions) {
    qCountMap[q.code] = (qCountMap[q.code] || 0) + 1;
    const rec = answers[q.id];
    if (rec && (rec.updatedAt || rec.answeredAt || rec.selected !== undefined || rec.selfGrade || rec.isCorrect !== undefined)) {
      ansCountMap[q.code] = (ansCountMap[q.code] || 0) + 1;
    }
  }

  let searchQuery = '';
  let filterMode = 'all'; // 'all' | 'lecture' | 'self_study' | 'read' | 'unread'

  function renderList() {
    const qLower = searchQuery.trim().toLowerCase();
    let totalShown = 0;

    const systemsHtml = manifest.systems
      .map((sys) => {
        const items = sys.codes
          .map((code) => chaptersByCode.get(code))
          .filter(Boolean)
          .filter((ch) => {
            const isRead = store.isChapterRead ? store.isChapterRead(ch.code) : false;
            if (filterMode === 'lecture' && ch.teaching_mode !== 'lecture') return false;
            if (filterMode === 'self_study' && ch.teaching_mode !== 'self_study') return false;
            if (filterMode === 'read' && !isRead) return false;
            if (filterMode === 'unread' && isRead) return false;
            if (qLower) {
              const hay = `${ch.code} ${ch.title} ${ch.short_title || ''} ${sys.name}`.toLowerCase();
              if (!hay.includes(qLower)) return false;
            }
            return true;
          });

        if (items.length === 0) return '';
        totalShown += items.length;

        const cardsHtml = items
          .map((ch) => {
            const isRead = store.isChapterRead ? store.isChapterRead(ch.code) : false;
            const totalQ = qCountMap[ch.code] || ch.question_stats?.total || 0;
            const doneQ = ansCountMap[ch.code] || 0;
            const pct = totalQ > 0 ? Math.round((doneQ / totalQ) * 100) : 0;
            const isLecture = ch.teaching_mode === 'lecture';

            return `
              <article class="chapter-index-card card ${isRead ? 'is-read' : ''}">
                <a class="chapter-card-link" href="#/chapters/${escapeHtml(ch.code)}">
                  <div class="chapter-card-top">
                    <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
                    <span class="badge ${isLecture ? 'badge-lecture' : 'badge-self'}">${isLecture ? '大课讲授' : '自主学习'}</span>
                    <span class="chapter-hours tabular-nums">${escapeHtml(String(ch.hours))}学时</span>
                    ${isRead ? '<span class="badge badge-done">已精读</span>' : ''}
                  </div>
                  <h3 class="chapter-card-title serif-heading">${escapeHtml(ch.title)}</h3>
                  <div class="chapter-card-counts tabular-nums">
                    <span>${totalQ} 题</span>
                    ${ch.trap_count ? `<span>· ${ch.trap_count} 易错</span>` : ''}
                    ${ch.mnemonic_count ? `<span>· ${ch.mnemonic_count} 口诀</span>` : ''}
                    ${ch.kp_count ? `<span>· ${ch.kp_count} 教材要点</span>` : ''}
                  </div>
                  <div class="mini-progress-track">
                    <div class="mini-progress-fill" style="width:${pct}%"></div>
                  </div>
                </a>
                <div class="chapter-card-footer">
                  <span class="chapter-card-stat tabular-nums">刷题 ${doneQ}/${totalQ}</span>
                  <div class="chapter-card-btns">
                    <a class="btn btn-ghost btn-sm" href="#/chapters/${escapeHtml(ch.code)}">读精讲</a>
                    <a class="btn btn-soft btn-sm" href="#/quiz?chapter=${escapeHtml(ch.code)}">去刷题</a>
                  </div>
                </div>
              </article>
            `;
          })
          .join('');

        return `
          <section class="chapter-system-group">
            <div class="system-group-header">
              <span class="system-range-chip">${escapeHtml(sys.range || `${sys.codes[0]}–${sys.codes[sys.codes.length - 1]}`)}</span>
              <h2 class="system-group-title serif-heading">${escapeHtml(sys.name)}</h2>
              <span class="system-group-count tabular-nums">${items.length} 章</span>
            </div>
            <div class="chapter-index-grid">${cardsHtml}</div>
          </section>
        `;
      })
      .join('');

    const listRoot = container.querySelector('#chapters-index-results');
    const countEl = container.querySelector('#chapters-index-count');
    if (countEl) countEl.textContent = `共匹配 ${totalShown} 章`;
    if (listRoot) {
      listRoot.innerHTML =
        systemsHtml ||
        `<div class="empty-state card"><p>未找到匹配的章节，试试调整关键词或筛选条件。</p></div>`;
    }
  }

  container.innerHTML = `
    <div class="chapters-index-view page-container">
      <section class="index-toolbar card">
        <div class="search-input-wrap">
          <span class="search-input-icon" aria-hidden="true">⌕</span>
          <input type="search" id="chapters-search-input" class="text-input" placeholder="搜索章号或章节名称（如：抗高血压、06、胰岛素）…" autocomplete="off" />
        </div>
        <div class="index-toolbar-row">
          <div class="filter-pills" id="chapters-filter-pills">
            <button type="button" class="filter-pill is-active" data-ch-filter="all">全部</button>
            <button type="button" class="filter-pill" data-ch-filter="lecture">大课讲授</button>
            <button type="button" class="filter-pill" data-ch-filter="self_study">自主学习</button>
            <button type="button" class="filter-pill" data-ch-filter="unread">未精读</button>
            <button type="button" class="filter-pill" data-ch-filter="read">已精读</button>
          </div>
          <span id="chapters-index-count" class="muted-text tabular-nums"></span>
        </div>
      </section>
      <div id="chapters-index-results"></div>
    </div>
  `;

  renderList();

  const searchInput = container.querySelector('#chapters-search-input');
  const onInput = (e) => {
    searchQuery = e.target.value || '';
    renderList();
  };
  const onClick = (e) => {
    const btn = e.target.closest('[data-ch-filter]');
    if (!btn) return;
    filterMode = btn.dataset.chFilter;
    container.querySelectorAll('[data-ch-filter]').forEach((el) => {
      el.classList.toggle('is-active', el === btn);
    });
    renderList();
  };

  searchInput?.addEventListener('input', onInput);
  container.addEventListener('click', onClick);

  return () => {
    searchInput?.removeEventListener('input', onInput);
    container.removeEventListener('click', onClick);
  };
}

function renderOutlineGroup(label, badgeClass, items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return `
    <div class="outline-block">
      <div class="outline-block-head">
        <span class="badge ${badgeClass}">${escapeHtml(label)}</span>
        <span class="outline-count tabular-nums">${items.length} 条</span>
      </div>
      <ul class="outline-list">
        ${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}
      </ul>
    </div>
  `;
}

export async function renderChapters(container, params, ctx) {
  const code = params?.code ? String(params.code).padStart(2, '0') : null;

  container.innerHTML = `<div class="view-loading"><div class="loading-spinner"></div><span>正在载入章节精讲…</span></div>`;

  let manifest;
  let questions;
  try {
    [manifest, questions] = await Promise.all([loadManifest(), loadQuestions()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>数据加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  if (!code) {
    return renderChapterIndex(container, manifest, questions, ctx);
  }

  let guides;
  let kpMap;
  try {
    [guides, kpMap] = await Promise.all([loadGuides(), loadKnowledgePoints()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>章节精讲加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  const guide = guides[code];
  if (!guide) {
    ctx.setTopbar({
      title: '未找到章节',
      meta: '',
      showBack: true,
      onBack: () => ctx.navigate('#/chapters'),
    });
    container.innerHTML = `
      <div class="page-container">
        <div class="empty-state card">
          <h3>未找到第 ${escapeHtml(code)} 章</h3>
          <p>请返回章节目录重新选择。</p>
          <a class="btn btn-primary" href="#/chapters">返回 43 章目录</a>
        </div>
      </div>
    `;
    return () => {};
  }

  // Record last session
  if (store.setLastSession) {
    store.setLastSession({
      type: 'chapter',
      code: guide.code,
      chapterCode: guide.code,
      title: guide.title,
      label: `第${guide.code}章 ${guide.title}`,
      route: `#/chapters/${guide.code}`,
      hash: `#/chapters/${guide.code}`,
      updatedAt: Date.now(),
    });
  }

  const chapterIndex = manifest.chapters.findIndex((c) => c.code === guide.code);
  const prevChapter = chapterIndex > 0 ? manifest.chapters[chapterIndex - 1] : null;
  const nextChapter = chapterIndex >= 0 && chapterIndex < manifest.chapters.length - 1
    ? manifest.chapters[chapterIndex + 1]
    : null;

  const chapterQuestions = questions.filter((q) => q.code === guide.code);
  const totalQ = chapterQuestions.length || guide.question_stats?.total || 0;
  const answers = getAnswerMap();
  const answeredQ = chapterQuestions.filter((q) => {
    const rec = answers[q.id];
    return rec && (rec.updatedAt || rec.answeredAt || rec.selected !== undefined || rec.selfGrade || rec.isCorrect !== undefined);
  }).length;

  const textbookKps = Array.isArray(kpMap[guide.code]) ? kpMap[guide.code] : [];
  const outline = guide.syllabus_outline || {};
  const sg = guide.study_guide || {};
  const traps = Array.isArray(sg.common_traps) ? sg.common_traps : [];
  const mnemonics = Array.isArray(sg.mnemonics) ? sg.mnemonics : [];
  const twists = Array.isArray(sg.twist_patterns) ? sg.twist_patterns : [];

  const isLecture = guide.teaching_mode === 'lecture';
  let isRead = store.isChapterRead ? store.isChapterRead(guide.code) : false;
  let maskMnemonics = false;

  ctx.setTopbar({
    title: `第${guide.code}章 · ${guide.title}`,
    meta: `${isLecture ? '大课讲授' : '自主学习'} · ${guide.hours}学时 · ${totalQ}题`,
    showBack: true,
    onBack: () => ctx.navigate('#/chapters'),
  });

  const subnavItems = [
    { id: 'sec-outline', label: '考纲' },
    { id: 'sec-summary', label: '精讲' },
    { id: 'sec-traps', label: `易错 (${traps.length})` },
    { id: 'sec-mnemonics', label: `口诀 (${mnemonics.length})` },
    { id: 'sec-twists', label: `变形 (${twists.length})` },
    { id: 'sec-textbook', label: `教材原文 (${textbookKps.length})` },
  ];

  const trapsHtml = traps.length
    ? traps
        .map(
          (t, i) => `
            <article class="trap-card">
              <div class="trap-card-head">
                <span class="trap-index tabular-nums">${String(i + 1).padStart(2, '0')}</span>
                <h3 class="trap-topic">${renderInline(t.topic || '')}</h3>
              </div>
              <div class="trap-compare-grid">
                <div class="trap-col trap-col-confusion">
                  <div class="trap-col-label">常见混淆直觉</div>
                  <div class="trap-col-body">${renderRichText(t.confusion || '')}</div>
                </div>
                <div class="trap-col trap-col-clarification">
                  <div class="trap-col-label">精准鉴别要点</div>
                  <div class="trap-col-body">${renderRichText(t.clarification || '')}</div>
                </div>
              </div>
            </article>
          `
        )
        .join('')
    : '<p class="muted-text">本章暂无易错辨析条目。</p>';

  const mnemonicsHtml = mnemonics.length
    ? mnemonics
        .map(
          (m, i) => `
            <article class="mnemonic-card" data-mnemonic-card="${i}">
              <div class="mnemonic-head">
                <span class="mnemonic-index tabular-nums">口诀 ${i + 1}</span>
                <h3 class="mnemonic-title">${renderInline(m.title || '')}</h3>
              </div>
              <blockquote class="mnemonic-formula">${renderInline(m.formula || '')}</blockquote>
              <div class="mnemonic-breakdown-wrap" data-breakdown-toggle>
                <div class="mnemonic-breakdown-label">
                  <span>逐字拆解</span>
                  <span class="mnemonic-peek-hint">点击显示/隐藏</span>
                </div>
                <div class="mnemonic-breakdown">${renderRichText(m.breakdown || '')}</div>
              </div>
            </article>
          `
        )
        .join('')
    : '<p class="muted-text">本章暂无速记口诀条目。</p>';

  const twistsHtml = twists.length
    ? twists
        .map(
          (tw, i) => `
            <article class="twist-card">
              <div class="twist-head">
                <span class="twist-index tabular-nums">套路 ${i + 1}</span>
                <h3 class="twist-name">${renderInline(tw.pattern_name || '')}</h3>
              </div>
              <div class="twist-body">
                <div class="twist-row">
                  <span class="twist-tag twist-tag-pit">如何变形设坑</span>
                  <div class="twist-text">${renderRichText(tw.how_it_twists || '')}</div>
                </div>
                <div class="twist-row">
                  <span class="twist-tag twist-tag-counter">反制解题策略</span>
                  <div class="twist-text">${renderRichText(tw.counter_strategy || '')}</div>
                </div>
              </div>
            </article>
          `
        )
        .join('')
    : '<p class="muted-text">本章暂无变形套路条目。</p>';

  const textbookHtml = textbookKps.length
    ? textbookKps
        .map((kp, idx) => {
          const secPath = Array.isArray(kp.section_path)
            ? kp.section_path.filter(Boolean).join(' · ')
            : kp.section_path || '';
          return `
            <details class="kp-accordion-item" ${idx < 2 ? 'open' : ''}>
              <summary class="kp-accordion-summary">
                <div class="kp-summary-left">
                  ${secPath ? `<span class="kp-section-path">${escapeHtml(secPath)}</span>` : ''}
                  <span class="kp-heading">${renderInline(kp.heading || `要点 ${idx + 1}`)}</span>
                </div>
                <span class="accordion-chevron" aria-hidden="true">▾</span>
              </summary>
              <div class="kp-accordion-body reader-prose">
                ${renderRichText(kp.content || '')}
              </div>
            </details>
          `;
        })
        .join('')
    : '<p class="muted-text">本章暂无映射的教材原文提要。</p>';

  container.innerHTML = `
    <div class="chapter-reader-view page-container reader-container">
      <nav class="chapter-subnav" aria-label="章内快速跳转">
        <div class="chapter-subnav-scroll">
          ${subnavItems
            .map(
              (item, idx) => `
                <button type="button" class="subnav-pill ${idx === 0 ? 'is-active' : ''}" data-scroll-target="${item.id}">
                  ${escapeHtml(item.label)}
                </button>
              `
            )
            .join('')}
        </div>
      </nav>

      <header class="reader-hero card">
        <div class="reader-hero-badges">
          <span class="chapter-code-badge is-lg">第 ${escapeHtml(guide.code)} 章</span>
          <span class="badge ${isLecture ? 'badge-lecture' : 'badge-self'}">${isLecture ? '大课讲授' : '自主学习'}</span>
          <span class="badge badge-neutral tabular-nums">${escapeHtml(String(guide.hours))} 学时</span>
          <span class="badge badge-neutral tabular-nums">${answeredQ}/${totalQ} 题已刷</span>
        </div>
        <h1 class="reader-title serif-heading">${escapeHtml(guide.title)}</h1>
        <div class="reader-hero-actions">
          <a class="btn btn-primary" href="#/quiz?chapter=${escapeHtml(guide.code)}">开始本章刷题 (${totalQ}题)</a>
          <button type="button" class="btn ${isRead ? 'btn-soft is-active' : 'btn-secondary'}" id="btn-toggle-read">
            ${isRead ? '✓ 已精读' : '标记已精读'}
          </button>
          <button type="button" class="btn btn-ghost" id="btn-open-chapter-kp">悬浮窗对照</button>
        </div>
      </header>

      <section id="sec-outline" class="reader-section card">
        <div class="reader-section-head">
          <span class="reader-sec-num">01</span>
          <h2 class="reader-section-title serif-heading">教学大纲考点一览</h2>
        </div>
        <div class="outline-grid">
          ${renderOutlineGroup('掌握', 'badge-master', outline.master)}
          ${renderOutlineGroup('熟悉', 'badge-familiar', outline.familiar)}
          ${renderOutlineGroup('了解', 'badge-understand', outline.understand)}
        </div>
        <div class="outline-highlights-grid">
          ${renderOutlineGroup('教学重点', 'badge-accent', outline.key_points)}
          ${renderOutlineGroup('教学难点', 'badge-trap', outline.difficult_points)}
        </div>
      </section>

      <section id="sec-summary" class="reader-section card">
        <div class="reader-section-head">
          <span class="reader-sec-num">02</span>
          <h2 class="reader-section-title serif-heading">核心框架与机考主线精讲</h2>
        </div>
        <div class="reader-prose">
          ${renderRichText(sg.core_summary || '')}
        </div>
      </section>

      <section id="sec-traps" class="reader-section card">
        <div class="reader-section-head">
          <span class="reader-sec-num">03</span>
          <h2 class="reader-section-title serif-heading">易混易错辨析卡片</h2>
          <span class="reader-sec-count tabular-nums">${traps.length} 组辨析</span>
        </div>
        <div class="traps-stack">${trapsHtml}</div>
      </section>

      <section id="sec-mnemonics" class="reader-section card">
        <div class="reader-section-head reader-section-head-split">
          <div class="reader-section-head-left">
            <span class="reader-sec-num">04</span>
            <h2 class="reader-section-title serif-heading">速记口诀与逐字拆解</h2>
          </div>
          ${
            mnemonics.length
              ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-mask-mnemonics" aria-pressed="false">隐藏拆解自测</button>`
              : ''
          }
        </div>
        <div class="mnemonics-stack" id="chapter-mnemonics-stack">${mnemonicsHtml}</div>
      </section>

      <section id="sec-twists" class="reader-section card">
        <div class="reader-section-head">
          <span class="reader-sec-num">05</span>
          <h2 class="reader-section-title serif-heading">高频变形套路与反制策略</h2>
          <span class="reader-sec-count tabular-nums">${twists.length} 类套路</span>
        </div>
        <div class="twists-stack">${twistsHtml}</div>
      </section>

      <section id="sec-textbook" class="reader-section card">
        <div class="reader-section-head reader-section-head-split">
          <div class="reader-section-head-left">
            <span class="reader-sec-num">06</span>
            <h2 class="reader-section-title serif-heading">教材原文内容提要</h2>
          </div>
          ${
            textbookKps.length > 2
              ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-all-kps">展开全部 (${textbookKps.length})</button>`
              : ''
          }
        </div>
        <div class="kp-accordion-list" id="chapter-textbook-list">${textbookHtml}</div>
      </section>

      <nav class="chapter-prev-next card" aria-label="上下章切换">
        ${
          prevChapter
            ? `<a class="prev-next-link is-prev" href="#/chapters/${escapeHtml(prevChapter.code)}">
                <span class="prev-next-dir">← 上一章</span>
                <strong class="prev-next-title">${escapeHtml(prevChapter.code)} · ${escapeHtml(prevChapter.title)}</strong>
              </a>`
            : `<div class="prev-next-link is-disabled"><span class="prev-next-dir">已是第一章</span></div>`
        }
        ${
          nextChapter
            ? `<a class="prev-next-link is-next" href="#/chapters/${escapeHtml(nextChapter.code)}">
                <span class="prev-next-dir">下一章 →</span>
                <strong class="prev-next-title">${escapeHtml(nextChapter.code)} · ${escapeHtml(nextChapter.title)}</strong>
              </a>`
            : `<div class="prev-next-link is-disabled"><span class="prev-next-dir">已是最后一章</span></div>`
        }
      </nav>

      <div class="reader-sticky-cta">
        <div class="reader-sticky-info">
          <span class="reader-sticky-chapter">第${escapeHtml(guide.code)}章 · ${escapeHtml(guide.title)}</span>
          <span class="reader-sticky-stat tabular-nums">已刷 ${answeredQ}/${totalQ} 题</span>
        </div>
        <a class="btn btn-primary" href="#/quiz?chapter=${escapeHtml(guide.code)}">进入本章刷题 (${totalQ}题)</a>
      </div>
    </div>
  `;

  let allKpsExpanded = false;

  function onClick(e) {
    const scrollBtn = e.target.closest('[data-scroll-target]');
    if (scrollBtn) {
      const targetId = scrollBtn.dataset.scrollTarget;
      const targetEl = container.querySelector(`#${targetId}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        container.querySelectorAll('.subnav-pill').forEach((p) => {
          p.classList.toggle('is-active', p === scrollBtn);
        });
      }
      return;
    }

    if (e.target.closest('#btn-toggle-read')) {
      isRead = !isRead;
      if (store.markChapterRead) store.markChapterRead(guide.code, isRead);
      const btn = container.querySelector('#btn-toggle-read');
      if (btn) {
        btn.textContent = isRead ? '✓ 已精读' : '标记已精读';
        btn.className = `btn ${isRead ? 'btn-soft is-active' : 'btn-secondary'}`;
      }
      showToast(isRead ? `已标记第${guide.code}章为已精读` : `已取消第${guide.code}章精读标记`, 'success');
      return;
    }

    if (e.target.closest('#btn-open-chapter-kp')) {
      ctx.floatingKP?.openForChapter?.(guide.code, { tab: 'textbook' });
      return;
    }

    if (e.target.closest('#btn-mask-mnemonics')) {
      maskMnemonics = !maskMnemonics;
      const btn = container.querySelector('#btn-mask-mnemonics');
      const stack = container.querySelector('#chapter-mnemonics-stack');
      if (btn) {
        btn.textContent = maskMnemonics ? '显示全部拆解' : '隐藏拆解自测';
        btn.setAttribute('aria-pressed', maskMnemonics ? 'true' : 'false');
        btn.classList.toggle('is-active', maskMnemonics);
      }
      if (stack) {
        stack.querySelectorAll('.mnemonic-breakdown-wrap').forEach((wrap) => {
          wrap.classList.toggle('is-masked', maskMnemonics);
        });
      }
      return;
    }

    const breakdownWrap = e.target.closest('[data-breakdown-toggle]');
    if (breakdownWrap && maskMnemonics) {
      breakdownWrap.classList.toggle('is-masked');
      return;
    }

    if (e.target.closest('#btn-toggle-all-kps')) {
      allKpsExpanded = !allKpsExpanded;
      const list = container.querySelector('#chapter-textbook-list');
      const btn = container.querySelector('#btn-toggle-all-kps');
      if (list) {
        list.querySelectorAll('details.kp-accordion-item').forEach((d) => {
          d.open = allKpsExpanded;
        });
      }
      if (btn) {
        btn.textContent = allKpsExpanded ? '收起全部' : `展开全部 (${textbookKps.length})`;
      }
    }
  }

  // Observe visible sections to update active subnav pill
  let observer = null;
  if ('IntersectionObserver' in window) {
    const sections = subnavItems
      .map((item) => container.querySelector(`#${item.id}`))
      .filter(Boolean);
    observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const activeId = visible[0].target.id;
          container.querySelectorAll('.subnav-pill').forEach((p) => {
            p.classList.toggle('is-active', p.dataset.scrollTarget === activeId);
          });
        }
      },
      { rootMargin: '-96px 0px -65% 0px', threshold: 0.01 }
    );
    sections.forEach((s) => observer.observe(s));
  }

  container.addEventListener('click', onClick);

  return () => {
    container.removeEventListener('click', onClick);
    if (observer) observer.disconnect();
  };
}
