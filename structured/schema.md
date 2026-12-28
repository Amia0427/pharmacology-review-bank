# 药理学结构化学习与题库 Schema 文档

本文档描述 `tools/build_bank.py` 生成的全部结构化数据文件与 SQLite 数据库结构。原始文件 `chapters/*.md` 保持只读不被修改。

## 产物清单

| 文件路径 | 格式 | 说明 |
| --- | --- | --- |
| `structured/chapters.json` | JSON 数组 | 全部 43 章元数据及统计汇总 |
| `structured/knowledge_points.jsonl` | JSONL | 全部 `内容提要` 知识点，每行一条 |
| `structured/questions.jsonl` | JSONL | 全部去重后的试题及答案解析，每行一条 |
| `structured/by_chapter/01.json` .. `43.json` | JSON | 按章组织的 `{chapter, knowledge_points, questions, anomalies}` |
| `structured/pharmacology.db` | SQLite 3 (FTS5) | 关系表 + 中文友好 `trigram` 全文检索索引 |
| `structured/reports/validation_report.md` | Markdown | 构建统计、题型分布及分章明细 |
| `structured/reports/anomalies.json` | JSON | 待复核题目（`needs_review`）与未匹配答案明细 |

---

## 1. `chapters.json`

每条记录字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `chapter_num` | `int` | 章节序号（1..43） |
| `code` | `string` | 两位补零章号（`"01"`..`"43"`） |
| `title` | `string` | 完整章节标题（来自 `chapters/README.md`），如 `"第一章 绪言"` |
| `short_title` | `string` | 去除“第X章”后的短标题，如 `"绪言"` |
| `page` | `int \| null` | 原书起始页码 |
| `source_file` | `string` | 原始 Markdown 相对路径，如 `"chapters/01_第一章_绪言.md"` |
| `line_count` | `int` | 原始 Markdown 总行数 |
| `kp_count` | `int` | 本章知识点数量 |
| `question_count` | `int` | 本章去重后题目数量 |
| `answered_count` | `int` | 本章已匹配答案的题目数量 |
| `needs_review_count` | `int` | 本章 `status == "needs_review"` 题目数量 |
| `dedup_removed_count` | `int` | 本章去重移除的区块/条目数量 |
| `question_type_counts` | `object` | 各题型题量，键为 `single_choice` / `multiple_choice` / `judge` / `fill_blank` / `term` / `essay` |
| `notes` | `string \| null` | 预处理说明、重复标题折叠或跨章跳转提示（如第 39 章指向第 40 章） |

---

## 2. `knowledge_points.jsonl`

每行一个 JSON 对象：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 全局唯一 ID，如 `"ch01-kp-001"` |
| `chapter_num` | `int` | 所属章节号 |
| `chapter_title` | `string` | 所属章节标题 |
| `section_path` | `string[]` | 层级路径，如 `["内容提要", "一、大环内酯类"]` |
| `heading` | `string` | 知识点标题/术语 |
| `content` | `string` | 知识点正文内容 |
| `source_file` | `string` | 原始 Markdown 相对路径 |
| `source_lines` | `[int, int]` | 原始文件 1-based 起止行号 |
| `dedup_note` | `string \| null` | 若本章存在重复 `内容提要` 区块，记录去重说明 |

---

## 3. `questions.jsonl`

每行一个 JSON 对象：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 全局唯一 ID，格式 `ch{XX}-{sc\|mc\|jg\|fb\|tm\|es}-{NNN}` |
| `chapter_num` | `int` | 所属章节号 |
| `chapter_title` | `string` | 所属章节标题 |
| `question_type` | `string` | `single_choice` / `multiple_choice` / `judge` / `fill_blank` / `term` / `essay` |
| `question_type_label` | `string` | `单项选择题` / `多项选择题` / `判断题` / `填空题` / `名词解释` / `问答题` |
| `subtype` | `string \| null` | 单选题子题型：`A1`、`A2`、`B`；其他题型为 `null` |
| `number` | `int \| null` | 原章节题型内题号 |
| `stem` | `string` | 题干文本 |
| `options` | `object \| null` | 独立选项字典 `{"A": "...", "B": "...", ...}`；非选择题或仅共用选项时为 `null` |
| `shared_options` | `object \| null` | B 型题共用备选答案字典 `{"A": "...", "B": "...", ...}`；否则为 `null` |
| `answer` | `string \| null` | 标准答案（单选题如 `"A"`，多选题如 `"ABC"`，判断题 `"√"` / `"×"`，其余为文本） |
| `explanation` | `string \| null` | 答案解析（若原文无单独解析则为 `null`） |
| `related_kp_ids` | `string[]` | 同章关联知识点 ID 列表（最多 3 个） |
| `source_file` | `string` | 原始 Markdown 相对路径 |
| `source_lines` | `[int, int]` | 题目在原始文件中的 1-based 起止行号 |
| `answer_source_lines` | `[int, int] \| null` | 答案在原始文件中的 1-based 起止行号 |
| `status` | `string` | `"ok"` 或 `"needs_review"` |
| `anomalies` | `string[]` | 异常标签列表，如 `missing_answer`、`incomplete_options: ...`、`unnumbered_question` |

---

## 4. `structured/by_chapter/01.json` .. `43.json`

```json
{
  "chapter": { "...chapters.json 单条记录..." },
  "knowledge_points": [ "...本章 knowledge_points.jsonl 记录..." ],
  "questions": [ "...本章 questions.jsonl 记录..." ],
  "anomalies": [ "...本章 needs_review / unmatched_answer 记录..." ]
}
```

---

## 5. SQLite 数据库 `structured/pharmacology.db`

使用 Python 标准库 `sqlite3` 构建，全文索引使用 FTS5 `trigram` 分词器（原生支持 ≥3 字符的中文与英文子串匹配；1–2 字符中文查询建议搭配 `LIKE` 回退）。

### 表 `chapters`

```sql
CREATE TABLE chapters (
    chapter_num INTEGER PRIMARY KEY,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    short_title TEXT NOT NULL,
    page INTEGER,
    source_file TEXT NOT NULL,
    line_count INTEGER NOT NULL,
    kp_count INTEGER NOT NULL,
    question_count INTEGER NOT NULL,
    answered_count INTEGER NOT NULL,
    needs_review_count INTEGER NOT NULL,
    dedup_removed_count INTEGER NOT NULL,
    question_type_counts_json TEXT NOT NULL,
    notes TEXT
);
```

### 表 `knowledge_points`

```sql
CREATE TABLE knowledge_points (
    id TEXT PRIMARY KEY,
    chapter_num INTEGER NOT NULL,
    chapter_title TEXT NOT NULL,
    section_path_json TEXT NOT NULL,
    heading TEXT NOT NULL,
    content TEXT NOT NULL,
    source_file TEXT NOT NULL,
    source_lines_json TEXT NOT NULL,
    dedup_note TEXT
);
```

### 表 `questions`

```sql
CREATE TABLE questions (
    id TEXT PRIMARY KEY,
    chapter_num INTEGER NOT NULL,
    chapter_title TEXT NOT NULL,
    question_type TEXT NOT NULL,
    question_type_label TEXT NOT NULL,
    subtype TEXT,
    number INTEGER,
    stem TEXT NOT NULL,
    options_json TEXT,
    shared_options_json TEXT,
    answer TEXT,
    explanation TEXT,
    related_kp_ids_json TEXT NOT NULL,
    source_file TEXT NOT NULL,
    source_lines_json TEXT NOT NULL,
    answer_source_lines_json TEXT,
    status TEXT NOT NULL,
    anomalies_json TEXT NOT NULL
);
```

索引：`idx_kp_chapter`、`idx_q_chapter`、`idx_q_type`、`idx_q_subtype`、`idx_q_status`。

### FTS5 虚表

```sql
CREATE VIRTUAL TABLE knowledge_points_fts USING fts5(
    id UNINDEXED,
    chapter_title,
    heading,
    content,
    tokenize='trigram'
);

CREATE VIRTUAL TABLE questions_fts USING fts5(
    id UNINDEXED,
    chapter_title,
    question_type_label,
    stem,
    options_text,
    answer,
    explanation,
    tokenize='trigram'
);
```

### 示例查询

```sql
-- 1. 按中文关键词全文检索题目（FTS5 trigram）
SELECT q.id, q.chapter_num, q.question_type_label, q.stem, q.answer
FROM questions_fts f
JOIN questions q ON q.id = f.id
WHERE questions_fts MATCH '青霉素' AND q.chapter_num = 33
LIMIT 10;

-- 2. 检索名词解释并显示答案
SELECT id, chapter_title, stem, answer
FROM questions
WHERE question_type = 'term' AND stem LIKE '%半衰期%';

-- 3. 检索知识点（英文缩写 ACEI）
SELECT kp.id, kp.chapter_num, kp.heading, kp.content
FROM knowledge_points_fts f
JOIN knowledge_points kp ON kp.id = f.id
WHERE knowledge_points_fts MATCH 'ACEI';

-- 4. 按题型统计题量与待复核数
SELECT question_type, question_type_label,
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'needs_review' THEN 1 ELSE 0 END) AS needs_review
FROM questions
GROUP BY question_type, question_type_label
ORDER BY total DESC;
```
