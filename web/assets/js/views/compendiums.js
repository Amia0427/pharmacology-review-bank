import { loadCompendiums, loadManifest } from '../data.js';
import { escapeHtml, renderInline, renderRichText } from '../richtext.js';

function extractPrimaryCode(codeStr) {
  if (!codeStr) return null;
  const m = String(codeStr).match(/\d{1,2}/);
  return m ? m[0].padStart(2, '0') : null;
}

function renderChapterJumpLinks(code, label) {
  const primary = extractPrimaryCode(code);
  if (!primary) return label ? `<span class="badge badge-neutral">${escapeHtml(label)}</span>` : '';
  return `
    <span class="comp-chapter-jumps">
      <a class="chapter-chip" href="#/chapters/${escapeHtml(primary)}" title="查看第${escapeHtml(primary)}章精讲">
        ${escapeHtml(label || `第${primary}章`)} · 精讲
      </a>
      <a class="chapter-chip is-quiz" href="#/quiz?chapter=${escapeHtml(primary)}" title="刷第${escapeHtml(primary)}章题目">
        刷题
      </a>
    </span>
  `;
}

function matchesQuery(qLower, fields) {
  if (!qLower) return true;
  return fields.some((f) => {
    if (!f) return false;
    if (Array.isArray(f)) return f.some((x) => x && String(x).toLowerCase().includes(qLower));
    return String(f).toLowerCase().includes(qLower);
  });
}

function getShortCrossTableLabel(tb, idx) {
  const title = tb?.title || '';
  if (title.includes('肝药酶')) return '肝药酶诱抑';
  if (title.includes('不良反应') || title.includes('禁用')) return '九大特殊ADR';
  if (title.includes('解毒剂') || title.includes('抢救')) return '特异解毒剂';
  const short = title.replace(/^跨章总表[一二三四五\d]+[：:\s]*/, '');
  return short.length > 12 ? `${short.slice(0, 12)}…` : short || `总表 ${idx + 1}`;
}

export async function renderCompendiums(container, params, ctx) {
  const validTabs = ['mnemonics', 'traps', 'twists'];
  let activeTab = validTabs.includes(params?.tab) ? params.tab : 'mnemonics';
  let activeSystem = 'all';
  let searchQuery = '';
  let maskSelfTest = false;
  let activeCrossTableIdx = 0;

  ctx.setTopbar({
    title: '跨章速查汇编',
    meta: '口诀总表 · 易错辨析 · 变形套路',
    showBack: false,
  });

  container.innerHTML = `<div class="view-loading"><div class="loading-spinner"></div><span>正在载入跨章汇编…</span></div>`;

  let compendiums;
  let manifest;
  try {
    [compendiums, manifest] = await Promise.all([loadCompendiums(), loadManifest()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>汇编数据加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  const systemsList = manifest?.systems || [];

  function renderMnemonicsBody(qLower) {
    const data = compendiums.mnemonics || {};
    const top15 = Array.isArray(data.sprint_top15) ? data.sprint_top15 : [];
    const bonus = Array.isArray(data.sprint_bonus) ? data.sprint_bonus : [];
    const systems = Array.isArray(data.systems) ? data.systems : [];

    const filteredTop15 = top15.filter((item) =>
      matchesQuery(qLower, [item.topic, item.formula, item.exam_focus, item.chapter_ref, item.chapter_code])
    );

    const filteredBonus = bonus.filter((item) =>
      matchesQuery(qLower, [item.label, item.formula, item.chapter_code])
    );

    const showSprint = activeSystem === 'all' && (filteredTop15.length > 0 || filteredBonus.length > 0);

    let matchedChapterItems = 0;
    const systemsHtml = systems
      .filter((sys) => activeSystem === 'all' || sys.system_id === activeSystem)
      .map((sys) => {
        const chBlocks = (sys.chapters || [])
          .map((ch) => {
            const items = (ch.items || []).filter((it) =>
              matchesQuery(qLower, [ch.code, ch.title, it.title, it.formula, it.breakdown])
            );
            if (items.length === 0) return '';
            matchedChapterItems += items.length;

            return `
              <div class="comp-chapter-block">
                <div class="comp-chapter-head">
                  <div class="comp-chapter-title-wrap">
                    <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
                    <h4 class="comp-chapter-title">${escapeHtml(ch.title)}</h4>
                    <span class="badge ${ch.teaching_mode === 'lecture' ? 'badge-lecture' : 'badge-self'}">
                      ${ch.teaching_mode === 'lecture' ? '大课' : '自学'}
                    </span>
                  </div>
                  ${renderChapterJumpLinks(ch.code, `第${ch.code}章`)}
                </div>
                <div class="mnemonics-stack">
                  ${items
                    .map(
                      (m) => `
                        <article class="mnemonic-card">
                          <div class="mnemonic-head">
                            <span class="mnemonic-index tabular-nums">#${escapeHtml(String(m.index || ''))}</span>
                            <h5 class="mnemonic-title">${renderInline(m.title || '')}</h5>
                          </div>
                          <blockquote class="mnemonic-formula">${renderInline(m.formula || '')}</blockquote>
                          <div class="mnemonic-breakdown-wrap ${maskSelfTest ? 'is-masked' : ''}" data-comp-peek>
                            <div class="mnemonic-breakdown-label">
                              <span>逐字拆解</span>
                              <span class="mnemonic-peek-hint">点击显示/隐藏</span>
                            </div>
                            <div class="mnemonic-breakdown">${renderRichText(m.breakdown || '')}</div>
                          </div>
                        </article>
                      `
                    )
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('');

        if (!chBlocks) return '';
        return `
          <section class="comp-system-section">
            <h3 class="comp-system-heading serif-heading">${escapeHtml(sys.title || '')}</h3>
            ${chBlocks}
          </section>
        `;
      })
      .join('');

    return `
      ${
        showSprint
          ? `
        <section class="sprint-deck-section card">
          <div class="sprint-deck-head">
            <div>
              <span class="badge badge-gold">考前冲刺必背</span>
              <h2 class="serif-heading sprint-deck-title">考前 30 分钟极限必背 15 大口诀</h2>
              <p class="muted-text">点击右上角“隐藏自测”可遮蔽考查指向与逐字拆解，轻触单张卡片随时翻看。</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm ${maskSelfTest ? 'is-active' : ''}" data-action="toggle-mask" aria-pressed="${maskSelfTest ? 'true' : 'false'}">
              ${maskSelfTest ? '显示全部拆解' : '隐藏考查指向/拆解自测'}
            </button>
          </div>

          <div class="sprint-top15-grid">
            ${filteredTop15
              .map(
                (item) => `
                  <article class="sprint-card">
                    <div class="sprint-card-top">
                      <span class="sprint-rank tabular-nums">${String(item.rank).padStart(2, '0')}</span>
                      <h3 class="sprint-topic">${renderInline(item.topic || '')}</h3>
                    </div>
                    <blockquote class="sprint-formula">${renderInline(item.formula || '')}</blockquote>
                    <div class="sprint-focus-wrap ${maskSelfTest ? 'is-masked' : ''}" data-comp-peek>
                      <span class="sprint-focus-label">考查指向</span>
                      <div class="sprint-focus-text">${renderInline(item.exam_focus || '')}</div>
                    </div>
                    <div class="sprint-card-foot">
                      ${renderChapterJumpLinks(item.chapter_code || item.chapter_ref, item.chapter_ref || item.chapter_code)}
                    </div>
                  </article>
                `
              )
              .join('')}
          </div>

          ${
            filteredBonus.length > 0
              ? `
            <div class="sprint-bonus-box">
              <h3 class="sprint-bonus-title">额外 5 条救命记忆锚点</h3>
              <div class="sprint-bonus-list">
                ${filteredBonus
                  .map(
                    (b) => `
                      <div class="sprint-bonus-item">
                        <div class="sprint-bonus-head">
                          <strong>${renderInline(b.label || '')}</strong>
                          ${renderChapterJumpLinks(b.chapter_code, b.chapter_code ? `第${extractPrimaryCode(b.chapter_code)}章` : '')}
                        </div>
                        <div class="sprint-bonus-formula">${renderInline(b.formula || '')}</div>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }
        </section>
      `
          : ''
      }

      <section class="comp-full-section">
        <div class="section-header section-header-wrap">
          <div>
            <h2 class="section-title serif-heading">全书 43 章系统口诀库</h2>
            <span class="section-sub tabular-nums">当前显示 ${matchedChapterItems} 条口诀</span>
          </div>
          ${
            !showSprint
              ? `<button type="button" class="btn btn-secondary btn-sm ${maskSelfTest ? 'is-active' : ''}" data-action="toggle-mask">
                  ${maskSelfTest ? '显示全部拆解' : '隐藏拆解自测'}
                </button>`
              : ''
          }
        </div>
        ${
          systemsHtml ||
          '<div class="empty-state card"><p>没有找到匹配的口诀条目，试试更换关键词或系统筛选。</p></div>'
        }
      </section>
    `;
  }

  function renderTrapsBody(qLower) {
    const data = compendiums.traps || {};
    const crossTables = Array.isArray(data.cross_tables) ? data.cross_tables : [];
    const systems = Array.isArray(data.systems) ? data.systems : [];

    if (activeCrossTableIdx >= crossTables.length) activeCrossTableIdx = 0;
    const currentTable = crossTables[activeCrossTableIdx] || null;

    const filteredRows = currentTable
      ? (currentTable.rows || []).filter((row) =>
          matchesQuery(qLower, Array.isArray(row) ? row : Object.values(row || {}))
        )
      : [];

    let matchedTraps = 0;
    const systemsHtml = systems
      .filter((sys) => activeSystem === 'all' || sys.system_id === activeSystem)
      .map((sys) => {
        const chBlocks = (sys.chapters || [])
          .map((ch) => {
            const items = (ch.items || []).filter((it) =>
              matchesQuery(qLower, [ch.code, ch.title, it.topic, it.confusion, it.clarification])
            );
            if (items.length === 0) return '';
            matchedTraps += items.length;

            return `
              <div class="comp-chapter-block">
                <div class="comp-chapter-head">
                  <div class="comp-chapter-title-wrap">
                    <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
                    <h4 class="comp-chapter-title">${escapeHtml(ch.title)}</h4>
                    <span class="badge ${ch.teaching_mode === 'lecture' ? 'badge-lecture' : 'badge-self'}">
                      ${ch.teaching_mode === 'lecture' ? '大课' : '自学'}
                    </span>
                  </div>
                  ${renderChapterJumpLinks(ch.code, `第${ch.code}章`)}
                </div>
                <div class="traps-stack">
                  ${items
                    .map(
                      (t) => `
                        <article class="trap-card">
                          <div class="trap-card-head">
                            <span class="trap-index tabular-nums">${String(t.index || '').padStart(2, '0')}</span>
                            <h5 class="trap-topic">${renderInline(t.topic || '')}</h5>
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
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('');

        if (!chBlocks) return '';
        return `
          <section class="comp-system-section">
            <h3 class="comp-system-heading serif-heading">${escapeHtml(sys.title || '')}</h3>
            ${chBlocks}
          </section>
        `;
      })
      .join('');

    return `
      ${
        activeSystem === 'all' && crossTables.length > 0
          ? `
        <section class="cross-tables-section card">
          <div class="cross-tables-head">
            <div>
              <span class="badge badge-trap">跨章高频总表</span>
              <h2 class="serif-heading sprint-deck-title">三大跨章易错总表</h2>
            </div>
            <div class="filter-pills" role="tablist" aria-label="三大跨章总表切换">
              ${crossTables
                .map(
                  (tb, idx) => `
                    <button type="button" class="filter-pill ${idx === activeCrossTableIdx ? 'is-active' : ''}" data-cross-table="${idx}">
                      ${escapeHtml(getShortCrossTableLabel(tb, idx))}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          ${
            currentTable
              ? `
            <div class="cross-table-panel">
              ${currentTable.title ? `<h3 class="cross-table-subtitle">${escapeHtml(currentTable.title)}</h3>` : ''}
              ${currentTable.note ? `<p class="cross-table-note">${renderInline(currentTable.note)}</p>` : ''}
              ${
                filteredRows.length > 0
                  ? `
                <div class="responsive-table-wrap">
                  <table class="comp-table responsive-card-table">
                    <thead>
                      <tr>
                        ${(currentTable.headers || [])
                          .map((h) => `<th>${renderInline(h)}</th>`)
                          .join('')}
                      </tr>
                    </thead>
                    <tbody>
                      ${filteredRows
                        .map((row) => {
                          const cells = Array.isArray(row) ? row : Object.values(row || {});
                          return `
                            <tr>
                              ${cells
                                .map((cell, ci) => {
                                  const headerLabel = (currentTable.headers || [])[ci] || '';
                                  return `<td data-label="${escapeHtml(headerLabel)}">${renderInline(String(cell ?? ''))}</td>`;
                                })
                                .join('')}
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
                  : '<p class="muted-text">当前总表中没有匹配关键词的条目。</p>'
              }
            </div>
          `
              : ''
          }
        </section>
      `
          : ''
      }

      <section class="comp-full-section">
        <div class="section-header">
          <h2 class="section-title serif-heading">全书 43 章易混易错辨析</h2>
          <span class="section-sub tabular-nums">当前显示 ${matchedTraps} 组辨析</span>
        </div>
        ${
          systemsHtml ||
          '<div class="empty-state card"><p>没有找到匹配的易错辨析条目，试试更换关键词或系统筛选。</p></div>'
        }
      </section>
    `;
  }

  function renderTwistsBody(qLower) {
    const data = compendiums.twists || {};
    const atlas = Array.isArray(data.pattern_atlas) ? data.pattern_atlas : [];
    const systems = Array.isArray(data.systems) ? data.systems : [];

    const filteredAtlas = atlas.filter((a) =>
      matchesQuery(qLower, [a.code, a.name, a.signals, a.example, a.strategy, a.hot_chapters])
    );

    let matchedTwists = 0;
    const systemsHtml = systems
      .filter((sys) => activeSystem === 'all' || sys.system_id === activeSystem)
      .map((sys) => {
        const chBlocks = (sys.chapters || [])
          .map((ch) => {
            const items = (ch.items || []).filter((it) =>
              matchesQuery(qLower, [ch.code, ch.title, it.pattern_name, it.how_it_twists, it.counter_strategy])
            );
            if (items.length === 0) return '';
            matchedTwists += items.length;

            return `
              <div class="comp-chapter-block">
                <div class="comp-chapter-head">
                  <div class="comp-chapter-title-wrap">
                    <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
                    <h4 class="comp-chapter-title">${escapeHtml(ch.title)}</h4>
                    <span class="badge ${ch.teaching_mode === 'lecture' ? 'badge-lecture' : 'badge-self'}">
                      ${ch.teaching_mode === 'lecture' ? '大课' : '自学'}
                    </span>
                  </div>
                  ${renderChapterJumpLinks(ch.code, `第${ch.code}章`)}
                </div>
                <div class="twists-stack">
                  ${items
                    .map(
                      (tw) => `
                        <article class="twist-card">
                          <div class="twist-head">
                            <span class="twist-index tabular-nums">套路 ${escapeHtml(String(tw.index || ''))}</span>
                            <h5 class="twist-name">${renderInline(tw.pattern_name || '')}</h5>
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
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('');

        if (!chBlocks) return '';
        return `
          <section class="comp-system-section">
            <h3 class="comp-system-heading serif-heading">${escapeHtml(sys.title || '')}</h3>
            ${chBlocks}
          </section>
        `;
      })
      .join('');

    return `
      ${
        activeSystem === 'all' && filteredAtlas.length > 0
          ? `
        <section class="atlas-section card">
          <div class="atlas-head">
            <span class="badge badge-accent">命题规律图谱</span>
            <h2 class="serif-heading sprint-deck-title">六大变形出题套路全景图谱</h2>
            <p class="muted-text">点击展开各类命题变形的识别信号、典型母题示例与反制策略。</p>
          </div>
          <div class="atlas-accordion-list">
            ${filteredAtlas
              .map(
                (item, idx) => `
                  <details class="atlas-item" ${idx === 0 ? 'open' : ''}>
                    <summary class="atlas-summary">
                      <div class="atlas-summary-left">
                        <span class="atlas-code-chip">${escapeHtml(item.code || `T${idx + 1}`)}</span>
                        <strong class="atlas-name">${renderInline(item.name || '')}</strong>
                      </div>
                      <span class="accordion-chevron" aria-hidden="true">▾</span>
                    </summary>
                    <div class="atlas-body">
                      ${
                        item.signals
                          ? `<div class="atlas-row"><span class="atlas-label">识别信号</span><div>${renderRichText(item.signals)}</div></div>`
                          : ''
                      }
                      ${
                        item.example
                          ? `<div class="atlas-row"><span class="atlas-label">典型示例</span><div>${renderRichText(item.example)}</div></div>`
                          : ''
                      }
                      ${
                        item.strategy
                          ? `<div class="atlas-row"><span class="atlas-label is-accent">反制策略</span><div>${renderRichText(item.strategy)}</div></div>`
                          : ''
                      }
                      ${
                        Array.isArray(item.hot_chapters) && item.hot_chapters.length > 0
                          ? `<div class="atlas-row"><span class="atlas-label">高频章节</span><div class="atlas-hot-chips">${item.hot_chapters
                              .map((c) => {
                                const code = extractPrimaryCode(c);
                                return code
                                  ? `<a class="chapter-chip" href="#/chapters/${escapeHtml(code)}">第${escapeHtml(code)}章</a>`
                                  : `<span class="badge badge-neutral">${escapeHtml(String(c))}</span>`;
                              })
                              .join('')}</div></div>`
                          : item.hot_chapters
                            ? `<div class="atlas-row"><span class="atlas-label">高频章节</span><div>${renderInline(String(item.hot_chapters))}</div></div>`
                            : ''
                      }
                    </div>
                  </details>
                `
              )
              .join('')}
          </div>
        </section>
      `
          : ''
      }

      <section class="comp-full-section">
        <div class="section-header">
          <h2 class="section-title serif-heading">全书 43 章高频变形母题库</h2>
          <span class="section-sub tabular-nums">当前显示 ${matchedTwists} 类变形</span>
        </div>
        ${
          systemsHtml ||
          '<div class="empty-state card"><p>没有找到匹配的变形套路条目，试试更换关键词或系统筛选。</p></div>'
        }
      </section>
    `;
  }

  function renderContent() {
    const qLower = searchQuery.trim().toLowerCase();
    const bodyEl = container.querySelector('#comp-body');
    if (!bodyEl) return;

    if (activeTab === 'mnemonics') {
      bodyEl.innerHTML = renderMnemonicsBody(qLower);
    } else if (activeTab === 'traps') {
      bodyEl.innerHTML = renderTrapsBody(qLower);
    } else {
      bodyEl.innerHTML = renderTwistsBody(qLower);
    }
  }

  function renderShell() {
    const tabMeta = {
      mnemonics: '15大必背 + 全书103条口诀',
      traps: '3大跨章总表 + 172组易错辨析',
      twists: '6大变形图谱 + 106类母题反制',
    };

    ctx.setTopbar({
      title: '跨章速查汇编',
      meta: tabMeta[activeTab] || '',
      showBack: false,
    });

    container.innerHTML = `
      <div class="compendiums-view page-container">
        <div class="comp-toolbar card">
          <div class="segmented-tabs" role="tablist" aria-label="汇编专题切换">
            <button type="button" class="segmented-tab ${activeTab === 'mnemonics' ? 'is-active' : ''}" data-comp-tab="mnemonics" role="tab" aria-selected="${activeTab === 'mnemonics'}">
              口诀总表
            </button>
            <button type="button" class="segmented-tab ${activeTab === 'traps' ? 'is-active' : ''}" data-comp-tab="traps" role="tab" aria-selected="${activeTab === 'traps'}">
              易错辨析
            </button>
            <button type="button" class="segmented-tab ${activeTab === 'twists' ? 'is-active' : ''}" data-comp-tab="twists" role="tab" aria-selected="${activeTab === 'twists'}">
              变形套路
            </button>
          </div>

          <div class="search-input-wrap">
            <span class="search-input-icon" aria-hidden="true">⌕</span>
            <input type="search" id="comp-search-input" class="text-input" value="${escapeHtml(searchQuery)}" placeholder="实时筛选药名、口诀、不良反应、机制关键词…" autocomplete="off" />
          </div>

          <div class="filter-pills comp-system-pills" role="group" aria-label="按药理学系统筛选">
            <button type="button" class="filter-pill ${activeSystem === 'all' ? 'is-active' : ''}" data-comp-sys="all">全部系统</button>
            ${systemsList
              .map(
                (s) => `
                  <button type="button" class="filter-pill ${activeSystem === s.id ? 'is-active' : ''}" data-comp-sys="${escapeHtml(s.id)}">
                    ${escapeHtml(s.range || s.id)} · ${escapeHtml(s.name.split('、')[0].slice(0, 8))}
                  </button>
                `
              )
              .join('')}
          </div>
        </div>

        <div id="comp-body"></div>
      </div>
    `;

    renderContent();
  }

  function onClick(e) {
    const tabBtn = e.target.closest('[data-comp-tab]');
    if (tabBtn) {
      const nextTab = tabBtn.dataset.compTab;
      if (nextTab !== activeTab) {
        activeTab = nextTab;
        if (window.location.hash !== `#/compendiums/${activeTab}`) {
          history.replaceState(null, '', `#/compendiums/${activeTab}`);
        }
        renderShell();
      }
      return;
    }

    const sysBtn = e.target.closest('[data-comp-sys]');
    if (sysBtn) {
      activeSystem = sysBtn.dataset.compSys;
      container.querySelectorAll('[data-comp-sys]').forEach((b) => {
        b.classList.toggle('is-active', b === sysBtn);
      });
      renderContent();
      return;
    }

    const crossBtn = e.target.closest('[data-cross-table]');
    if (crossBtn) {
      activeCrossTableIdx = Number(crossBtn.dataset.crossTable) || 0;
      renderContent();
      return;
    }

    const maskBtn = e.target.closest('[data-action="toggle-mask"]');
    if (maskBtn) {
      maskSelfTest = !maskSelfTest;
      renderContent();
      return;
    }

    const peekBox = e.target.closest('[data-comp-peek]');
    if (peekBox && maskSelfTest) {
      peekBox.classList.toggle('is-masked');
    }
  }

  function onInput(e) {
    if (e.target.id === 'comp-search-input') {
      searchQuery = e.target.value || '';
      renderContent();
    }
  }

  renderShell();
  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);

  return () => {
    container.removeEventListener('click', onClick);
    container.removeEventListener('input', onInput);
  };
}
