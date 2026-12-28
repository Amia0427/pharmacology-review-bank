#!/usr/bin/env python3
"""Deterministic builder for the Pharmacology Undergraduate Final Exam Review Bank.

Reads:
  - review_bank/syllabus_index.json
  - review_bank/data/chapters/XX.json
  - review_bank/data/mock_exams.json (optional)

Writes:
  - review_bank/data/review_questions.jsonl
  - review_bank/data/chapter_guides.jsonl
  - review_bank/chapters/{code}_{short_title}.md
  - review_bank/mock_exams/模拟卷A_期末机考全真模拟.md (when mock_exams.json exists)
  - review_bank/mock_exams/模拟卷B_期末机考综合拔高.md (when mock_exams.json exists)
  - review_bank/README.md
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REVIEW_DIR = ROOT / "review_bank"

TYPE_ORDER = [
    "single_choice",
    "multiple_choice",
    "judge",
    "fill_blank",
    "term",
    "essay",
]

TYPE_LABELS = {
    "single_choice": "单项选择题",
    "multiple_choice": "多项选择题",
    "judge": "判断题",
    "fill_blank": "填空题",
    "term": "名词解释",
    "essay": "简答题与病例分析",
}

MASTERY_LABELS = {
    "master": "掌握",
    "familiar": "熟悉",
    "understand": "了解",
}

ABILITY_LABELS = {
    "knowledge": "知识考察",
    "application": "能力考察",
}

ORIGIN_LABELS = {
    "source_bank": "源题库精选",
    "syllabus_supplement": "大纲补缺",
    "ability_extension": "能力拔高",
}

MODE_LABELS = {
    "lecture": "大课讲授",
    "self_study": "自主学习",
}

OBJECTIVE_TYPES = {"single_choice", "multiple_choice", "judge"}

MOCK_EXAM_FILENAMES = {
    "mock-A": "模拟卷A_期末机考全真模拟.md",
    "mock-B": "模拟卷B_期末机考综合拔高.md",
}


def load_json(path: Path) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def write_jsonl(path: Path, records: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def esc_cell(text: str) -> str:
    return str(text).replace("|", "\\|").replace("\r\n", " ").replace("\n", "<br>")


def format_hours(h: float | int) -> str:
    if isinstance(h, float) and h.is_integer():
        return str(int(h))
    return str(h)


def render_question_details(q: dict[str, Any]) -> list[str]:
    mastery = MASTERY_LABELS.get(q.get("mastery_level", ""), str(q.get("mastery_level", "")))
    ability = ABILITY_LABELS.get(q.get("ability_dimension", ""), str(q.get("ability_dimension", "")))
    origin = ORIGIN_LABELS.get(q.get("origin", ""), str(q.get("origin", "")))
    src_note = f" `{q['source_id']}`" if q.get("source_id") else ""
    tag_line = f"{q.get('knowledge_tag', '')}（{mastery} · {ability} · {origin}{src_note}）"

    lines = [
        "<details>",
        "<summary>点击查看答案与深度解析</summary>",
        "",
        f"- **标准答案**：{q.get('answer', '')}",
        f"- **考点标签**：{tag_line}",
        f"- **深度解析**：{q.get('explanation', '')}",
        f"- **避坑提示**：{q.get('pitfall_note', '')}",
        f"- **记忆锚点**：{q.get('mnemonic_anchor', '')}",
    ]
    variants = q.get("twist_variants") or []
    if variants:
        lines.append("- **变式延伸**：")
        for idx, v in enumerate(variants, 1):
            lines.append(f"  {idx}. {v}")
    lines.extend(["", "</details>", ""])
    return lines


def render_options(options: dict[str, str] | None) -> list[str]:
    if not options:
        return []
    lines = []
    for k in sorted(options.keys()):
        lines.append(f"- **{k}.** {options[k]}")
    lines.append("")
    return lines


def render_chapter_md(ch_data: dict[str, Any], index_entry: dict[str, Any]) -> str:
    code = ch_data["code"]
    syl_num = ch_data["syllabus_chapter_num"]
    title = ch_data["title"]
    mode = ch_data["teaching_mode"]
    hours = ch_data["hours"]
    src_nums = ch_data["source_chapter_nums"]
    outline = ch_data["syllabus_outline"]
    guide = ch_data["study_guide"]
    questions = ch_data["questions"]
    quota = index_entry["target_quota"]

    c_mastery = Counter(q["mastery_level"] for q in questions)
    c_ability = Counter(q["ability_dimension"] for q in questions)
    c_origin = Counter(q["origin"] for q in questions)
    obj_cnt = sum(1 for q in questions if q["question_type"] in OBJECTIVE_TYPES)
    subj_cnt = len(questions) - obj_cnt

    header_prefix = "绪论" if syl_num == 0 else f"第{syl_num}章 {title}"
    lines: list[str] = [
        f"# {code} {header_prefix}",
        "",
        f"> **授课方式**：{MODE_LABELS.get(mode, mode)} ｜ **学时**：{format_hours(hours)} 学时 ｜ "
        f"**源题库对应章号**：{', '.join(str(x) for x in src_nums)} ｜ "
        f"**本题库题量**：{len(questions)} 题（目标配额 {quota['total']} 题）",
        f"> **层次分布**：掌握 {c_mastery['master']} / 熟悉 {c_mastery['familiar']} / 了解 {c_mastery['understand']} ｜ "
        f"**题型分布**：客观题 {obj_cnt} / 主观题 {subj_cnt} ｜ "
        f"**能力维度**：知识 {c_ability['knowledge']} / 应用 {c_ability['application']} ｜ "
        f"**来源**：源题库 {c_origin['source_bank']} / 补缺 {c_origin['syllabus_supplement']} / 拔高 {c_origin['ability_extension']}",
        "",
        "[返回总览目录](../README.md)",
        "",
        "---",
        "",
        "## 一、教学大纲考点一览",
        "",
        "| 维度 | 核心条目 |",
        "|---|---|",
        f"| **掌握（核心必考）** | {esc_cell('；'.join(outline.get('master') or ['无']))} |",
        f"| **熟悉（高频常考）** | {esc_cell('；'.join(outline.get('familiar') or ['无']))} |",
        f"| **了解（概念拓展）** | {esc_cell('；'.join(outline.get('understand') or ['无']))} |",
        f"| **教学重点** | {esc_cell('；'.join(outline.get('key_points') or ['无']))} |",
        f"| **教学难点** | {esc_cell('；'.join(outline.get('difficult_points') or ['无']))} |",
        "",
        "---",
        "",
        "## 二、双层复习精讲",
        "",
        "### 2.1 核心脉络与命题主线",
        "",
        guide.get("core_summary", "").strip(),
        "",
        "### 2.2 高频易混与避坑对照表",
        "",
        "| 易错主题 | 常见混淆点 | 精准辨析与判题锚点 |",
        "|---|---|---|",
    ]
    for trap in guide.get("common_traps") or []:
        lines.append(
            f"| **{esc_cell(trap['topic'])}** | {esc_cell(trap['confusion'])} | {esc_cell(trap['clarification'])} |"
        )
    lines.extend(["", "### 2.3 速记口诀与逐字拆解", ""])
    for idx, mn in enumerate(guide.get("mnemonics") or [], 1):
        lines.append(f"**{idx}. {mn['title']}**")
        lines.append(f"- **口诀**：{mn['formula']}")
        lines.append(f"- **拆解**：{mn['breakdown']}")
        lines.append("")

    lines.extend(["### 2.4 常见变式考法与应对策略", ""])
    for idx, tp in enumerate(guide.get("twist_patterns") or [], 1):
        lines.append(f"**{idx}. {tp['pattern_name']}**")
        lines.append(f"- **设坑/变形方式**：{tp['how_it_twists']}")
        lines.append(f"- **破解策略**：{tp['counter_strategy']}")
        lines.append("")

    lines.extend(["---", "", "## 三、精选与补充复习题", ""])

    # Group questions deterministically by TYPE_ORDER
    by_type: dict[str, list[dict[str, Any]]] = {t: [] for t in TYPE_ORDER}
    for q in questions:
        by_type.setdefault(q["question_type"], []).append(q)

    sec_idx = 0
    for qtype in TYPE_ORDER:
        qlist = by_type.get(qtype) or []
        if not qlist:
            continue
        sec_idx += 1
        lines.append(f"### 3.{sec_idx} {TYPE_LABELS[qtype]}（共 {len(qlist)} 题）")
        lines.append("")

        if qtype == "single_choice":
            # Separate non-B and B-type questions so B-type shared_options are cleanly grouped
            non_b = [q for q in qlist if q.get("subtype") != "B"]
            b_qs = [q for q in qlist if q.get("subtype") == "B"]

            for i, q in enumerate(non_b, 1):
                sub_badge = f"[{q['subtype']}] " if q.get("subtype") else ""
                m_badge = MASTERY_LABELS.get(q["mastery_level"], "")
                lines.append(f"**{i}.** `{q['id']}` {sub_badge}（{m_badge}）{q['stem']}")
                lines.append("")
                lines.extend(render_options(q.get("options")))
                lines.extend(render_question_details(q))

            if b_qs:
                lines.append("#### B型配伍选择题")
                lines.append("")
                # Group consecutive or identical shared_options
                groups: list[tuple[str, dict[str, str], list[dict[str, Any]]]] = []
                group_map: dict[str, int] = {}
                for q in b_qs:
                    sopt = q.get("shared_options") or {}
                    key = json.dumps(sopt, ensure_ascii=False, sort_keys=True)
                    if key not in group_map:
                        group_map[key] = len(groups)
                        groups.append((key, sopt, []))
                    groups[group_map[key]][2].append(q)

                b_counter = len(non_b)
                for g_idx, (_, sopt, g_qs) in enumerate(groups, 1):
                    lines.append(f"> **共用备选答案（配伍组 {g_idx}）**")
                    for k in sorted(sopt.keys()):
                        lines.append(f"> - **{k}.** {sopt[k]}")
                    lines.append("")
                    for q in g_qs:
                        b_counter += 1
                        m_badge = MASTERY_LABELS.get(q["mastery_level"], "")
                        lines.append(f"**{b_counter}.** `{q['id']}` [B]（{m_badge}）{q['stem']}")
                        lines.append("")
                        lines.extend(render_question_details(q))
        else:
            for i, q in enumerate(qlist, 1):
                m_badge = MASTERY_LABELS.get(q["mastery_level"], "")
                lines.append(f"**{i}.** `{q['id']}`（{m_badge}）{q['stem']}")
                lines.append("")
                lines.extend(render_options(q.get("options")))
                lines.extend(render_question_details(q))

    return "\n".join(lines).rstrip() + "\n"


def render_mock_exam_md(exam: dict[str, Any], index_by_num: dict[int, dict[str, Any]]) -> str:
    qs = sorted(exam["questions"], key=lambda x: x["exam_q_num"])
    bp = exam.get("blueprint") or {}
    know_pts = sum(q["points"] for q in qs if q["ability_dimension"] == "knowledge")
    app_pts = sum(q["points"] for q in qs if q["ability_dimension"] == "application")
    obj_pts = sum(q["points"] for q in qs if q["question_type"] in OBJECTIVE_TYPES)
    subj_pts = sum(q["points"] for q in qs if q["question_type"] not in OBJECTIVE_TYPES)

    lines: list[str] = [
        f"# {exam['title']}",
        "",
        f"> **{exam.get('subtitle', '')}**",
        f"> **满分**：{exam['total_points']} 分 ｜ **总题数**：{len(qs)} 题 ｜ "
        f"**建议时长**：{bp.get('duration_minutes', 90)} 分钟",
        f"> **能力蓝图**：知识考察 {know_pts:g} 分（{know_pts / exam['total_points'] * 100:.1f}%） / "
        f"能力考察 {app_pts:g} 分（{app_pts / exam['total_points'] * 100:.1f}%） ｜ "
        f"**题型分值**：客观题 {obj_pts:g} 分 / 主观题 {subj_pts:g} 分",
        "",
        "[返回总览目录](../README.md)",
        "",
        "---",
        "",
    ]

    # Group by section in order of appearance
    sections: list[tuple[str, list[dict[str, Any]]]] = []
    sec_map: dict[str, int] = {}
    for q in qs:
        sec = q["section"]
        if sec not in sec_map:
            sec_map[sec] = len(sections)
            sections.append((sec, []))
        sections[sec_map[sec]][1].append(q)

    # Blueprint summary table
    lines.extend([
        "## 试卷结构一览",
        "",
        "| 大题模块 | 题数 | 小计分值 |",
        "|---|---:|---:|",
    ])
    for sec, sqs in sections:
        subtotal = sum(q["points"] for q in sqs)
        lines.append(f"| {esc_cell(sec)} | {len(sqs)} | {subtotal:g} 分 |")
    lines.extend(["", "---", ""])

    for sec, sqs in sections:
        subtotal = sum(q["points"] for q in sqs)
        lines.append(f"## {sec}（共 {len(sqs)} 题，计 {subtotal:g} 分）")
        lines.append("")

        last_shared_key: str | None = None
        for q in sqs:
            if q.get("subtype") == "B" and q.get("shared_options"):
                sopt = q["shared_options"]
                key = json.dumps(sopt, ensure_ascii=False, sort_keys=True)
                if key != last_shared_key:
                    lines.append("> **共用备选答案**")
                    for k in sorted(sopt.keys()):
                        lines.append(f"> - **{k}.** {sopt[k]}")
                    lines.append("")
                    last_shared_key = key
            else:
                last_shared_key = None

            ch_info = index_by_num.get(q["syllabus_chapter_num"], {})
            ch_label = f"第{q['syllabus_chapter_num']:02d}章 {ch_info.get('short_title', '')}"
            sub_badge = f"[{q['subtype']}] " if q.get("subtype") else ""
            lines.append(
                f"**{q['exam_q_num']}.** （{q['points']:g} 分 · {ch_label}）{sub_badge}{q['stem']}"
            )
            lines.append("")
            if q.get("subtype") != "B":
                lines.extend(render_options(q.get("options")))
            lines.extend(render_question_details(q))

    return "\n".join(lines).rstrip() + "\n"


def render_readme(
    syllabus_index: dict[str, Any],
    loaded_chapters: dict[int, dict[str, Any]],
    mock_exams: list[dict[str, Any]] | None,
    compendium_files: list[Path] | None = None,
) -> str:
    meta = syllabus_index["meta"]
    chapters = syllabus_index["chapters"]

    total_qs = sum(len(c["questions"]) for c in loaded_chapters.values())
    lec_qs = sum(len(c["questions"]) for c in loaded_chapters.values() if c["teaching_mode"] == "lecture")
    ss_qs = sum(len(c["questions"]) for c in loaded_chapters.values() if c["teaching_mode"] == "self_study")

    c_mastery = Counter()
    c_ability = Counter()
    c_origin = Counter()
    obj_total = 0
    for c in loaded_chapters.values():
        for q in c["questions"]:
            c_mastery[q["mastery_level"]] += 1
            c_ability[q["ability_dimension"]] += 1
            c_origin[q["origin"]] += 1
            if q["question_type"] in OBJECTIVE_TYPES:
                obj_total += 1
    subj_total = total_qs - obj_total

    def pct(n: int, d: int) -> str:
        return f"{(n / d * 100):.1f}%" if d else "0.0%"

    lines: list[str] = [
        "# 药理学本科期末复习题库",
        "",
        "本复习题库紧扣药理学本科教学大纲（共 43 章，含 27 章大课讲授 56 学时 + 16 章自主学习 18 学时）与闭卷上机考核要求（知识考察约 40% + 能力考察约 60%），融合**章节双层精讲**、**高频易错辨析**、**口诀速记拆解**、**精选与补缺试题**及**全真机考模拟卷**，所有题目均配备折叠式深度解析与变式延伸。",
        "",
        "## 快速导航",
        "",
        "- [数据结构与编撰规范 (`schema.md`)](schema.md)",
        "- [43章教学大纲索引与配额方案 (`syllabus_index.json`)](syllabus_index.json)",
        "- [全量复习题库 JSONL (`data/review_questions.jsonl`)](data/review_questions.jsonl)",
        "- [全量章节精讲 JSONL (`data/chapter_guides.jsonl`)](data/chapter_guides.jsonl)",
        "- [覆盖度与质量审计报告 (`reports/coverage_and_audit_report.md`)](reports/coverage_and_audit_report.md)",
        "",
        "### 期末机考模拟卷",
        "",
    ]

    if mock_exams:
        for ex in mock_exams:
            fname = MOCK_EXAM_FILENAMES.get(ex["id"], f"{ex['id']}.md")
            lines.append(
                f"- [{ex['title']}](mock_exams/{fname}) — {len(ex['questions'])} 题 / {ex['total_points']} 分"
            )
    else:
        lines.append("- *模拟卷尚未生成（待写入 `data/mock_exams.json` 后自动渲染）*")

    lines.extend(["", "### 跨章专题速查汇编", ""])
    if compendium_files:
        for cf in compendium_files:
            display_title = cf.stem
            for raw_line in cf.read_text(encoding="utf-8").splitlines():
                if raw_line.startswith("# "):
                    display_title = raw_line[2:].strip()
                    break
            lines.append(f"- [{display_title}](compendiums/{cf.name})")
    else:
        lines.append("- *专题汇编尚未生成*")

    qs_summary = meta["quota_summary"]
    lines.extend([
        "",
        "## 题库建设进度与统计",
        "",
        "| 统计维度 | 当前已构建 | 目标规划 |",
        "|---|---|---|",
        f"| 覆盖章节 | {len(loaded_chapters)} / {meta['total_chapters']} 章 | 43 章（27 讲授 + 16 自学） |",
        f"| 总题量 | {total_qs} 题（讲授 {lec_qs} / 自学 {ss_qs}） | {qs_summary['grand_total']} 题（讲授 {qs_summary['lecture']['total']} / 自学 {qs_summary['self_study']['total']}） |",
        f"| 题型比例 | 客观 {obj_total}（{pct(obj_total, total_qs)}） / 主观 {subj_total}（{pct(subj_total, total_qs)}） | 客观 80%~85% / 主观 15%~20% |",
        f"| 掌握层级 | 掌握 {c_mastery['master']}（{pct(c_mastery['master'], total_qs)}） / 熟悉 {c_mastery['familiar']}（{pct(c_mastery['familiar'], total_qs)}） / 了解 {c_mastery['understand']}（{pct(c_mastery['understand'], total_qs)}） | 讲授章约 70% / 20% / 10%，自学章聚焦掌握 |",
        f"| 能力维度 | 知识 {c_ability['knowledge']}（{pct(c_ability['knowledge'], total_qs)}） / 应用 {c_ability['application']}（{pct(c_ability['application'], total_qs)}） | 兼顾三基与临床分析应用 |",
        f"| 题目来源 | 源题库 {c_origin['source_bank']} / 大纲补缺 {c_origin['syllabus_supplement']} / 能力拔高 {c_origin['ability_extension']} | 优先源题库并补齐大纲缺口 |",
        "",
        "## 43 章复习目录一览",
        "",
        "| 章号 | 章节名称 | 方式 | 学时 | 源章号 | 目标配额 | 已建题量 | 掌握/熟悉/了解 | 状态 |",
        "|---|---|---|---:|---|---:|---:|---|---|",
    ])

    for entry in chapters:
        num = entry["syllabus_chapter_num"]
        code = entry["code"]
        short_title = entry["short_title"]
        mode_lbl = MODE_LABELS.get(entry["teaching_mode"], entry["teaching_mode"])
        hrs = format_hours(entry["hours"])
        src_str = ",".join(str(x) for x in entry["source_chapter_nums"])
        tgt = entry["target_quota"]["total"]

        if num in loaded_chapters:
            cdata = loaded_chapters[num]
            qs = cdata["questions"]
            cm = Counter(q["mastery_level"] for q in qs)
            link = f"[{entry['title']}](chapters/{code}_{short_title}.md)"
            actual = str(len(qs))
            tiers = f"{cm['master']}/{cm['familiar']}/{cm['understand']}"
            status = "已就绪"
        else:
            link = entry["title"]
            actual = "-"
            tiers = "-"
            status = "待构建"

        lines.append(
            f"| {code} | {link} | {mode_lbl} | {hrs} | {src_str} | {tgt} | {actual} | {tiers} | {status} |"
        )

    lines.append("")
    return "\n".join(lines)


def build(review_dir: Path, partial: bool) -> int:
    index_path = review_dir / "syllabus_index.json"
    if not index_path.exists():
        print(f"[ERROR] Missing syllabus index: {index_path}", file=sys.stderr)
        return 1

    syllabus_index = load_json(index_path)
    chapters_meta = syllabus_index["chapters"]
    index_by_num = {c["syllabus_chapter_num"]: c for c in chapters_meta}

    chapters_data_dir = review_dir / "data" / "chapters"
    loaded_chapters: dict[int, dict[str, Any]] = {}
    missing_codes: list[str] = []

    for entry in chapters_meta:
        code = entry["code"]
        num = entry["syllabus_chapter_num"]
        cpath = chapters_data_dir / f"{code}.json"
        if cpath.exists():
            loaded_chapters[num] = load_json(cpath)
        else:
            missing_codes.append(code)

    if missing_codes and not partial:
        print(
            f"[ERROR] Missing {len(missing_codes)} chapter JSON file(s) in full build mode: "
            f"{', '.join(missing_codes[:10])}{'...' if len(missing_codes) > 10 else ''}. "
            f"Pass --partial to render available chapters.",
            file=sys.stderr,
        )
        return 1

    # Merge JSONL outputs
    all_questions: list[dict[str, Any]] = []
    all_guides: list[dict[str, Any]] = []
    rendered_chapters = 0

    for num in sorted(loaded_chapters.keys()):
        cdata = loaded_chapters[num]
        entry = index_by_num[num]
        qs = cdata.get("questions") or []

        for q in qs:
            merged_q = dict(q)
            merged_q["syllabus_chapter_num"] = cdata["syllabus_chapter_num"]
            merged_q["code"] = cdata["code"]
            merged_q["chapter_title"] = cdata["title"]
            merged_q["teaching_mode"] = cdata["teaching_mode"]
            merged_q["hours"] = cdata["hours"]
            all_questions.append(merged_q)

        guide_rec = {
            "syllabus_chapter_num": cdata["syllabus_chapter_num"],
            "code": cdata["code"],
            "title": cdata["title"],
            "teaching_mode": cdata["teaching_mode"],
            "hours": cdata["hours"],
            "source_chapter_nums": cdata["source_chapter_nums"],
            "syllabus_outline": cdata["syllabus_outline"],
            "study_guide": cdata["study_guide"],
            "question_stats": {
                "total": len(qs),
                "by_origin": dict(Counter(q["origin"] for q in qs)),
                "by_mastery": dict(Counter(q["mastery_level"] for q in qs)),
                "by_type": dict(Counter(q["question_type"] for q in qs)),
                "by_ability": dict(Counter(q["ability_dimension"] for q in qs)),
            },
        }
        all_guides.append(guide_rec)

        md_text = render_chapter_md(cdata, entry)
        md_path = review_dir / "chapters" / f"{entry['code']}_{entry['short_title']}.md"
        write_text(md_path, md_text)
        rendered_chapters += 1

    write_jsonl(review_dir / "data" / "review_questions.jsonl", all_questions)
    write_jsonl(review_dir / "data" / "chapter_guides.jsonl", all_guides)

    # Render mock exams if present
    mock_path = review_dir / "data" / "mock_exams.json"
    mock_exams: list[dict[str, Any]] | None = None
    rendered_mocks = 0
    if mock_path.exists():
        mock_exams = load_json(mock_path)
        for ex in mock_exams:
            fname = MOCK_EXAM_FILENAMES.get(ex["id"], f"{ex['id']}.md")
            out_md = review_dir / "mock_exams" / fname
            write_text(out_md, render_mock_exam_md(ex, index_by_num))
            rendered_mocks += 1

    # Discover compendiums if present
    compendiums_dir = review_dir / "compendiums"
    compendium_files = sorted(compendiums_dir.glob("*.md")) if compendiums_dir.exists() else []

    # Render README
    readme_text = render_readme(syllabus_index, loaded_chapters, mock_exams, compendium_files)
    write_text(review_dir / "README.md", readme_text)

    print(
        f"[OK] Built review bank ({'partial' if partial else 'full'}): "
        f"{rendered_chapters}/{len(chapters_meta)} chapters, "
        f"{len(all_questions)} questions, {rendered_mocks} mock exams -> {review_dir.name}/README.md"
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Pharmacology Review Bank artifacts and Markdown.")
    parser.add_argument("--partial", action="store_true", help="Allow partial build with available chapter JSONs.")
    parser.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR, help="Path to review_bank directory.")
    args = parser.parse_args()
    return build(args.review_dir, partial=args.partial)


if __name__ == "__main__":
    raise SystemExit(main())
