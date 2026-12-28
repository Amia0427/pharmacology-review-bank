# 发布验收记录

## 2026-12-28 UTC

- 数据构建：`python tools/build_web.py --verify`
- 结果：通过
- 题库规模：43 章、580 题、508 个知识点
- 资源检查：0 个隐私泄漏，0 个模拟卷文件引用，19/19 个 LaTeX 命令通过白名单检查
- GitHub：<https://github.com/Amia0427/pharmacology-review-bank>，提交 `310e0d7`
- Cloudflare Pages：<https://pharmacology-review-bank.pages.dev/>
- Cloudflare 部署：生产部署 `6cb9d928-f421-4cc3-ad0e-15bf435d4e08`，分支 `main`
- 线上验证：`/data/manifest.json` 与 `/data/questions.json` 返回 200，线上数据为 43 章、580 题、508 个知识点
