#!/usr/bin/env python3
"""Deterministic static data builder & verifier for the Pharmacology Review Web App.

Reads read-only source files from `review_bank/` and `structured/knowledge_points.jsonl`,
explicitly excluding any mock exam files, and generates `web/data/*.json`.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import re
import sys
from typing import Any

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
REVIEW_DIR = ROOT_DIR / "review_bank"
STRUCTURED_DIR = ROOT_DIR / "structured"
COMPENDIUMS_DIR = REVIEW_DIR / "compendiums"
WEB_DIR = ROOT_DIR / "web"
OUT_DATA_DIR = WEB_DIR / "data"

SYLLABUS_INDEX_PATH = REVIEW_DIR / "syllabus_index.json"
CHAPTER_GUIDES_PATH = REVIEW_DIR / "data" / "chapter_guides.jsonl"
REVIEW_QUESTIONS_PATH = REVIEW_DIR / "data" / "review_questions.jsonl"
KNOWLEDGE_POINTS_PATH = STRUCTURED_DIR / "knowledge_points.jsonl"

COMPENDIUM_MNEMONICS_PATH = COMPENDIUMS_DIR / "01_全书高频背诵口诀总表.md"
COMPENDIUM_TRAPS_PATH = COMPENDIUMS_DIR / "02_易错陷阱与易混药物辨析总汇.md"
COMPENDIUM_TWISTS_PATH = COMPENDIUMS_DIR / "03_高频易变形题母题与出题套路.md"

SOURCE_PATHS = [
    SYLLABUS_INDEX_PATH,
    CHAPTER_GUIDES_PATH,
    REVIEW_QUESTIONS_PATH,
    KNOWLEDGE_POINTS_PATH,
    COMPENDIUM_MNEMONICS_PATH,
    COMPENDIUM_TRAPS_PATH,
    COMPENDIUM_TWISTS_PATH,
]

SYSTEM_DEFS = [
    {
        "id": "sys-1",
        "name": "总论与传出神经系统",
        "range": "00-06",
        "start": 0,
        "end": 6,
    },
    {
        "id": "sys-2",
        "name": "中枢神经系统药物",
        "range": "07-14",
        "start": 7,
        "end": 14,
    },
    {
        "id": "sys-3",
        "name": "心血管与泌尿系统药物",
        "range": "15-20",
        "start": 15,
        "end": 20,
    },
    {
        "id": "sys-4",
        "name": "自体活性、内分泌、免疫、呼吸、消化与血液",
        "range": "21-30",
        "start": 21,
        "end": 30,
    },
    {
        "id": "sys-5",
        "name": "抗菌、抗病原体、抗肿瘤与解毒药",
        "range": "31-42",
        "start": 31,
        "end": 42,
    },
]

SUPPORTED_LATEX_COMMANDS = frozenset(
    {
        r"\alpha",
        r"\approx",
        r"\beta",
        r"\cdot",
        r"\delta",
        r"\geqslant",
        r"\kappa",
        r"\lg",
        r"\ln",
        r"\log",
        r"\mathbf",
        r"\mathrm",
        r"\mu",
        r"\rightarrow",
        r"\sim",
        r"\tau",
        r"\text",
        r"\times",
        r"\xrightarrow",
    }
)

FORBIDDEN_LEAK_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("mock-exam-id", re.compile(r"\bmock[-_]?[ab]\b", re.IGNORECASE)),
    ("mock-exam-file", re.compile(r"mock_exams?", re.IGNORECASE)),
    ("mock-exam-zh", re.compile(r"模拟卷")),
    ("win-drive-path", re.compile(r"[A-Za-z]:\\")),
    ("users-path", re.compile(r"Users\\", re.IGNORECASE)),
    ("source_file-key", re.compile(r'"source_file"|\bsource_file\b')),
    ("source_lines-key", re.compile(r'"source_lines"|\bsource_lines\b')),
]


def read_jsonl(path: pathlib.Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            stripped = line.strip()
            if stripped:
                rows.append(json.loads(stripped))
    return rows


def write_json(path: pathlib.Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def get_system_id_for_chapter(ch_num: int) -> str:
    for sys_def in SYSTEM_DEFS:
        if sys_def["start"] <= ch_num <= sys_def["end"]:
            return sys_def["id"]
    raise ValueError(f"Chapter number {ch_num} does not belong to any system")


def strip_outer_bold(text: str) -> str:
    s = text.strip()
    if s.startswith("**") and s.endswith("**") and len(s) >= 4:
        inner = s[2:-2]
        if "**" not in inner:
            return inner.strip()
    return s


def parse_md_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if not (stripped.startswith("|") and stripped.endswith("|")):
        raise ValueError(f"Not a valid markdown table row: {line!r}")
    return [cell.strip() for cell in stripped[1:-1].split("|")]


def is_separator_row(cells: list[str]) -> bool:
    return all(bool(re.fullmatch(r":?-{3,}:?", c.replace(" ", ""))) for c in cells)


def parse_markdown_table(lines: list[str], start_idx: int) -> tuple[list[str], list[list[str]], int]:
    """Parse a markdown table starting at `start_idx`, returning (headers, rows, next_idx)."""
    headers = parse_md_table_row(lines[start_idx])
    sep_cells = parse_md_table_row(lines[start_idx + 1])
    if not is_separator_row(sep_cells):
        raise ValueError(f"Expected table separator at line {start_idx + 2}")
    rows: list[list[str]] = []
    idx = start_idx + 2
    while idx < len(lines) and lines[idx].strip().startswith("|"):
        cells = parse_md_table_row(lines[idx])
        if len(cells) != len(headers):
            raise ValueError(
                f"Column count mismatch at line {idx + 1}: expected {len(headers)}, got {len(cells)}"
            )
        rows.append(cells)
        idx += 1
    return headers, rows, idx


def parse_chapter_heading(line: str) -> tuple[str, str, str]:
    """Parse `#### 第 00 章 绪论 `[理论讲授]`（1学时 · 2条）` -> (code, title, teaching_mode)."""
    m = re.match(
        r"^####\s+第\s*(\d{2})\s*章\s+(.+?)\s+`\[(理论讲授|自学核心)\]`",
        line.strip(),
    )
    if not m:
        raise ValueError(f"Cannot parse chapter heading: {line!r}")
    code = m.group(1)
    title = m.group(2).strip()
    mode = "lecture" if m.group(3) == "理论讲授" else "self_study"
    return code, title, mode


def parse_system_sections(
    lines: list[str],
    start_idx: int,
    row_mapper,
) -> list[dict[str, Any]]:
    """Parse `<a id="系统N"></a>` + `### ...` + `#### 第 XX 章 ...` + table sections."""
    systems: list[dict[str, Any]] = []
    current_sys: dict[str, Any] | None = None
    pending_sys_id: str | None = None
    idx = start_idx

    while idx < len(lines):
        line = lines[idx].strip()

        anchor_m = re.match(r'^<a\s+id="系统(\d)"></a>$', line)
        if anchor_m:
            pending_sys_id = f"sys-{anchor_m.group(1)}"
            idx += 1
            continue

        if line.startswith("### "):
            sys_title = line[4:].strip()
            sys_id = pending_sys_id or f"sys-{len(systems) + 1}"
            pending_sys_id = None
            current_sys = {
                "system_id": sys_id,
                "title": sys_title,
                "chapters": [],
            }
            systems.append(current_sys)
            idx += 1
            continue

        if line.startswith("#### "):
            if current_sys is None:
                raise ValueError(f"Chapter heading outside system at line {idx + 1}: {line}")
            code, ch_title, teaching_mode = parse_chapter_heading(line)
            idx += 1
            while idx < len(lines) and not lines[idx].strip().startswith("|"):
                idx += 1
            if idx >= len(lines):
                raise ValueError(f"Missing table for chapter {code}")
            _, rows, idx = parse_markdown_table(lines, idx)
            items = [row_mapper(r) for r in rows]
            current_sys["chapters"].append(
                {
                    "code": code,
                    "title": ch_title,
                    "teaching_mode": teaching_mode,
                    "items": items,
                }
            )
            continue

        idx += 1

    return systems


def extract_title_and_subtitle(lines: list[str]) -> tuple[str, str]:
    title = ""
    subtitle = ""
    for line in lines:
        s = line.strip()
        if not title and s.startswith("# "):
            title = s[2:].strip()
        elif title and not subtitle and s.startswith("> "):
            subtitle = s[2:].strip()
            break
    if not title or not subtitle:
        raise ValueError("Failed to extract H1 title and blockquote subtitle")
    return title, subtitle


def parse_mnemonics_compendium(path: pathlib.Path) -> dict[str, Any]:
    lines = path.read_text(encoding="utf-8").splitlines()
    title, subtitle = extract_title_and_subtitle(lines)

    sprint_top15: list[dict[str, Any]] = []
    sprint_bonus: list[dict[str, Any]] = []
    systems_start_idx = -1

    idx = 0
    while idx < len(lines):
        s = lines[idx].strip()
        if s.startswith("## 考前 30 分钟极限必背 15 大核心口诀"):
            idx += 1
            while idx < len(lines) and not lines[idx].strip().startswith("|"):
                idx += 1
            _, rows, idx = parse_markdown_table(lines, idx)
            for r in rows:
                rank = int(r[0])
                chapter_ref = r[1].replace("`", "").strip()
                ch_m = re.search(r"第\s*(\d{2})\s*章", chapter_ref)
                if not ch_m:
                    raise ValueError(f"Cannot extract chapter_code from {chapter_ref!r}")
                sprint_top15.append(
                    {
                        "rank": rank,
                        "chapter_ref": chapter_ref,
                        "chapter_code": ch_m.group(1),
                        "topic": strip_outer_bold(r[2]),
                        "formula": r[3],
                        "exam_focus": r[4],
                    }
                )
            continue

        if s.startswith("> - **第"):
            m = re.match(r"^>\s*-\s*\*\*(第(\d{2})章\s+[^*]+)\*\*[：:]\s*(.+)$", s)
            if not m:
                raise ValueError(f"Cannot parse sprint_bonus line: {s!r}")
            sprint_bonus.append(
                {
                    "chapter_code": m.group(2),
                    "label": m.group(1).strip(),
                    "formula": m.group(3).strip(),
                }
            )
            idx += 1
            continue

        if s.startswith("## 全书 43 章分系统口诀全量总表"):
            systems_start_idx = idx + 1
            break

        idx += 1

    if systems_start_idx < 0:
        raise ValueError("Could not locate systems section in mnemonics compendium")

    systems = parse_system_sections(
        lines,
        systems_start_idx,
        lambda r: {
            "index": int(r[0]),
            "title": strip_outer_bold(r[1]),
            "formula": r[2],
            "breakdown": r[3],
        },
    )

    return {
        "title": title,
        "subtitle": subtitle,
        "sprint_top15": sprint_top15,
        "sprint_bonus": sprint_bonus,
        "systems": systems,
    }


def parse_traps_compendium(path: pathlib.Path) -> dict[str, Any]:
    lines = path.read_text(encoding="utf-8").splitlines()
    title, subtitle = extract_title_and_subtitle(lines)

    cross_tables: list[dict[str, Any]] = []
    systems_start_idx = -1

    idx = 0
    while idx < len(lines):
        s = lines[idx].strip()
        if s.startswith("## 跨章总表"):
            ct_title = s[3:].strip()
            ct_note = ""
            idx += 1
            while idx < len(lines) and not lines[idx].strip().startswith("|"):
                line_s = lines[idx].strip()
                if line_s.startswith("> "):
                    ct_note = line_s[2:].strip()
                idx += 1
            headers, rows, idx = parse_markdown_table(lines, idx)
            cross_tables.append(
                {
                    "id": f"cross-{len(cross_tables) + 1}",
                    "title": ct_title,
                    "note": ct_note,
                    "headers": headers,
                    "rows": rows,
                }
            )
            continue

        if s.startswith("## 全书 43 章分系统易错陷阱全量总汇"):
            systems_start_idx = idx + 1
            break

        idx += 1

    if systems_start_idx < 0:
        raise ValueError("Could not locate systems section in traps compendium")

    systems = parse_system_sections(
        lines,
        systems_start_idx,
        lambda r: {
            "index": int(r[0]),
            "topic": strip_outer_bold(r[1]),
            "confusion": r[2],
            "clarification": r[3],
        },
    )

    return {
        "title": title,
        "subtitle": subtitle,
        "cross_tables": cross_tables,
        "systems": systems,
    }


def parse_twists_compendium(path: pathlib.Path) -> dict[str, Any]:
    lines = path.read_text(encoding="utf-8").splitlines()
    title, subtitle = extract_title_and_subtitle(lines)

    pattern_atlas: list[dict[str, Any]] = []
    hot_chapters_by_code: dict[str, list[str]] = {}
    systems_start_idx = -1

    idx = 0
    while idx < len(lines):
        s = lines[idx].strip()
        if s.startswith("## 药理学机考六大经典"):
            idx += 1
            while idx < len(lines) and not lines[idx].strip().startswith("|"):
                idx += 1
            _, rows, idx = parse_markdown_table(lines, idx)
            for r in rows:
                pattern_atlas.append(
                    {
                        "code": strip_outer_bold(r[0]),
                        "name": strip_outer_bold(r[1]),
                        "signals": r[2],
                        "example": r[3],
                        "strategy": r[4],
                        "hot_chapters": [],
                    }
                )
            continue

        if s.startswith("## 六大出题套路与 43 章高频落点速查表"):
            idx += 1
            while idx < len(lines) and not lines[idx].strip().startswith("|"):
                idx += 1
            _, rows, idx = parse_markdown_table(lines, idx)
            for r in rows:
                label = strip_outer_bold(r[0])
                code_m = re.match(r"^(套路\s*[①②③④⑤⑥])", label)
                if not code_m:
                    raise ValueError(f"Cannot parse pattern code from {label!r}")
                p_code = code_m.group(1)
                ch_codes = re.findall(r"\b(\d{2})\b", r[1])
                hot_chapters_by_code[p_code] = ch_codes
            continue

        if s.startswith("## 全书 43 章分系统高频变形母题与反制策略总汇"):
            systems_start_idx = idx + 1
            break

        idx += 1

    if systems_start_idx < 0:
        raise ValueError("Could not locate systems section in twists compendium")

    for entry in pattern_atlas:
        entry["hot_chapters"] = hot_chapters_by_code.get(entry["code"], [])

    systems = parse_system_sections(
        lines,
        systems_start_idx,
        lambda r: {
            "index": int(r[0]),
            "pattern_name": strip_outer_bold(r[1]),
            "how_it_twists": r[2],
            "counter_strategy": r[3],
        },
    )

    return {
        "title": title,
        "subtitle": subtitle,
        "pattern_atlas": pattern_atlas,
        "systems": systems,
    }


def compute_deterministic_timestamp() -> str:
    latest_mtime = max(p.stat().st_mtime for p in SOURCE_PATHS)
    return dt.datetime.fromtimestamp(latest_mtime, tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_data() -> dict[str, Any]:
    syllabus_index = json.loads(SYLLABUS_INDEX_PATH.read_text(encoding="utf-8"))
    chapter_guides_list = read_jsonl(CHAPTER_GUIDES_PATH)
    raw_questions = read_jsonl(REVIEW_QUESTIONS_PATH)
    raw_kps = read_jsonl(KNOWLEDGE_POINTS_PATH)

    chapters_meta = sorted(syllabus_index["chapters"], key=lambda c: c["syllabus_chapter_num"])
    guides_by_code = {g["code"]: g for g in chapter_guides_list}

    # Map source_chapter_nums -> syllabus chapter code cleanly without duplicating
    # source chapters that uniquely belong to another chapter (e.g. ch40 belongs to code 39).
    sole_owner: dict[int, str] = {}
    for ch in chapters_meta:
        s_nums = ch["source_chapter_nums"]
        if len(s_nums) == 1:
            sole_owner[s_nums[0]] = ch["code"]

    kps_by_src_ch: dict[int, list[dict[str, Any]]] = {}
    for kp in raw_kps:
        clean_kp = {
            "id": kp["id"],
            "chapter_num": kp["chapter_num"],
            "chapter_title": kp["chapter_title"],
            "section_path": kp["section_path"],
            "heading": kp["heading"],
            "content": kp["content"],
        }
        kps_by_src_ch.setdefault(kp["chapter_num"], []).append(clean_kp)

    knowledge_points_by_code: dict[str, list[dict[str, Any]]] = {}
    for ch in chapters_meta:
        code = ch["code"]
        mapped_kps: list[dict[str, Any]] = []
        for src_num in ch["source_chapter_nums"]:
            if sole_owner.get(src_num) not in (None, code):
                continue
            mapped_kps.extend(kps_by_src_ch.get(src_num, []))
        knowledge_points_by_code[code] = mapped_kps

    # Build guides.json keyed by "00".."42"
    guides_out: dict[str, dict[str, Any]] = {}
    for ch in chapters_meta:
        code = ch["code"]
        g = guides_by_code[code]
        guides_out[code] = {
            "syllabus_chapter_num": g["syllabus_chapter_num"],
            "code": g["code"],
            "title": g["title"],
            "teaching_mode": g["teaching_mode"],
            "hours": g["hours"],
            "source_chapter_nums": g["source_chapter_nums"],
            "syllabus_outline": g["syllabus_outline"],
            "study_guide": g["study_guide"],
            "question_stats": g["question_stats"],
        }

    # Build questions.json with deterministic syllabus order and b_group_id
    sorted_questions = sorted(
        raw_questions,
        key=lambda q: (q["syllabus_chapter_num"], q["id"]),
    )
    b_group_registry: dict[tuple[str, str], str] = {}
    b_group_counter: dict[str, int] = {}
    questions_out: list[dict[str, Any]] = []

    for q in sorted_questions:
        b_group_id: str | None = None
        if q.get("subtype") == "B" and q.get("shared_options"):
            sig = json.dumps(q["shared_options"], ensure_ascii=False, sort_keys=True)
            key = (q["code"], sig)
            if key not in b_group_registry:
                b_group_counter[q["code"]] = b_group_counter.get(q["code"], 0) + 1
                b_group_registry[key] = f"{q['code']}-b-{b_group_counter[q['code']]}"
            b_group_id = b_group_registry[key]

        questions_out.append(
            {
                "id": q["id"],
                "code": q["code"],
                "syllabus_chapter_num": q["syllabus_chapter_num"],
                "chapter_title": q["chapter_title"],
                "teaching_mode": q["teaching_mode"],
                "origin": q["origin"],
                "mastery_level": q["mastery_level"],
                "ability_dimension": q["ability_dimension"],
                "question_type": q["question_type"],
                "subtype": q["subtype"],
                "b_group_id": b_group_id,
                "knowledge_tag": q["knowledge_tag"],
                "stem": q["stem"],
                "options": q["options"],
                "shared_options": q["shared_options"],
                "answer": q["answer"],
                "explanation": q["explanation"],
                "pitfall_note": q["pitfall_note"],
                "mnemonic_anchor": q["mnemonic_anchor"],
                "twist_variants": q["twist_variants"],
            }
        )

    # Parse 3 compendiums
    compendiums_out = {
        "mnemonics": parse_mnemonics_compendium(COMPENDIUM_MNEMONICS_PATH),
        "traps": parse_traps_compendium(COMPENDIUM_TRAPS_PATH),
        "twists": parse_twists_compendium(COMPENDIUM_TWISTS_PATH),
    }

    # Build manifest.json
    systems_manifest = [
        {
            "id": s["id"],
            "name": s["name"],
            "range": s["range"],
            "codes": [f"{n:02d}" for n in range(s["start"], s["end"] + 1)],
        }
        for s in SYSTEM_DEFS
    ]

    chapters_manifest: list[dict[str, Any]] = []
    for ch in chapters_meta:
        code = ch["code"]
        g = guides_out[code]
        sg = g["study_guide"]
        chapters_manifest.append(
            {
                "syllabus_chapter_num": ch["syllabus_chapter_num"],
                "code": code,
                "title": ch["title"],
                "short_title": ch.get("short_title", ch["title"]),
                "system_id": get_system_id_for_chapter(ch["syllabus_chapter_num"]),
                "teaching_mode": ch["teaching_mode"],
                "hours": ch["hours"],
                "source_chapter_nums": ch["source_chapter_nums"],
                "question_stats": g["question_stats"],
                "kp_count": len(knowledge_points_by_code[code]),
                "trap_count": len(sg["common_traps"]),
                "mnemonic_count": len(sg["mnemonics"]),
                "twist_count": len(sg["twist_patterns"]),
            }
        )

    lecture_count = sum(1 for c in chapters_manifest if c["teaching_mode"] == "lecture")
    self_study_count = sum(1 for c in chapters_manifest if c["teaching_mode"] == "self_study")
    total_kps = sum(len(v) for v in knowledge_points_by_code.values())

    manifest_out = {
        "meta": {
            "title": "药理学本科期末复习指南与题库",
            "total_chapters": len(chapters_manifest),
            "lecture_chapters": lecture_count,
            "self_study_chapters": self_study_count,
            "total_questions": len(questions_out),
            "total_knowledge_points": total_kps,
            "generated_at": compute_deterministic_timestamp(),
        },
        "systems": systems_manifest,
        "chapters": chapters_manifest,
    }

    outputs = {
        "manifest.json": manifest_out,
        "guides.json": guides_out,
        "questions.json": questions_out,
        "knowledge_points.json": knowledge_points_by_code,
        "compendiums.json": compendiums_out,
    }

    for filename, payload in outputs.items():
        write_json(OUT_DATA_DIR / filename, payload)

    return outputs


def iter_strings(obj: Any):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from iter_strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from iter_strings(v)


def verify_outputs() -> list[str]:
    errors: list[str] = []
    required_files = [
        "manifest.json",
        "guides.json",
        "questions.json",
        "knowledge_points.json",
        "compendiums.json",
    ]
    loaded: dict[str, Any] = {}
    for fn in required_files:
        p = OUT_DATA_DIR / fn
        if not p.exists():
            errors.append(f"Missing output file: {p}")
            continue
        loaded[fn] = json.loads(p.read_text(encoding="utf-8"))

    if errors:
        return errors

    manifest = loaded["manifest.json"]
    guides = loaded["guides.json"]
    questions = loaded["questions.json"]
    kps = loaded["knowledge_points.json"]
    compendiums = loaded["compendiums.json"]

    # 1. Exact count assertions
    meta = manifest["meta"]
    expected_meta = {
        "total_chapters": 43,
        "lecture_chapters": 27,
        "self_study_chapters": 16,
        "total_questions": 580,
        "total_knowledge_points": 508,
    }
    for k, exp in expected_meta.items():
        if meta.get(k) != exp:
            errors.append(f"manifest.meta.{k} expected {exp}, got {meta.get(k)}")

    if len(manifest["systems"]) != 5:
        errors.append(f"manifest.systems expected 5, got {len(manifest['systems'])}")
    if len(manifest["chapters"]) != 43:
        errors.append(f"manifest.chapters expected 43, got {len(manifest['chapters'])}")
    if len(guides) != 43:
        errors.append(f"guides.json expected 43 keys, got {len(guides)}")
    if len(questions) != 580:
        errors.append(f"questions.json expected 580 items, got {len(questions)}")

    # Knowledge points integrity & stripped fields
    kp_ids: list[str] = []
    for code, items in kps.items():
        for item in items:
            kp_ids.append(item["id"])
            for forbidden_k in ("source_file", "source_lines", "dedup_note"):
                if forbidden_k in item:
                    errors.append(f"KP {item.get('id')} still contains forbidden key {forbidden_k}")
    if len(kp_ids) != 508 or len(set(kp_ids)) != 508:
        errors.append(f"knowledge_points expected 508 unique entries, got total={len(kp_ids)} unique={len(set(kp_ids))}")

    # B-type group validation
    b_questions = [q for q in questions if q.get("subtype") == "B"]
    b_missing_group = [q["id"] for q in b_questions if not q.get("b_group_id")]
    if b_missing_group:
        errors.append(f"B-type questions missing b_group_id: {b_missing_group}")

    # Compendiums exact counts
    mn = compendiums["mnemonics"]
    tr = compendiums["traps"]
    tw = compendiums["twists"]

    mn_items_count = sum(len(ch["items"]) for sys_obj in mn["systems"] for ch in sys_obj["chapters"])
    tr_items_count = sum(len(ch["items"]) for sys_obj in tr["systems"] for ch in sys_obj["chapters"])
    tw_items_count = sum(len(ch["items"]) for sys_obj in tw["systems"] for ch in sys_obj["chapters"])

    comp_checks = [
        ("mnemonics.sprint_top15", len(mn["sprint_top15"]), 15),
        ("mnemonics.sprint_bonus", len(mn["sprint_bonus"]), 5),
        ("mnemonics.systems", len(mn["systems"]), 5),
        ("mnemonics.chapters", sum(len(s["chapters"]) for s in mn["systems"]), 43),
        ("mnemonics.items", mn_items_count, 103),
        ("traps.cross_tables", len(tr["cross_tables"]), 3),
        ("traps.systems", len(tr["systems"]), 5),
        ("traps.chapters", sum(len(s["chapters"]) for s in tr["systems"]), 43),
        ("traps.items", tr_items_count, 172),
        ("twists.pattern_atlas", len(tw["pattern_atlas"]), 6),
        ("twists.systems", len(tw["systems"]), 5),
        ("twists.chapters", sum(len(s["chapters"]) for s in tw["systems"]), 43),
        ("twists.items", tw_items_count, 106),
    ]
    for label, actual, expected in comp_checks:
        if actual != expected:
            errors.append(f"compendiums.{label} expected {expected}, got {actual}")

    for entry in tw["pattern_atlas"]:
        if not entry.get("hot_chapters"):
            errors.append(f"compendiums.twists.pattern_atlas {entry.get('code')} missing hot_chapters")

    # 2. Check no mock exam files exist anywhere under web/
    for p in WEB_DIR.rglob("*"):
        if p.is_file() and ("mock" in p.name.lower() or "模拟卷" in p.name):
            errors.append(f"Forbidden mock exam file found under web/: {p.relative_to(ROOT_DIR)}")

    # 3. Scan generated JSON text for leaks / mock exam references
    for fn in required_files:
        raw_text = (OUT_DATA_DIR / fn).read_text(encoding="utf-8")
        for pat_name, pat in FORBIDDEN_LEAK_PATTERNS:
            hits = pat.findall(raw_text)
            if hits:
                errors.append(f"Leak check failed ({pat_name}) in web/data/{fn}: {len(hits)} hits ({hits[:3]})")

    # 4. Scan all $...$ LaTeX commands across generated JSON strings
    math_span_count = 0
    seen_commands: set[str] = set()
    unsupported_commands: set[str] = set()
    for fn, payload in loaded.items():
        for text in iter_strings(payload):
            for m in re.finditer(r"(?<!\\)\$([^$\n]+?)\$", text):
                math_span_count += 1
                expr = m.group(1)
                for cmd_name in re.findall(r"\\([A-Za-z]+)", expr):
                    cmd = "\\" + cmd_name
                    seen_commands.add(cmd)
                    if cmd not in SUPPORTED_LATEX_COMMANDS:
                        unsupported_commands.add(f"{fn}:{cmd}")

    if unsupported_commands:
        errors.append(f"Unsupported LaTeX commands found: {sorted(unsupported_commands)}")

    if not errors:
        print("VERIFY OK")
        print(f"  Chapters:          {meta['total_chapters']} (lecture={meta['lecture_chapters']}, self_study={meta['self_study_chapters']})")
        print(f"  Questions:         {meta['total_questions']} (B-type={len(b_questions)}, B-groups={len(set(q['b_group_id'] for q in b_questions))})")
        print(f"  Knowledge Points:  {len(kp_ids)} unique across {len(kps)} chapters")
        print(
            "  Compendiums:       "
            f"top15={len(mn['sprint_top15'])}, bonus={len(mn['sprint_bonus'])}, mnemonics={mn_items_count}; "
            f"cross_tables={len(tr['cross_tables'])}, traps={tr_items_count}; "
            f"pattern_atlas={len(tw['pattern_atlas'])}, twists={tw_items_count}"
        )
        print(f"  Math spans:        {math_span_count} spans, {len(seen_commands)}/19 whitelisted LaTeX commands, 0 unsupported")
        print("  Privacy/Mock scan: 0 leaks, 0 mock-exam references")
        for fn in required_files:
            size_kb = (OUT_DATA_DIR / fn).stat().st_size / 1024
            print(f"  Output size:       web/data/{fn} = {size_kb:.1f} KB")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build static JSON datasets for the Pharmacology Review Web App."
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Run integrity, mock-exclusion, privacy/path leak, and LaTeX whitelist checks after building.",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Skip building and only verify existing web/data/*.json files.",
    )
    args = parser.parse_args()

    if not args.verify_only:
        build_data()
        print(f"Built 5 JSON datasets in {OUT_DATA_DIR}")

    if args.verify or args.verify_only:
        errors = verify_outputs()
        if errors:
            print("VERIFY FAILED:", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
