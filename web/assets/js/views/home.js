import { loadManifest, loadQuestions } from '../data.js';
import { store } from '../store.js';
import { escapeHtml } from '../richtext.js';

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了，注意护眼';
  if (hour < 11) return '清晨好，开启高效复习';
  if (hour < 14) return '午间好，稳步推进考点';
  if (hour < 18) return '下午好，继续精进药理';
  if (hour < 22) return '晚上好，巩固今日收获';
  return '晚安时段，建议切换护眼暗夜';
}

function getAnswerMap() {
  const st = store.getState ? store.getState() : {};
  return st.answers || {};
}

function computeProgress(questions) {
  const answers = getAnswerMap();
  const wrongSet = new Set(store.getWrongIds ? store.getWrongIds() : []);
  const bookmarkSet = new Set(store.getBookmarkedIds ? store.getBookmarkedIds() : []);

  let answered = 0;
  let correct = 0;
  const byChapter = Object.create(null);

  for (const q of questions) {
    const code = q.code;
    if (!byChapter[code]) {
      byChapter[code] = { total: 0, answered: 0, correct: 0, wrong: 0 };
    }
    byChapter[code].total += 1;

    const rec = answers[q.id];
    if (rec && (rec.updatedAt || rec.answeredAt || rec.selected !== undefined || rec.selfGrade || rec.isCorrect !== undefined)) {
      answered += 1;
      byChapter[code].answered += 1;
      const isRight = rec.isCorrect === true || rec.selfGrade === 'mastered';
      if (isRight) {
        correct += 1;
        byChapter[code].correct += 1;
      }
    }
    if (wrongSet.has(q.id)) {
      byChapter[code].wrong += 1;
    }
  }

  const total = questions.length;
  const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
  const pct = total > 0 ? Math.round((answered / total) * 100) : 0;

  return {
    total,
    answered,
    correct,
    accuracy,
    pct,
    wrongCount: wrongSet.size,
    bookmarkCount: bookmarkSet.size,
    byChapter,
  };
}

export async function renderHome(container, params, ctx) {
  ctx.setTopbar({
    title: '药理学复习总览',
    meta: '43章精讲 · 580题库',
    showBack: false,
  });

  container.innerHTML = `<div class="view-loading"><div class="loading-spinner"></div><span>正在载入复习总览…</span></div>`;

  let manifest;
  let questions;
  try {
    [manifest, questions] = await Promise.all([loadManifest(), loadQuestions()]);
  } catch (err) {
    container.innerHTML = `<div class="empty-state card"><h3>数据加载失败</h3><p>${escapeHtml(err.message || '请刷新重试')}</p></div>`;
    return () => {};
  }

  const chaptersByCode = new Map(manifest.chapters.map((ch) => [ch.code, ch]));
  const lastSession = store.getLastSession ? store.getLastSession() : null;

  let activeFilter = 'all'; // 'all' | 'lecture' | 'self_study' | 'incomplete'
  const expandedSystems = new Set();

  // Default expand system of last visited chapter, otherwise first system
  let defaultSystemId = manifest.systems[0]?.id || 'sys-1';
  const lastCode = lastSession?.code || lastSession?.chapterCode;
  if (lastCode && chaptersByCode.has(lastCode)) {
    defaultSystemId = chaptersByCode.get(lastCode).system_id || defaultSystemId;
  }
  expandedSystems.add(defaultSystemId);

  function render() {
    const prog = computeProgress(questions);
    const session = store.getLastSession ? store.getLastSession() : null;
    const totalChapters = manifest.meta?.total_chapters || manifest.chapters.length;
    const lectureCount = manifest.chapters.filter((c) => c.teaching_mode === 'lecture').length;
    const selfStudyCount = manifest.chapters.filter((c) => c.teaching_mode === 'self_study').length;
    const lectureQs = questions.filter((q) => q.teaching_mode === 'lecture').length;
    const selfStudyQs = questions.filter((q) => q.teaching_mode === 'self_study').length;

    let readCount = 0;
    for (const ch of manifest.chapters) {
      if (store.isChapterRead && store.isChapterRead(ch.code)) readCount += 1;
    }

    const radius = 40;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - prog.pct / 100);

    const primaryCtaText = session
      ? `继续上次复习${session.label ? ` · ${session.label}` : session.title ? ` · ${session.title}` : ''}`
      : '开始大课重点刷题';

    const systemsHtml = manifest.systems
      .map((sys) => {
        const sysChapters = sys.codes
          .map((code) => chaptersByCode.get(code))
          .filter(Boolean);

        let sysTotalQ = 0;
        let sysAnsweredQ = 0;
        for (const ch of sysChapters) {
          const st = prog.byChapter[ch.code] || { total: ch.question_stats?.total || 0, answered: 0 };
          sysTotalQ += st.total;
          sysAnsweredQ += st.answered;
        }
        const sysPct = sysTotalQ > 0 ? Math.round((sysAnsweredQ / sysTotalQ) * 100) : 0;

        const filteredChapters = sysChapters.filter((ch) => {
          const st = prog.byChapter[ch.code] || { total: ch.question_stats?.total || 0, answered: 0 };
          if (activeFilter === 'lecture') return ch.teaching_mode === 'lecture';
          if (activeFilter === 'self_study') return ch.teaching_mode === 'self_study';
          if (activeFilter === 'incomplete') return st.answered < st.total;
          return true;
        });

        if (filteredChapters.length === 0) return '';

        const isExpanded = expandedSystems.has(sys.id) || activeFilter !== 'all';

        const rowsHtml = filteredChapters
          .map((ch) => {
            const st = prog.byChapter[ch.code] || { total: ch.question_stats?.total || 0, answered: 0, wrong: 0 };
            const chPct = st.total > 0 ? Math.round((st.answered / st.total) * 100) : 0;
            const isRead = store.isChapterRead ? store.isChapterRead(ch.code) : false;
            const isLecture = ch.teaching_mode === 'lecture';

            return `
              <div class="chapter-row" data-code="${escapeHtml(ch.code)}">
                <div class="chapter-row-main">
                  <div class="chapter-row-head">
                    <span class="chapter-code-badge">${escapeHtml(ch.code)}</span>
                    <a class="chapter-row-title" href="#/chapters/${escapeHtml(ch.code)}">${escapeHtml(ch.title)}</a>
                    ${isRead ? '<span class="badge badge-done" title="已精读">已读</span>' : ''}
                  </div>
                  <div class="chapter-row-meta">
                    <span class="badge ${isLecture ? 'badge-lecture' : 'badge-self'}">${isLecture ? '大课讲授' : '自主学习'}</span>
                    <span class="meta-dot">${escapeHtml(String(ch.hours))}学时</span>
                    <span class="meta-dot tabular-nums">${st.answered}/${st.total} 题</span>
                    ${st.wrong > 0 ? `<span class="meta-dot text-trap tabular-nums">${st.wrong} 错题</span>` : ''}
                  </div>
                  <div class="mini-progress-track" aria-label="本章刷题进度 ${chPct}%">
                    <div class="mini-progress-fill" style="width:${chPct}%"></div>
                  </div>
                </div>
                <div class="chapter-row-actions">
                  <a class="btn btn-ghost btn-sm" href="#/chapters/${escapeHtml(ch.code)}">精讲</a>
                  <a class="btn btn-soft btn-sm" href="#/quiz?chapter=${escapeHtml(ch.code)}">刷题</a>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <section class="system-accordion card ${isExpanded ? 'is-open' : ''}" data-system-id="${escapeHtml(sys.id)}">
            <button type="button" class="system-accordion-trigger" data-toggle-system="${escapeHtml(sys.id)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
              <div class="system-acc-left">
                <div class="system-acc-title-row">
                  <span class="system-range-chip">${escapeHtml(sys.range || `${sys.codes[0]}–${sys.codes[sys.codes.length - 1]}`)}</span>
                  <h3 class="system-acc-title">${escapeHtml(sys.name)}</h3>
                </div>
                <div class="system-acc-sub tabular-nums">
                  <span>${filteredChapters.length} 章</span>
                  <span>·</span>
                  <span>已刷 ${sysAnsweredQ}/${sysTotalQ} 题 (${sysPct}%)</span>
                </div>
              </div>
              <div class="system-acc-right">
                <div class="system-mini-bar">
                  <div class="system-mini-bar-fill" style="width:${sysPct}%"></div>
                </div>
                <span class="accordion-chevron" aria-hidden="true">▾</span>
              </div>
            </button>
            <div class="system-accordion-body" ${isExpanded ? '' : 'hidden'}>
              <div class="chapter-list">${rowsHtml}</div>
            </div>
          </section>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="home-view page-container">
        <section class="hero-card card">
          <div class="hero-main">
            <div class="hero-copy">
              <div class="hero-eyebrow">药理学本科期末复习 · 全离线护眼刷题台</div>
              <h1 class="hero-title serif-heading">${escapeHtml(getTimeGreeting())}</h1>
              <p class="hero-subtitle">覆盖 ${totalChapters} 章教学大纲精讲、${prog.total} 道分层精选题与 ${manifest.meta?.total_knowledge_points || 508} 条教材原文，刷题随时唤出悬浮知识点对照。</p>
              <div class="hero-cta-row">
                <button type="button" class="btn btn-primary btn-lg" id="home-primary-cta">
                  <span>${escapeHtml(primaryCtaText)}</span>
                  <span aria-hidden="true">→</span>
                </button>
                <a class="btn btn-secondary" href="#/quiz">自由组题</a>
              </div>
            </div>
            <div class="hero-ring-wrap" aria-label="总体刷题进度 ${prog.pct}%">
              <svg class="progress-ring" viewBox="0 0 100 100" width="104" height="104">
                <circle class="progress-ring-bg" cx="50" cy="50" r="${radius}" fill="none" stroke-width="8"></circle>
                <circle class="progress-ring-fill" cx="50" cy="50" r="${radius}" fill="none" stroke-width="8"
                  stroke-dasharray="${circumference.toFixed(2)}"
                  stroke-dashoffset="${dashOffset.toFixed(2)}"
                  stroke-linecap="round"
                  transform="rotate(-90 50 50)"></circle>
              </svg>
              <div class="progress-ring-label">
                <strong class="tabular-nums">${prog.pct}%</strong>
                <span>总进度</span>
              </div>
            </div>
          </div>

          <div class="hero-progress-bar">
            <div class="hero-progress-meta tabular-nums">
              <span>已刷题目 <strong>${prog.answered}</strong> / ${prog.total}</span>
              <span>已精读 <strong>${readCount}</strong> / ${totalChapters} 章</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${prog.pct}%"></div>
            </div>
          </div>

          <div class="stat-kpi-grid">
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">已刷题数</span>
              <strong class="stat-kpi-value tabular-nums">${prog.answered}<small>/${prog.total}</small></strong>
            </div>
            <div class="stat-kpi-item">
              <span class="stat-kpi-label">整体正确率</span>
              <strong class="stat-kpi-value tabular-nums">${prog.answered > 0 ? `${prog.accuracy}%` : '—'}</strong>
            </div>
            <a class="stat-kpi-item is-clickable" href="#/notebook/wrong">
              <span class="stat-kpi-label">待巩固错题</span>
              <strong class="stat-kpi-value text-trap tabular-nums">${prog.wrongCount}</strong>
            </a>
            <a class="stat-kpi-item is-clickable" href="#/notebook/bookmarks">
              <span class="stat-kpi-label">已收藏题目</span>
              <strong class="stat-kpi-value text-accent tabular-nums">${prog.bookmarkCount}</strong>
            </a>
          </div>
        </section>

        <section class="section-block">
          <div class="section-header">
            <h2 class="section-title serif-heading">快捷复习通道</h2>
            <span class="section-sub">按复习阶段一键切入</span>
          </div>
          <div class="quick-actions-grid">
            <button type="button" class="quick-card card" data-quick="lecture">
              <div class="quick-card-badge badge-lecture">核心权重</div>
              <h3 class="quick-card-title">大课讲授 ${lectureCount} 章突击</h3>
              <p class="quick-card-desc tabular-nums">${lectureQs} 道高频核心题，直击期末主干分值</p>
            </button>
            <button type="button" class="quick-card card" data-quick="self_study">
              <div class="quick-card-badge badge-self">高效扫盲</div>
              <h3 class="quick-card-title">自学核心 ${selfStudyCount} 章扫盲</h3>
              <p class="quick-card-desc tabular-nums">${selfStudyQs} 道精选必考点，快速补齐短板</p>
            </button>
            <button type="button" class="quick-card card" data-quick="mnemonics">
              <div class="quick-card-badge badge-gold">考前速背</div>
              <h3 class="quick-card-title">考前30分钟15大口诀</h3>
              <p class="quick-card-desc">全书高频记忆锚点与逐字拆解翻卡自测</p>
            </button>
            <button type="button" class="quick-card card" data-quick="random20">
              <div class="quick-card-badge badge-accent">随机检验</div>
              <h3 class="quick-card-title">随机小测（20题未做优先）</h3>
              <p class="quick-card-desc">从 580 题库智能抽题，优先抽取未刷题</p>
            </button>
          </div>
        </section>

        <section class="section-block">
          <div class="section-header section-header-wrap">
            <div>
              <h2 class="section-title serif-heading">五大药理学系统 · 43 章目录</h2>
              <span class="section-sub">支持按授课模式与未完成状态快速筛选</span>
            </div>
            <div class="filter-pills" role="tablist" aria-label="章节筛选">
              <button type="button" class="filter-pill ${activeFilter === 'all' ? 'is-active' : ''}" data-home-filter="all">全部 (${totalChapters})</button>
              <button type="button" class="filter-pill ${activeFilter === 'lecture' ? 'is-active' : ''}" data-home-filter="lecture">大课讲授 (${lectureCount})</button>
              <button type="button" class="filter-pill ${activeFilter === 'self_study' ? 'is-active' : ''}" data-home-filter="self_study">自主学习 (${selfStudyCount})</button>
              <button type="button" class="filter-pill ${activeFilter === 'incomplete' ? 'is-active' : ''}" data-home-filter="incomplete">未完成</button>
            </div>
          </div>

          <div class="systems-stack">
            ${systemsHtml || '<div class="empty-state card"><p>当前筛选条件下已全部完成，太棒了！</p></div>'}
          </div>
        </section>
      </div>
    `;
  }

  function handleClick(e) {
    const primaryCta = e.target.closest('#home-primary-cta');
    if (primaryCta) {
      const session = store.getLastSession ? store.getLastSession() : null;
      if (session) {
        if (session.hash) {
          ctx.navigate(session.hash);
          return;
        }
        if (session.route) {
          ctx.navigate(session.route);
          return;
        }
        const sCode = session.code || session.chapterCode;
        if (session.type === 'chapter' && sCode) {
          ctx.navigate(`#/chapters/${sCode}`);
          return;
        }
        if (session.type === 'quiz' && session.config) {
          ctx.launchQuiz(session.config);
          return;
        }
        if (sCode) {
          ctx.navigate(`#/chapters/${sCode}`);
          return;
        }
      }
      ctx.launchQuiz({
        teaching_mode: 'lecture',
        title: '大课讲授 27 章重点突击',
      });
      return;
    }

    const quickBtn = e.target.closest('[data-quick]');
    if (quickBtn) {
      const action = quickBtn.dataset.quick;
      if (action === 'lecture') {
        ctx.launchQuiz({
          teaching_mode: 'lecture',
          title: '大课讲授 27 章突击',
        });
      } else if (action === 'self_study') {
        ctx.launchQuiz({
          teaching_mode: 'self_study',
          title: '自学核心 16 章扫盲',
        });
      } else if (action === 'mnemonics') {
        ctx.navigate('#/compendiums/mnemonics');
      } else if (action === 'random20') {
        ctx.launchQuiz({
          random: 20,
          order: 'random',
          prioritizeUnanswered: true,
          title: '随机小测（20题未做优先）',
        });
      }
      return;
    }

    const filterBtn = e.target.closest('[data-home-filter]');
    if (filterBtn) {
      activeFilter = filterBtn.dataset.homeFilter;
      render();
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-system]');
    if (toggleBtn) {
      const sysId = toggleBtn.dataset.toggleSystem;
      if (expandedSystems.has(sysId)) {
        expandedSystems.delete(sysId);
      } else {
        expandedSystems.add(sysId);
      }
      const section = toggleBtn.closest('.system-accordion');
      const body = section?.querySelector('.system-accordion-body');
      const open = expandedSystems.has(sysId);
      if (section && body) {
        section.classList.toggle('is-open', open);
        toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        body.hidden = !open;
      } else {
        render();
      }
    }
  }

  render();
  container.addEventListener('click', handleClick);
  const unsub = store.subscribe ? store.subscribe(() => render()) : null;

  return () => {
    container.removeEventListener('click', handleClick);
    if (typeof unsub === 'function') unsub();
  };
}
