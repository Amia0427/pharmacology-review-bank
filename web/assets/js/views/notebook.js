import { loadManifest, loadQuestions } from '../data.js';
import { store, showToast } from '../store.js';
import { escapeHtml, renderInline } from '../richtext.js';

const TYPE_LABELS = {
  single_choice: '单选',
  multiple_choice: '多选',
  judge: '判断',
  fill_blank: '填空',
  term: '名解',
  essay: '简答',
};

const MASTERY_LABELS = {
  master: '掌握',
  familiar: '熟悉',
  understand: '了解',
};

function getAnswerMap() {
  const st = store.getState ? store.getState() : {};
  return st.answers || {};
}

function isAnsweredRecord(rec) {
  return Boolean(
    rec && (rec.updatedAt || rec.answeredAt || rec.selected !== undefined || rec.selfGrade || rec.isCorrect !== undefined)
  );
}

function stripPreview(text, maxLen = 96) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export async function renderNotebook(container, params, ctx) {
  const validTabs = ['wrong', 'bookmarks', 'stats'];
  let activeTab = validTabs.includes(params?.tab) ? params.tab : 'wrong';
  let wrongSort = 'chapter'; // 'chapter' | 'freq'
  let editingNoteId = null;

  ctx.setTopbar({
    title: '错题本与掌握统计',
    meta: '错题攻坚 · 收藏笔记 · 进度分析',
    showBack: false,
  });

  container.innerHTML = `<div class="view-loading"><div class="loading-spinner"></div><span>正在载入学习记录…</span></div>`;

  let manifest;
  let allQuestions;
  try {
    [manifest, allQuestions] = await Promise.all([loadManifest(), loadQuestions()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>数据加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  const questionsById = new Map(allQuestions.map((q) => [q.id, q]));
  const chaptersByCode = new Map(manifest.chapters.map((c) => [c.code, c]));

  function renderWrongCard(q, rec) {
    const wrongEntry = store.getWrongEntry ? store.getWrongEntry(q.id) : null;
    const wrongCount = wrongEntry?.count || rec?.wrongCount || 1;
    const gradeBadge =
      rec?.selfGrade === 'fuzzy'
        ? '<span class="badge badge-gold">模糊需复看</span>'
        : rec?.selfGrade === 'unmastered'
          ? '<span class="badge badge-trap">未掌握</span>'
          : `<span class="badge badge-trap tabular-nums">错 ${wrongCount} 次</span>`;

    return `
      <article class="notebook-q-card card" data-qid="${escapeHtml(q.id)}">
        <div class="nb-q-meta">
          <span class="chapter-code-badge">${escapeHtml(q.code)}</span>
          <span class="badge badge-type">${escapeHtml(TYPE_LABELS[q.question_type] || q.question_type)}</span>
          <span class="badge badge-${escapeHtml(q.mastery_level || 'familiar')}">${escapeHtml(MASTERY_LABELS[q.mastery_level] || '')}</span>
          ${gradeBadge}
        </div>
        <button type="button" class="kp-tag-pill is-compact" data-nb-kp="${escapeHtml(q.id)}">
          <span aria-hidden="true">📖</span>
          <span>${renderInline(q.knowledge_tag || '查看考点')}</span>
        </button>
        <div class="nb-q-stem">${renderInline(stripPreview(q.stem, 120))}</div>
        <div class="nb-q-actions">
          <button type="button" class="btn btn-soft btn-sm" data-nb-practice="${escapeHtml(q.id)}">单题重练</button>
          <button type="button" class="btn btn-ghost btn-sm" data-nb-kp="${escapeHtml(q.id)}">悬浮知识点</button>
          <button type="button" class="btn btn-ghost btn-sm text-correct" data-nb-resolve="${escapeHtml(q.id)}">✓ 已攻克</button>
        </div>
      </article>
    `;
  }

  function renderWrongTab() {
    const wrongIds = store.getWrongIds ? store.getWrongIds() : [];
    const answers = getAnswerMap();
    const wrongQuestions = wrongIds.map((id) => questionsById.get(id)).filter(Boolean);

    if (wrongQuestions.length === 0) {
      return `
        <div class="empty-state card">
          <div class="empty-icon" aria-hidden="true">✓</div>
          <h3>错题本目前空空如也</h3>
          <p>刷题中答错的客观题，以及自评为「模糊」或「未掌握」的主观题，都会自动收录到这里。</p>
          <a class="btn btn-primary" href="#/quiz">去题库刷题</a>
        </div>
      `;
    }

    // Group by chapter
    const byChapter = new Map();
    for (const q of wrongQuestions) {
      if (!byChapter.has(q.code)) byChapter.set(q.code, []);
      byChapter.get(q.code).push(q);
    }

    let listHtml = '';
    if (wrongSort === 'freq') {
      const sorted = wrongQuestions
        .slice()
        .sort((a, b) => {
          const cb = (store.getWrongEntry?.(b.id)?.count) || answers[b.id]?.wrongCount || 1;
          const ca = (store.getWrongEntry?.(a.id)?.count) || answers[a.id]?.wrongCount || 1;
          return cb - ca;
        });
      listHtml = `<div class="nb-card-stack">${sorted.map((q) => renderWrongCard(q, answers[q.id])).join('')}</div>`;
    } else {
      const sortedCodes = Array.from(byChapter.keys()).sort();
      listHtml = sortedCodes
        .map((code) => {
          const ch = chaptersByCode.get(code);
          const list = byChapter.get(code);
          return `
            <section class="nb-chapter-group">
              <div class="nb-chapter-head">
                <div class="nb-chapter-title-wrap">
                  <span class="chapter-code-badge">${escapeHtml(code)}</span>
                  <h3 class="nb-chapter-title">${escapeHtml(ch?.title || `第${code}章`)}</h3>
                  <span class="badge badge-trap tabular-nums">${list.length} 题</span>
                </div>
                <div class="nb-chapter-btns">
                  <button type="button" class="btn btn-soft btn-sm" data-retry-chapter-wrong="${escapeHtml(code)}">重刷本章错题</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-clear-chapter-wrong="${escapeHtml(code)}">清空本章</button>
                </div>
              </div>
              <div class="nb-card-stack">
                ${list.map((q) => renderWrongCard(q, answers[q.id])).join('')}
              </div>
            </section>
          `;
        })
        .join('');
    }

    return `
      <section class="nb-banner card">
        <div class="nb-banner-info">
          <h2 class="serif-heading nb-banner-title">错题攻坚清单</h2>
          <p class="muted-text tabular-nums">共 ${wrongQuestions.length} 道待巩固错题，分布于 ${byChapter.size} 个章节</p>
        </div>
        <div class="nb-banner-actions">
          <div class="filter-pills">
            <button type="button" class="filter-pill ${wrongSort === 'chapter' ? 'is-active' : ''}" data-wrong-sort="chapter">按章节</button>
            <button type="button" class="filter-pill ${wrongSort === 'freq' ? 'is-active' : ''}" data-wrong-sort="freq">按错频</button>
          </div>
          <button type="button" class="btn btn-primary" data-nb-action="retry-all-wrong">重刷全部错题 (${wrongQuestions.length})</button>
        </div>
      </section>
      ${listHtml}
    `;
  }

  function renderBookmarksTab() {
    const bmIds = store.getBookmarkedIds ? store.getBookmarkedIds() : [];
    const bmQuestions = bmIds.map((id) => questionsById.get(id)).filter(Boolean);

    if (bmQuestions.length === 0) {
      return `
        <div class="empty-state card">
          <div class="empty-icon" aria-hidden="true">☆</div>
          <h3>收藏夹暂无题目</h3>
          <p>在刷题过程中点击底部「收藏」按钮，可将重点母题、难记病例题收入收藏夹并附上个人笔记。</p>
          <a class="btn btn-primary" href="#/quiz">去题库浏览</a>
        </div>
      `;
    }

    return `
      <section class="nb-banner card">
        <div class="nb-banner-info">
          <h2 class="serif-heading nb-banner-title">精选收藏夹</h2>
          <p class="muted-text tabular-nums">已收藏 ${bmQuestions.length} 道重点题目，支持个人复习笔记</p>
        </div>
        <div class="nb-banner-actions">
          <button type="button" class="btn btn-primary" data-nb-action="retry-all-bookmarks">专项重刷收藏题 (${bmQuestions.length})</button>
        </div>
      </section>

      <div class="nb-card-stack">
        ${bmQuestions
          .map((q) => {
            const note = store.getNote ? store.getNote(q.id) || '' : '';
            const isEditing = editingNoteId === q.id;
            return `
              <article class="notebook-q-card card" data-qid="${escapeHtml(q.id)}">
                <div class="nb-q-meta">
                  <span class="chapter-code-badge">${escapeHtml(q.code)}</span>
                  <span class="chapter-mini-name">${escapeHtml(q.chapter_title || '')}</span>
                  <span class="badge badge-type">${escapeHtml(TYPE_LABELS[q.question_type] || q.question_type)}</span>
                  <span class="badge badge-${escapeHtml(q.mastery_level || 'familiar')}">${escapeHtml(MASTERY_LABELS[q.mastery_level] || '')}</span>
                </div>
                <button type="button" class="kp-tag-pill is-compact" data-nb-kp="${escapeHtml(q.id)}">
                  <span aria-hidden="true">📖</span>
                  <span>${renderInline(q.knowledge_tag || '查看考点')}</span>
                </button>
                <div class="nb-q-stem">${renderInline(stripPreview(q.stem, 130))}</div>

                ${
                  isEditing
                    ? `
                  <div class="nb-note-editor">
                    <textarea class="textarea-input" id="nb-note-input-${escapeHtml(q.id)}" rows="2" placeholder="输入个人复习笔记…">${escapeHtml(note)}</textarea>
                    <div class="nb-note-editor-btns">
                      <button type="button" class="btn btn-ghost btn-sm" data-nb-cancel-note>取消</button>
                      <button type="button" class="btn btn-primary btn-sm" data-nb-save-note="${escapeHtml(q.id)}">保存笔记</button>
                    </div>
                  </div>
                `
                    : note
                      ? `<div class="nb-note-preview"><span class="nb-note-label">我的笔记：</span>${escapeHtml(note)}</div>`
                      : ''
                }

                <div class="nb-q-actions">
                  <button type="button" class="btn btn-soft btn-sm" data-nb-practice="${escapeHtml(q.id)}">查看/刷题</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-nb-edit-note="${escapeHtml(q.id)}">
                    ${note ? '✎ 编辑笔记' : '+ 添加笔记'}
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" data-nb-kp="${escapeHtml(q.id)}">悬浮知识点</button>
                  <button type="button" class="btn btn-ghost btn-sm text-trap" data-nb-unbookmark="${escapeHtml(q.id)}">取消收藏</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderStatsTab() {
    const answers = getAnswerMap();
    const wrongSet = new Set(store.getWrongIds ? store.getWrongIds() : []);

    let totalAnswered = 0;
    let totalCorrect = 0;
    let totalRead = 0;
    const chStats = Object.create(null);

    for (const ch of manifest.chapters) {
      const isRead = store.isChapterRead ? store.isChapterRead(ch.code) : false;
      if (isRead) totalRead += 1;
      chStats[ch.code] = {
        code: ch.code,
        title: ch.title,
        system_id: ch.system_id,
        teaching_mode: ch.teaching_mode,
        isRead,
        total: 0,
        answered: 0,
        correct: 0,
        wrong: 0,
      };
    }

    for (const q of allQuestions) {
      const st = chStats[q.code];
      if (!st) continue;
      st.total += 1;
      const rec = answers[q.id];
      if (isAnsweredRecord(rec)) {
        st.answered += 1;
        totalAnswered += 1;
        const ok = rec.isCorrect === true || rec.selfGrade === 'mastered';
        if (ok) {
          st.correct += 1;
          totalCorrect += 1;
        }
      }
      if (wrongSet.has(q.id)) {
        st.wrong += 1;
      }
    }

    const totalQ = allQuestions.length;
    const overallPct = totalQ > 0 ? Math.round((totalAnswered / totalQ) * 100) : 0;
    const overallAcc = totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;

    // Identify weak chapters: have wrong > 0 OR (answered > 0 && accuracy < 80%)
    const weakChapters = Object.values(chStats)
      .filter((s) => s.wrong > 0 || (s.answered > 0 && s.correct / s.answered < 0.8))
      .map((s) => ({
        ...s,
        acc: s.answered > 0 ? Math.round((s.correct / s.answered) * 100) : 0,
      }))
      .sort((a, b) => {
        if (b.wrong !== a.wrong) return b.wrong - a.wrong;
        return a.acc - b.acc;
      })
      .slice(0, 8);

    const systemsHtml = manifest.systems
      .map((sys) => {
        let sysTotal = 0;
        let sysAns = 0;
        let sysCor = 0;
        let sysWrong = 0;
        for (const code of sys.codes) {
          const s = chStats[code];
          if (!s) continue;
          sysTotal += s.total;
          sysAns += s.answered;
          sysCor += s.correct;
          sysWrong += s.wrong;
        }
        const sysPct = sysTotal > 0 ? Math.round((sysAns / sysTotal) * 100) : 0;
        const sysAcc = sysAns > 0 ? Math.round((sysCor / sysAns) * 100) : null;

        return `
          <div class="stat-system-row">
            <div class="stat-system-top">
              <div class="stat-system-name">
                <span class="system-range-chip">${escapeHtml(sys.range || '')}</span>
                <strong>${escapeHtml(sys.name)}</strong>
              </div>
              <div class="stat-system-nums tabular-nums">
                <span>已刷 ${sysAns}/${sysTotal} (${sysPct}%)</span>
                <span>·</span>
                <span>正确率 ${sysAcc !== null ? `${sysAcc}%` : '—'}</span>
                ${sysWrong > 0 ? `<span>·</span><span class="text-trap">${sysWrong}错</span>` : ''}
              </div>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${sysPct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    const allChapterRowsHtml = manifest.chapters
      .map((ch) => {
        const s = chStats[ch.code];
        const pct = s.total > 0 ? Math.round((s.answered / s.total) * 100) : 0;
        const acc = s.answered > 0 ? Math.round((s.correct / s.answered) * 100) : null;
        return `
          <div class="stat-chapter-row">
            <div class="stat-ch-left">
              <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
              <a class="stat-ch-title" href="#/chapters/${escapeHtml(ch.code)}">${escapeHtml(ch.title)}</a>
              ${s.isRead ? '<span class="badge badge-done">已读</span>' : ''}
            </div>
            <div class="stat-ch-mid">
              <div class="mini-progress-track">
                <div class="mini-progress-fill" style="width:${pct}%"></div>
              </div>
              <div class="stat-ch-nums tabular-nums">
                <span>${s.answered}/${s.total}</span>
                <span>正确率 ${acc !== null ? `${acc}%` : '—'}</span>
                ${s.wrong > 0 ? `<span class="text-trap">${s.wrong}错</span>` : ''}
              </div>
            </div>
            <div class="stat-ch-right">
              <a class="btn btn-soft btn-sm" href="#/quiz?chapter=${escapeHtml(ch.code)}">刷题</a>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="card stats-overview-card">
        <div class="stat-kpi-grid">
          <div class="stat-kpi-item">
            <span class="stat-kpi-label">总体刷题进度</span>
            <strong class="stat-kpi-value tabular-nums">${overallPct}%</strong>
          </div>
          <div class="stat-kpi-item">
            <span class="stat-kpi-label">已刷 / 总题数</span>
            <strong class="stat-kpi-value tabular-nums">${totalAnswered}<small>/${totalQ}</small></strong>
          </div>
          <div class="stat-kpi-item">
            <span class="stat-kpi-label">综合正确率</span>
            <strong class="stat-kpi-value tabular-nums">${totalAnswered > 0 ? `${overallAcc}%` : '—'}</strong>
          </div>
          <div class="stat-kpi-item">
            <span class="stat-kpi-label">精讲已读章数</span>
            <strong class="stat-kpi-value tabular-nums">${totalRead}<small>/${manifest.chapters.length}</small></strong>
          </div>
        </div>
      </section>

      ${
        weakChapters.length > 0
          ? `
        <section class="card stats-section">
          <div class="section-header">
            <h2 class="section-title serif-heading">薄弱章节优先强化榜</h2>
            <span class="section-sub">按错题数与正确率自动排序</span>
          </div>
          <div class="weak-chapters-list">
            ${weakChapters
              .map(
                (w) => `
                  <div class="weak-chapter-item">
                    <div class="weak-chapter-info">
                      <span class="chapter-code-badge">${escapeHtml(w.code)}</span>
                      <div>
                        <strong class="weak-chapter-title">${escapeHtml(w.title)}</strong>
                        <div class="muted-text tabular-nums">
                          错题 ${w.wrong} 道 · 正确率 ${w.acc}% · 已刷 ${w.answered}/${w.total}
                        </div>
                      </div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm" data-weak-boost="${escapeHtml(w.code)}">
                      薄弱章强化刷题
                    </button>
                  </div>
                `
              )
              .join('')}
          </div>
        </section>
      `
          : ''
      }

      <section class="card stats-section">
        <div class="section-header">
          <h2 class="section-title serif-heading">五大药理学系统掌握分布</h2>
        </div>
        <div class="stat-systems-stack">${systemsHtml}</div>
      </section>

      <section class="card stats-section">
        <div class="section-header">
          <h2 class="section-title serif-heading">全书 43 章掌握明细</h2>
        </div>
        <div class="stat-chapters-stack">${allChapterRowsHtml}</div>
      </section>
    `;
  }

  function render() {
    const wrongCount = store.getWrongIds ? store.getWrongIds().length : 0;
    const bmCount = store.getBookmarkedIds ? store.getBookmarkedIds().length : 0;

    const tabMeta = {
      wrong: `${wrongCount} 道待巩固错题`,
      bookmarks: `${bmCount} 道收藏题目`,
      stats: '5大系统 · 43章进度追踪',
    };

    ctx.setTopbar({
      title: '错题收藏与统计',
      meta: tabMeta[activeTab] || '',
      showBack: false,
    });

    let tabBody = '';
    if (activeTab === 'wrong') tabBody = renderWrongTab();
    else if (activeTab === 'bookmarks') tabBody = renderBookmarksTab();
    else tabBody = renderStatsTab();

    container.innerHTML = `
      <div class="notebook-view page-container">
        <div class="nb-tabs-bar card">
          <div class="segmented-tabs" role="tablist" aria-label="错题收藏与统计标签">
            <button type="button" class="segmented-tab ${activeTab === 'wrong' ? 'is-active' : ''}" data-nb-tab="wrong" role="tab" aria-selected="${activeTab === 'wrong'}">
              错题本 <span class="tab-count tabular-nums">(${wrongCount})</span>
            </button>
            <button type="button" class="segmented-tab ${activeTab === 'bookmarks' ? 'is-active' : ''}" data-nb-tab="bookmarks" role="tab" aria-selected="${activeTab === 'bookmarks'}">
              收藏夹 <span class="tab-count tabular-nums">(${bmCount})</span>
            </button>
            <button type="button" class="segmented-tab ${activeTab === 'stats' ? 'is-active' : ''}" data-nb-tab="stats" role="tab" aria-selected="${activeTab === 'stats'}">
              掌握统计
            </button>
          </div>
        </div>
        <div class="nb-body">${tabBody}</div>
      </div>
    `;
  }

  function onClick(e) {
    const tabBtn = e.target.closest('[data-nb-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.nbTab;
      if (next !== activeTab) {
        activeTab = next;
        editingNoteId = null;
        if (window.location.hash !== `#/notebook/${activeTab}`) {
          history.replaceState(null, '', `#/notebook/${activeTab}`);
        }
        render();
      }
      return;
    }

    const sortBtn = e.target.closest('[data-wrong-sort]');
    if (sortBtn) {
      wrongSort = sortBtn.dataset.wrongSort;
      render();
      return;
    }

    const nbAction = e.target.closest('[data-nb-action]');
    if (nbAction) {
      const act = nbAction.dataset.nbAction;
      if (act === 'retry-all-wrong') {
        ctx.launchQuiz({ status: 'wrong', mode: 'practice', title: '错题本全部重刷' });
      } else if (act === 'retry-all-bookmarks') {
        ctx.launchQuiz({ status: 'bookmarked', mode: 'practice', title: '收藏夹专项重刷' });
      }
      return;
    }

    const retryChBtn = e.target.closest('[data-retry-chapter-wrong]');
    if (retryChBtn) {
      const code = retryChBtn.dataset.retryChapterWrong;
      const ch = chaptersByCode.get(code);
      ctx.launchQuiz({
        chapter: code,
        status: 'wrong',
        mode: 'practice',
        title: `第${code}章${ch ? ` ${ch.title}` : ''} · 错题重刷`,
      });
      return;
    }

    const clearChBtn = e.target.closest('[data-clear-chapter-wrong]');
    if (clearChBtn) {
      const code = clearChBtn.dataset.clearChapterWrong;
      if (store.clearWrongBookByChapter) {
        store.clearWrongBookByChapter(code);
        showToast(`已清空第${code}章错题记录`, 'info');
        render();
      }
      return;
    }

    const practiceBtn = e.target.closest('[data-nb-practice]');
    if (practiceBtn) {
      const qid = practiceBtn.dataset.nbPractice;
      ctx.launchQuiz({ qid, mode: 'practice', title: '单题专项复习' });
      return;
    }

    const kpBtn = e.target.closest('[data-nb-kp]');
    if (kpBtn) {
      const qid = kpBtn.dataset.nbKp;
      const q = questionsById.get(qid);
      if (q) ctx.floatingKP?.openForQuestion?.(q);
      return;
    }

    const resolveBtn = e.target.closest('[data-nb-resolve]');
    if (resolveBtn) {
      const qid = resolveBtn.dataset.nbResolve;
      if (store.removeFromWrongBook) {
        store.removeFromWrongBook(qid);
        showToast('已标记攻克并移出错题本', 'success');
        render();
      }
      return;
    }

    const unbmBtn = e.target.closest('[data-nb-unbookmark]');
    if (unbmBtn) {
      const qid = unbmBtn.dataset.nbUnbookmark;
      if (store.toggleBookmark) {
        store.toggleBookmark(qid);
        showToast('已取消收藏', 'info');
        render();
      }
      return;
    }

    const editNoteBtn = e.target.closest('[data-nb-edit-note]');
    if (editNoteBtn) {
      editingNoteId = editNoteBtn.dataset.nbEditNote;
      render();
      const input = container.querySelector(`#nb-note-input-${CSS.escape(editingNoteId)}`);
      input?.focus();
      return;
    }

    if (e.target.closest('[data-nb-cancel-note]')) {
      editingNoteId = null;
      render();
      return;
    }

    const saveNoteBtn = e.target.closest('[data-nb-save-note]');
    if (saveNoteBtn) {
      const qid = saveNoteBtn.dataset.nbSaveNote;
      const input = container.querySelector(`#nb-note-input-${CSS.escape(qid)}`);
      if (input && store.setNote) {
        store.setNote(qid, input.value.trim());
        editingNoteId = null;
        showToast('笔记已保存', 'success');
        render();
      }
      return;
    }

    const weakBtn = e.target.closest('[data-weak-boost]');
    if (weakBtn) {
      const code = weakBtn.dataset.weakBoost;
      const ch = chaptersByCode.get(code);
      ctx.launchQuiz({
        chapter: code,
        mode: 'practice',
        title: `第${code}章${ch ? ` ${ch.title}` : ''} · 薄弱章强化`,
      });
    }
  }

  render();
  container.addEventListener('click', onClick);
  const unsub = store.subscribe ? store.subscribe(() => {
    if (!editingNoteId) render();
  }) : null;

  return () => {
    container.removeEventListener('click', onClick);
    if (typeof unsub === 'function') unsub();
  };
}
