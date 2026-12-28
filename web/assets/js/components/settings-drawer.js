/**
 * settings-drawer.js — Eye-care theme selector, typography scale & line-height
 * controls, quiz behavior toggles, and JSON / Sync-Code progress backup drawer.
 */

import { store, showToast } from '../store.js';
import { escapeHtml } from '../richtext.js';

const THEMES = [
  {
    id: 'warm',
    name: '暖纸宣白',
    desc: '低蓝光 · 日间典籍',
    bg: '#F6F2E9',
    card: '#FCF9F2',
    accent: '#24665A',
    text: '#25221E',
  },
  {
    id: 'sage',
    name: '豆沙护眼绿',
    desc: '舒缓视疲劳 · 专注',
    bg: '#EBF1EC',
    card: '#F5F8F5',
    accent: '#245F4E',
    text: '#1E2B23',
  },
  {
    id: 'night',
    name: '墨玉暗夜',
    desc: '柔光低反差 · 夜间',
    bg: '#141817',
    card: '#1C2220',
    accent: '#6CB8A6',
    text: '#E4E0D8',
  },
];

const FONT_SIZES = [
  { id: 'sm', label: '紧凑', sample: '15px' },
  { id: 'md', label: '标准', sample: '16.5px' },
  { id: 'lg', label: '大字', sample: '18px' },
  { id: 'xl', label: '特大', sample: '20px' },
];

const LINE_HEIGHTS = [
  { id: 'compact', label: '紧凑', desc: '1.6' },
  { id: 'comfortable', label: '舒适', desc: '1.78' },
  { id: 'relaxed', label: '宽松', desc: '1.95' },
];

const state = {
  ctx: null,
  open: false,
  syncPanelMode: null, // null | 'export' | 'import'
  syncCodeDraft: '',
  confirmReset: false,
};

function downloadJsonFile(content, filename) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getDateStamp() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function renderDrawer() {
  const root = document.getElementById('settings-drawer-root');
  if (!root) return;
  if (!state.open) {
    root.innerHTML = '';
    return;
  }

  const settings = store.getSettings();
  const stats = store.getStats();

  root.innerHTML = `
    <div class="drawer-backdrop is-open" data-settings-backdrop>
      <aside class="settings-drawer is-open" role="dialog" aria-modal="true" aria-label="外观与学习设置">
        <header class="drawer-header">
          <div>
            <h2 class="drawer-title">阅读与学习设置</h2>
            <p class="drawer-subtitle">护眼排版实时生效 · 数据本地离线持久化</p>
          </div>
          <button type="button" class="drawer-close-btn" data-settings-close aria-label="关闭设置">✕</button>
        </header>

        <div class="drawer-body">
          <!-- 1. Eye-care themes -->
          <section class="settings-section">
            <h3 class="settings-label">护眼主题</h3>
            <div class="theme-grid">
              ${THEMES.map(
                (t) => `
                  <button
                    type="button"
                    class="theme-card ${settings.theme === t.id ? 'is-active' : ''}"
                    data-set-theme="${t.id}"
                    aria-pressed="${settings.theme === t.id}"
                  >
                    <span class="theme-swatch" style="background:${t.bg};border-color:${t.accent};">
                      <span class="theme-swatch-card" style="background:${t.card};color:${t.text};">Aa</span>
                      <span class="theme-swatch-dot" style="background:${t.accent};"></span>
                    </span>
                    <span class="theme-name">${escapeHtml(t.name)}</span>
                    <span class="theme-desc">${escapeHtml(t.desc)}</span>
                  </button>
                `
              ).join('')}
            </div>
          </section>

          <!-- 2. Font size -->
          <section class="settings-section">
            <h3 class="settings-label">正文字号</h3>
            <div class="seg-control seg-4">
              ${FONT_SIZES.map(
                (f) => `
                  <button
                    type="button"
                    class="seg-btn ${settings.fontSize === f.id ? 'is-active' : ''}"
                    data-set-fontsize="${f.id}"
                  >
                    <span>${escapeHtml(f.label)}</span>
                    <small>${escapeHtml(f.sample)}</small>
                  </button>
                `
              ).join('')}
            </div>
          </section>

          <!-- 3. Line height -->
          <section class="settings-section">
            <h3 class="settings-label">行距密度</h3>
            <div class="seg-control seg-3">
              ${LINE_HEIGHTS.map(
                (lh) => `
                  <button
                    type="button"
                    class="seg-btn ${settings.lineHeight === lh.id ? 'is-active' : ''}"
                    data-set-lineheight="${lh.id}"
                  >
                    <span>${escapeHtml(lh.label)}</span>
                    <small>${escapeHtml(lh.desc)}</small>
                  </button>
                `
              ).join('')}
            </div>
          </section>

          <!-- 4. Quiz toggles -->
          <section class="settings-section">
            <h3 class="settings-label">刷题与浮窗偏好</h3>
            <div class="settings-toggle-list">
              <label class="settings-toggle-row">
                <div class="settings-toggle-text">
                  <span>单选答对自动跳下一题</span>
                  <small>刷题模式下答对单选题约 0.65 秒后自动切换</small>
                </div>
                <input type="checkbox" class="toggle-switch" data-toggle-key="autoNextOnCorrect" ${settings.autoNextOnCorrect ? 'checked' : ''} />
              </label>

              <label class="settings-toggle-row">
                <div class="settings-toggle-text">
                  <span>错题重做答对自动移出</span>
                  <small>在错题本或刷题中再次答对后自动清除错题标记</small>
                </div>
                <input type="checkbox" class="toggle-switch" data-toggle-key="autoRemoveWrong" ${settings.autoRemoveWrong ? 'checked' : ''} />
              </label>

              <label class="settings-toggle-row">
                <div class="settings-toggle-text">
                  <span>宽屏默认右侧停靠知识点</span>
                  <small>平板横屏/桌面端（≥900px）优先分屏对照</small>
                </div>
                <input type="checkbox" class="toggle-switch" data-toggle-key="kpDocked" ${settings.kpDocked ? 'checked' : ''} />
              </label>
            </div>
          </section>

          <!-- 5. Progress backup & sync -->
          <section class="settings-section">
            <h3 class="settings-label">进度备份与跨设备同步</h3>
            <p class="settings-stats-hint">
              当前已记录：答题 ${stats.answered} 题 · 错题 ${stats.wrongBookCount} 题 · 收藏 ${stats.bookmarkCount} 题 · 已读 ${stats.readChapterCount} 章
            </p>
            <div class="backup-btn-grid">
              <button type="button" class="btn btn-secondary" data-export-json>导出 JSON 备份</button>
              <button type="button" class="btn btn-secondary" data-import-json-trigger>导入 JSON 文件</button>
              <button type="button" class="btn btn-secondary" data-copy-sync>复制跨设备同步码</button>
              <button type="button" class="btn btn-secondary" data-open-import-sync>粘贴导入同步码</button>
            </div>
            <input type="file" accept=".json,application/json" hidden data-import-json-input />

            ${
              state.syncPanelMode === 'export'
                ? `
                  <div class="sync-code-box">
                    <label class="sync-code-label">已生成同步码（全选复制到另一台设备粘贴即可）：</label>
                    <textarea class="sync-code-textarea" rows="3" readonly data-sync-export-area>${escapeHtml(state.syncCodeDraft)}</textarea>
                  </div>
                `
                : ''
            }

            ${
              state.syncPanelMode === 'import'
                ? `
                  <div class="sync-code-box">
                    <label class="sync-code-label">粘贴同步码（PHARM1:...）：</label>
                    <textarea class="sync-code-textarea" rows="3" placeholder="在此粘贴另一台设备复制的同步码…" data-sync-import-area>${escapeHtml(state.syncCodeDraft)}</textarea>
                    <div class="sync-code-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-confirm-import-sync>确认恢复进度</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-cancel-sync>取消</button>
                    </div>
                  </div>
                `
                : ''
            }
          </section>

          <!-- 6. Danger zone -->
          <section class="settings-section settings-danger">
            <h3 class="settings-label">重置学习记录</h3>
            ${
              state.confirmReset
                ? `
                  <div class="reset-confirm-box">
                    <p>确定清空所有答题记录、错题本、收藏、笔记与已读标记？（护眼主题设置会保留）</p>
                    <div class="reset-confirm-actions">
                      <button type="button" class="btn btn-danger btn-sm" data-confirm-reset-yes>确认彻底清空</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-confirm-reset-no>取消</button>
                    </div>
                  </div>
                `
                : `<button type="button" class="btn btn-danger-outline" data-request-reset>清空全部学习进度…</button>`
            }
          </section>
        </div>
      </aside>
    </div>
  `;

  bindDrawerEvents(root);
}

function bindDrawerEvents(root) {
  const backdrop = root.querySelector('[data-settings-backdrop]');
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) settingsDrawer.close();
  });

  root.querySelector('[data-settings-close]')?.addEventListener('click', () => {
    settingsDrawer.close();
  });

  root.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const theme = btn.getAttribute('data-set-theme');
      store.updateSettings({ theme });
      renderDrawer();
    });
  });

  root.querySelectorAll('[data-set-fontsize]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fontSize = btn.getAttribute('data-set-fontsize');
      store.updateSettings({ fontSize });
      renderDrawer();
    });
  });

  root.querySelectorAll('[data-set-lineheight]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lineHeight = btn.getAttribute('data-set-lineheight');
      store.updateSettings({ lineHeight });
      renderDrawer();
    });
  });

  root.querySelectorAll('[data-toggle-key]').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      const key = chk.getAttribute('data-toggle-key');
      store.updateSettings({ [key]: Boolean(e.target.checked) });
    });
  });

  // Export JSON
  root.querySelector('[data-export-json]')?.addEventListener('click', () => {
    const json = store.exportJson();
    downloadJsonFile(json, `pharm-review-backup-${getDateStamp()}.json`);
    showToast('已导出 JSON 备份文件', 'success');
  });

  // Import JSON
  const fileInput = root.querySelector('[data-import-json-input]');
  root.querySelector('[data-import-json-trigger]')?.addEventListener('click', () => {
    fileInput?.click();
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const summary = store.importJson(text);
      showToast(`导入成功：已恢复 ${summary.answered} 道答题记录、${summary.wrong} 道错题`, 'success');
      renderDrawer();
    } catch (err) {
      showToast(err.message || '导入失败', 'error');
    } finally {
      fileInput.value = '';
    }
  });

  // Copy Sync Code
  root.querySelector('[data-copy-sync]')?.addEventListener('click', async () => {
    const code = store.exportSyncCode();
    state.syncPanelMode = 'export';
    state.syncCodeDraft = code;
    renderDrawer();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        showToast('同步码已复制到剪贴板', 'success');
        return;
      }
    } catch {
      // fallback to manual select below
    }
    const ta = root.querySelector('[data-sync-export-area]');
    ta?.focus();
    ta?.select();
    showToast('已生成同步码，请手动全选复制', 'info');
  });

  // Open Import Sync Code box
  root.querySelector('[data-open-import-sync]')?.addEventListener('click', () => {
    state.syncPanelMode = 'import';
    state.syncCodeDraft = '';
    renderDrawer();
    root.querySelector('[data-sync-import-area]')?.focus();
  });

  root.querySelector('[data-confirm-import-sync]')?.addEventListener('click', () => {
    const ta = root.querySelector('[data-sync-import-area]');
    const val = ta?.value || '';
    try {
      const summary = store.importSyncCode(val);
      state.syncPanelMode = null;
      state.syncCodeDraft = '';
      showToast(`同步恢复成功：已恢复 ${summary.answered} 题进度`, 'success');
      renderDrawer();
    } catch (err) {
      showToast(err.message || '同步码无效', 'error');
    }
  });

  root.querySelector('[data-cancel-sync]')?.addEventListener('click', () => {
    state.syncPanelMode = null;
    state.syncCodeDraft = '';
    renderDrawer();
  });

  // Reset confirmation
  root.querySelector('[data-request-reset]')?.addEventListener('click', () => {
    state.confirmReset = true;
    renderDrawer();
  });
  root.querySelector('[data-confirm-reset-no]')?.addEventListener('click', () => {
    state.confirmReset = false;
    renderDrawer();
  });
  root.querySelector('[data-confirm-reset-yes]')?.addEventListener('click', () => {
    store.resetAll();
    state.confirmReset = false;
    state.syncPanelMode = null;
    showToast('已清空全部学习进度', 'info');
    renderDrawer();
  });
}

export const settingsDrawer = {
  init(ctx) {
    state.ctx = ctx;
  },

  open() {
    if (state.open) return;
    state.open = true;
    state.syncPanelMode = null;
    state.confirmReset = false;
    renderDrawer();
  },

  close() {
    if (!state.open) return;
    state.open = false;
    state.confirmReset = false;
    renderDrawer();
  },

  isOpen() {
    return state.open;
  },
};
