> [!IMPORTANT]
> 本仓库的最终复习资料已整合迁移至统一仓库：**[Amia0427/medical-exam-review](https://github.com/Amia0427/medical-exam-review)**（对应目录：[$subpath](https://github.com/Amia0427/medical-exam-review/tree/main/pharmacology/review-bank)）。
> 本仓库已归档为只读状态，仅作历史备份与原始素材留存。

---

# 药理学本科期末复习题库

药理学本科期末复习系统，包含 43 章精讲、580 道复习题、508 个知识点、错题本、章节速查和离线缓存。网页入口位于 [`web/index.html`](web/index.html)。

## 在线访问

- Cloudflare Pages：<https://pharmacology-review-bank.pages.dev/>
- GitHub：<https://github.com/Amia0427/pharmacology-review-bank>

## 本地运行

在项目根目录执行：

```bash
python -m http.server 8000 --directory web
```

然后打开 <http://localhost:8000>。直接双击 HTML 文件会影响部分本地数据加载，建议使用静态 HTTP 服务。

## 数据构建与验收

网页数据由 `tools/build_web.py` 从 `review_bank/data` 生成。构建并验收：

```bash
python tools/build_web.py --verify
```

2026-12-28 UTC 验收结果：43 章、580 题、508 个知识点，隐私与模拟卷扫描通过，LaTeX 命令检查通过。

## 目录

- `web/`：可直接部署的静态网页
- `review_bank/`：题库、章节指南、模拟卷和审计报告
- `chapters/`：原始章节资料
- `structured/`：结构化题库与校验产物
- `tools/`：构建和校验脚本
