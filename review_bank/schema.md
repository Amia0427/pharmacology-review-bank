# 药理学本科期末复习题库 Schema 规范 (`review_bank/schema.md`)

本文档定义 `review_bank/` 复习题库系统的全部结构化数据文件格式、字段约束、校验规则与构建渲染约定，供各章节编撰、模拟卷编制、自动化构建 (`tools/build_review_bank.py`) 与质量审计 (`tools/verify_review_bank.py`) 统一遵循。

---

## 1. 目录与文件总览

```text
review_bank/
├── README.md                          # 自动生成的总览导航与统计报告
├── schema.md                          # 本规范文档
├── syllabus_index.json                # 43章教学大纲索引、源题库映射、配额与缺口清单
├── data/
│   ├── chapters/
│   │   ├── 00.json                    # 单章主数据（00.json ~ 42.json，共43个文件）
│   │   └── ...
│   ├── review_questions.jsonl         # 自动合并的全量复习题库（每行1道题JSON）
│   ├── chapter_guides.jsonl           # 自动合并的全量章节复习精讲（每行1章JSON）
│   └── mock_exams.json                # 2套期末机考全真模拟卷数据
├── chapters/
│   ├── 00_绪论.md                      # 自动渲染的章节复习手册（含折叠解析）
│   └── ...
├── mock_exams/
│   ├── 模拟卷A_期末机考全真模拟.md       # 自动渲染的模拟卷A（含折叠解析）
│   └── 模拟卷B_期末机考综合拔高.md       # 自动渲染的模拟卷B（含折叠解析）
└── reports/
    ├── audit_results.json             # 自动生成的全库审计结构化结果
    └── coverage_and_audit_report.md   # 自动生成的覆盖度与质量审计报告
```

> **核心原则**：
> 1. 所有手工/协作编撰仅写入 `review_bank/data/chapters/XX.json` 与 `review_bank/data/mock_exams.json`。
> 2. `review_questions.jsonl`、`chapter_guides.jsonl`、`chapters/*.md`、`mock_exams/*.md`、`README.md` 均由 `tools/build_review_bank.py` 确定性生成。
> 3. 严禁修改原始 `chapters/`、`structured/` 以及原有 `tools/build_bank.py`、`tools/search_bank.py`、`tools/verify_bank.py`。
> 4. 严禁在任何文件内出现隐私、具体专业/院校/内部机构/人员姓名/地域文化/在线平台名称与链接或本机绝对路径；统一采用“药理学本科期末复习”通用表述。

---

## 2. 单章数据文件：`data/chapters/XX.json`

文件名使用两位补零的大纲章号（`00.json` 至 `42.json`），UTF-8 编码，顶层为单个 JSON Object。

### 2.1 顶层字段

| 字段名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `syllabus_chapter_num` | `integer` | 是 | 大纲章号，`0` ~ `42`（与 `syllabus_index.json` 严格一致） |
| `code` | `string` | 是 | 两位补零章号字符串，如 `"00"`, `"01"`, ..., `"42"` |
| `title` | `string` | 是 | 章节标题（与 `syllabus_index.json` 一致，不含“第X章”前缀或统一简洁章名） |
| `teaching_mode` | `string` | 是 | 枚举：`"lecture"`（大课讲授，27章）或 `"self_study"`（自主学习，16章） |
| `hours` | `number` | 是 | 对应学时（如 `1`, `1.5`, `2`, `3`, `4`） |
| `source_chapter_nums` | `array<integer>` | 是 | 映射到 `structured/chapters.json` 的源章号列表（如 `[2]`，第38章为 `[39, 40]`） |
| `syllabus_outline` | `object` | 是 | 脱敏后的大纲考点框架（见 2.2） |
| `study_guide` | `object` | 是 | 双层复习精讲（见 2.3） |
| `questions` | `array<object>` | 是 | 本章精选与补充的复习题目列表（见 2.4） |

### 2.2 `syllabus_outline` 对象

| 字段名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `master` | `array<string>` | 是 | “掌握”层次考点条目（至少 1 条） |
| `familiar` | `array<string>` | 是 | “熟悉”层次考点条目（可为非空数组） |
| `understand` | `array<string>` | 是 | “了解”层次考点条目（可为非空数组） |
| `key_points` | `array<string>` | 是 | 本章教学重点条目（至少 1 条） |
| `difficult_points` | `array<string>` | 是 | 本章教学难点条目（至少 1 条） |

### 2.3 `study_guide` 对象

| 字段名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `core_summary` | `string` | 是 | 本章核心框架与机考命题主线精讲（非空，建议 150~600 字，支持 Markdown 列表/加粗） |
| `common_traps` | `array<object>` | 是 | 易混易错辨析列表（讲授章建议 ≥3 条，自学章 ≥2 条） |
| `mnemonics` | `array<object>` | 是 | 速记口诀与逐字拆解列表（讲授章建议 ≥2 条，自学章 ≥1 条） |
| `twist_patterns` | `array<object>` | 是 | 常见变式/反问/病例改写考法与应对策略（讲授章建议 ≥2 条，自学章 ≥1 条） |

各子对象字段定义：

- **`common_traps[]`**：
  - `topic` (`string`, 必填)：易错主题（如 `"副作用 vs 毒性反应"`）
  - `confusion` (`string`, 必填)：常见混淆点或错误直觉
  - `clarification` (`string`, 必填)：精准鉴别要点与判题锚点
- **`mnemonics[]`**：
  - `title` (`string`, 必填)：口诀标题（如 `"M受体激动效应速记"`）
  - `formula` (`string`, 必填)：精炼口诀正文
  - `breakdown` (`string`, 必填)：逐字/逐句对应药理机制与代表药物拆解（禁止只给口诀不解释）
- **`twist_patterns[]`**：
  - `pattern_name` (`string`, 必填)：变式题型名称（如 `"正说反问型"`、`"A2临床病例替换型"`、`"量效曲线图形移位型"`）
  - `how_it_twists` (`string`, 必填)：命题如何变形设坑
  - `counter_strategy` (`string`, 必填)：快速识破与解题步骤

### 2.4 `questions[]` 题目对象

| 字段名 | 类型 | 必填 | 约束与说明 |
|---|---|---|---|
| `id` | `string` | 是 | 章节内唯一编号，正则：`^rev-\d{2}-\d{3}$`（如 `"rev-01-001"`），编号与章 `code` 一致 |
| `origin` | `string` | 是 | 枚举：`"source_bank"`（源自 `structured/questions.jsonl`） \| `"syllabus_supplement"`（补齐大纲缺口） \| `"ability_extension"`（能力拔高/临床案例应用） |
| `source_id` | `string \| null` | 是 | 当 `origin == "source_bank"` 时**必须**为 `structured/questions.jsonl` 中真实存在的 `id`（全局不重复）；当 `origin != "source_bank"` 时**必须**为 `null` |
| `mastery_level` | `string` | 是 | 枚举：`"master"`（掌握） \| `"familiar"`（熟悉） \| `"understand"`（了解） |
| `ability_dimension` | `string` | 是 | 枚举：`"knowledge"`（三基知识考察） \| `"application"`（临床分析/综合应用能力考察） |
| `question_type` | `string` | 是 | 枚举：客观题 `"single_choice"`, `"multiple_choice"`, `"judge"`；主观题 `"fill_blank"`, `"term"`, `"essay"` |
| `subtype` | `string \| null` | 是 | 当 `question_type == "single_choice"` 时取 `"A1"` \| `"A2"` \| `"B"`；其他题型通常为 `null` |
| `knowledge_tag` | `string` | 是 | 精准考点标签（非空，如 `"竞争性拮抗药与量-效曲线"`） |
| `stem` | `string` | 是 | 题干文本（非空；源自 `source_bank` 时保持原意完整） |
| `options` | `object \| null` | 是 | 选项字典，如 `{"A": "...", "B": "...", "C": "...", "D": "...", "E": "..."}`。`single_choice`（非B型）与 `multiple_choice` **必须**为非空 dict（≥4项）；B型题、`judge`、`fill_blank`、`term`、`essay` 为 `null` |
| `shared_options` | `object \| null` | 是 | B型配伍题共用备选答案字典（如 `{"A": "...", ..., "E": "..."}`）。当 `subtype == "B"` 时**必须**为非空 dict；其他题型必须为 `null` |
| `answer` | `string` | 是 | 标准答案（非空）。源自 `source_bank` 时必须与 `structured/questions.jsonl` 严格一致：<br>- `single_choice`：单大写字母 `"A"`~`"E"`<br>- `multiple_choice`：升序大写字母串如 `"ABCD"`<br>- `judge`：`"√"` 或 `"×"`<br>- `fill_blank` / `term` / `essay`：规范化空白后与源答案文本一致 |
| `explanation` | `string` | 是 | 深度解析（非空，需讲清正确依据及关键干扰项排除逻辑） |
| `pitfall_note` | `string` | 是 | 本题避坑提示（非空，点出最易错选项或高频混淆概念） |
| `mnemonic_anchor` | `string` | 是 | 记忆锚点/速记口诀短语（非空） |
| `twist_variants` | `array<string>` | 是 | 1~3 条变式考法/追问提示（每条非空字符串，帮助“做一题会一类”） |

#### 示例：`data/chapters/01.json` 片段

```json
{
  "syllabus_chapter_num": 1,
  "code": "01",
  "title": "药物效应动力学",
  "teaching_mode": "lecture",
  "hours": 4,
  "source_chapter_nums": [2],
  "syllabus_outline": {
    "master": ["药效学重要概念：副作用、毒性反应、后遗效应、停药反应、变态反应、特异质反应等"],
    "familiar": ["药物作用的两重性、选择性、对症治疗与对因治疗"],
    "understand": ["药物的基本作用、非受体机制、受体类型与第二信使"],
    "key_points": ["不良反应分类与特点、量-效关系指标、作用于受体的药物分类"],
    "difficult_points": ["量-效曲线、受体与药物相互作用学说"]
  },
  "study_guide": {
    "core_summary": "本章是药理学总论的效应核心……",
    "common_traps": [
      {
        "topic": "副作用 vs 毒性反应",
        "confusion": "误以为只要有害就是毒性反应，或把治疗量下的不良反应归为毒性",
        "clarification": "副作用发生在治疗剂量下、固有且可预料、随目的可转化；毒性反应由剂量过大/蓄积/高度敏感引起，对机体造成损害。"
      }
    ],
    "mnemonics": [
      {
        "title": "受体拮抗药量效曲线移位",
        "formula": "竞争平行右移高不变，非竞右移压顶峰",
        "breakdown": "竞争性拮抗药可逆结合同一位点，增加激动药剂量可恢复最大效能（平行右移、Emax不变）；非竞争性拮抗药不可逆或变构结合，右移且Emax下降。"
      }
    ],
    "twist_patterns": [
      {
        "pattern_name": "曲线位置对比推效能与效价",
        "how_it_twists": "给出两条曲线的左右与高低关系，混考效价强度与最大效能",
        "counter_strategy": "口诀“左大右小看效价，高大低小看效能”：横轴看位置（越左ED50越小、效价越强），纵轴看高度（越高Emax越大、效能越强）。"
      }
    ]
  },
  "questions": [
    {
      "id": "rev-01-001",
      "origin": "source_bank",
      "source_id": "ch02-sc-005",
      "mastery_level": "master",
      "ability_dimension": "knowledge",
      "question_type": "single_choice",
      "subtype": "A1",
      "knowledge_tag": "副作用的定义与特征",
      "stem": "药物的副作用是（）",
      "options": {
        "A": "一种过敏反应",
        "B": "因用量过大所致无关的药理作用",
        "C": "由于患者高度敏感所致",
        "D": "在治疗剂量下产生的与治疗目的无关的药理作用",
        "E": "因用药时间过长所致的毒性"
      },
      "shared_options": null,
      "answer": "D",
      "explanation": "副作用是在治疗剂量下出现的与治疗目的无关的固有药理作用，根源在于药物选择性低……",
      "pitfall_note": "切勿将“治疗剂量下的固有作用（副作用）”与“超剂量损害（毒性反应）”或“免疫介导（变态反应）”混淆。",
      "mnemonic_anchor": "治量固有选择低，目的切换可互转",
      "twist_variants": [
        "若改为临床情境：阿托品治疗胃肠绞痛时出现口干属于哪类不良反应？（副作用）",
        "若问副作用产生的药理学基础是什么？（药物作用选择性低）"
      ]
    }
  ]
}
```

---

## 3. 自动合并产物：`data/review_questions.jsonl` 与 `data/chapter_guides.jsonl`

由 `tools/build_review_bank.py` 扫描 `review_bank/data/chapters/*.json`（按 `syllabus_chapter_num` 升序）自动生成，禁止手工编辑。

### 3.1 `data/review_questions.jsonl`

每行一个 JSON Object，包含单题全部字段并附加章节元信息：
- 继承 `questions[]` 全部字段；
- 附加字段：`syllabus_chapter_num`, `code`, `chapter_title`, `teaching_mode`, `hours`。

### 3.2 `data/chapter_guides.jsonl`

每行一个 JSON Object，对应一章的复习精讲与统计：
- `syllabus_chapter_num`, `code`, `title`, `teaching_mode`, `hours`, `source_chapter_nums`
- `syllabus_outline`
- `study_guide`
- `question_stats`：`total`, `by_origin`, `by_mastery`, `by_type`, `by_ability`

---

## 4. 期末机考模拟卷：`data/mock_exams.json`

顶层为包含 **2 个**模拟卷对象的 JSON Array（模拟卷 A 与模拟卷 B）。

### 4.1 试卷对象字段

| 字段名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | `string` | 是 | `"mock-A"` 或 `"mock-B"` |
| `title` | `string` | 是 | 试卷主标题（如 `"药理学本科期末机考全真模拟卷（A卷）"`） |
| `subtitle` | `string` | 是 | 试卷定位副标题 |
| `total_points` | `number` | 是 | 必须为 `100` |
| `blueprint` | `object` | 是 | 组卷蓝图说明（见下） |
| `questions` | `array<object>` | 是 | 试题数组，各题 `points` 之和必须等于 `100` |

**`blueprint` 推荐字段**：
- `duration_minutes` (`integer`)：建议考试时长（如 `90` 或 `100`）
- `knowledge_points` (`number`)：三基知识题分值，目标约 `40` 分（允许校验区间 36~44 分）
- `application_points` (`number`)：能力应用题分值，目标约 `60` 分（允许校验区间 56~64 分）
- `sections` (`array<object>`)：各题型大题配置（`section`, `count`, `points_each`, `subtotal`）

### 4.2 模拟卷单题对象字段

| 字段名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `exam_q_num` | `integer` | 是 | 卷内连续题号，从 `1` 开始递增 |
| `points` | `number` | 是 | 本题分值（正数） |
| `section` | `string` | 是 | 所属大题名称，如 `"一、A1/A2型单项选择题"`, `"二、B型配伍选择题"`, `"三、多项选择题"`, `"四、判断题"`, `"五、简答与病例分析题"` |
| `origin` | `string` | 是 | `"source_bank"` \| `"syllabus_supplement"` \| `"ability_extension"` |
| `source_id` | `string \| null` | 是 | 若源自 `structured/questions.jsonl` 则填原 `id`（须与源库答案一致），否则为 `null` |
| `syllabus_chapter_num` | `integer` | 是 | 所属大纲章号（`0` ~ `42`） |
| `mastery_level` | `string` | 是 | `"master"` \| `"familiar"` \| `"understand"` |
| `ability_dimension` | `string` | 是 | `"knowledge"`（约40%分值） \| `"application"`（约60%分值） |
| `question_type` | `string` | 是 | `"single_choice"` \| `"multiple_choice"` \| `"judge"` \| `"fill_blank"` \| `"term"` \| `"essay"` |
| `subtype` | `string \| null` | 是 | `"A1"` \| `"A2"` \| `"B"` \| `null` |
| `knowledge_tag` | `string` | 是 | 考点标签（非空） |
| `stem` | `string` | 是 | 题干 |
| `options` | `object \| null` | 是 | 选项字典或 `null` |
| `shared_options` | `object \| null` | 是 | B型题共用选项字典或 `null` |
| `answer` | `string` | 是 | 标准答案 |
| `explanation` | `string` | 是 | 深度解析 |
| `pitfall_note` | `string` | 是 | 避坑提示 |
| `mnemonic_anchor` | `string` | 是 | 记忆锚点 |
| `twist_variants` | `array<string>` | 是 | 1~3 条变式考法 |

---

## 5. Markdown 渲染规范

1. **章节文件命名**：`review_bank/chapters/{code}_{short_title}.md`（`short_title` 取自 `syllabus_index.json`）。
2. **结构顺序**：
   - 标题与元信息徽章（授课方式、学时、源题库映射、目标配额/实际题量）
   - 一、教学大纲考点一览（掌握 / 熟悉 / 了解 / 重点 / 难点）
   - 二、双层复习精讲（核心主线 + 易混易错对比表 + 速记口诀与逐字拆解 + 常见变式与应对）
   - 三、精选与补充复习题（按题型分组：`single_choice`[A1/A2/B] → `multiple_choice` → `judge` → `fill_blank` → `term` → `essay`；B型题按相同 `shared_options` 合并展示共用备选答案）
3. **答案折叠规范**：每道题下方**必须**使用标准 HTML 折叠块（开闭标签严格配对）：

```markdown
<details>
<summary>点击查看答案与深度解析</summary>

- **标准答案**：D
- **考点标签**：副作用的定义与特征（掌握 / 知识考察）
- **深度解析**：...
- **避坑提示**：...
- **记忆锚点**：...
- **变式延伸**：
  1. ...
  2. ...

</details>
```

4. **模拟卷渲染**：
   - `review_bank/mock_exams/模拟卷A_期末机考全真模拟.md`
   - `review_bank/mock_exams/模拟卷B_期末机考综合拔高.md`
   - 顶部展示满分、建议时长与知识/能力蓝图，按 `section` 分组渲染全部题目，每题均附带独立 `<details>` 折叠解析。

---

## 6. 自动化校验清单 (`tools/verify_review_bank.py`)

| 校验项 | 级别 | 规则说明 |
|---|---|---|
| JSON 语法与 Schema 完整性 | ERROR | 全部必填字段存在、类型与枚举值合法、`id` 格式合规 |
| 精讲与题目注解非空 | ERROR | `core_summary`、`common_traps`、`mnemonics`、`twist_patterns`、`explanation`、`pitfall_note`、`mnemonic_anchor`、`twist_variants`(1~3条) 均非空 |
| 源题库一致性 | ERROR | `origin=="source_bank"` 的 `source_id` 必存在于 `structured/questions.jsonl`；全库无重复 `source_id`；客观题答案严格相等，主观题标准化空白后相等 |
| 题量与层级配额 | WARN/ERROR | 讲授27章合计约495题（掌握~70%、熟悉~20%、了解~10%，客观80~85%）；自学16章合计约85题（每章3~8道掌握题） |
| 模拟卷蓝图校验 | ERROR | 共2套卷，每套满分=100，`knowledge`/`application` 分值比例约 40%/60%（允许 ±5% 浮动） |
| Markdown 折叠块配对 | ERROR | 所有渲染 `.md` 文件中 `<details>` 与 `</details>` 数量严格相等且嵌套合法 |
| 零隐私泄露扫描 | ERROR | 通用 PII/路径/URL 正则 + 可选外部 `--blocklist-file` 全量扫描，要求 **0 命中** |
