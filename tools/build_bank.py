#!/usr/bin/env python3
"""Build structured pharmacology study & question bank from chapters/*.md.

Zero external dependencies (Python 3 stdlib only, SQLite FTS5 trigram).
Read-only on chapters/; writes all outputs under structured/.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
CHAPTERS_DIR = ROOT / "chapters"
STRUCTURED_DIR = ROOT / "structured"
BY_CHAPTER_DIR = STRUCTURED_DIR / "by_chapter"
REPORTS_DIR = STRUCTURED_DIR / "reports"
DB_PATH = STRUCTURED_DIR / "pharmacology.db"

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
    "essay": "问答题",
}

TYPE_SHORT_CODES = {
    "single_choice": "sc",
    "multiple_choice": "mc",
    "judge": "jg",
    "fill_blank": "fb",
    "term": "tm",
    "essay": "es",
}

CN_NUM = {
    "零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
    "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
}

STOPWORDS_BIGRAM = {
    "下列", "哪些", "哪个", "哪项", "以下", "关于", "错误", "正确", "的是", "不是",
    "可以", "用于", "作用", "药物", "治疗", "具有", "属于", "包括", "主要", "临床",
    "应用", "不良", "反应", "患者", "机制", "叙述", "描述", "说法", "特点", "首选",
    "进行", "产生", "引起", "抑制", "通过", "由于", "有关", "无关", "常见", "一般",
    "以上", "都不", "都是", "均是", "下列", "选项", "题目", "其中", "什么", "如何",
}


@dataclass
class LineItem:
    orig_no: int
    text: str


@dataclass
class ParsedBlock:
    heading: str
    section_kind: str  # summary, questions, answers
    lines: list[LineItem] = field(default_factory=list)


def normalize_text(text: str) -> str:
    """Normalize whitespace and punctuation for deduplication / matching."""
    t = text.strip()
    t = t.replace("\u3000", " ").replace("\xa0", " ")
    t = re.sub(r"[ \t]+", " ", t)
    return t


def stem_dedup_key(text: str) -> str:
    """Aggressive normalization key for exact/near-duplicate stem detection."""
    t = normalize_text(text).lower()
    t = re.sub(r"[\s\(\)（）\[\]【】\"'“”‘’。，、；：:,\.．?!？！\-—_~～$]", "", t)
    return t


def parse_readme_metadata() -> dict[int, dict[str, Any]]:
    """Parse chapter numbers, titles, and original page numbers from chapters/README.md."""
    readme = CHAPTERS_DIR / "README.md"
    meta: dict[int, dict[str, Any]] = {}
    if not readme.exists():
        return meta
    pat = re.compile(
        r"^\|\s*(\d{2})\s*\|\s*\[([^\]]+)\]\(\./([^)]+)\)\s*\|\s*p\.(\d+)\s*\|\s*(\d+)\s*\|"
    )
    for line in readme.read_text(encoding="utf-8-sig").splitlines():
        m = pat.match(line.strip())
        if m:
            num = int(m.group(1))
            title = m.group(2).strip()
            filename = m.group(3).strip()
            page = int(m.group(4))
            line_count = int(m.group(5))
            short_title = re.sub(r"^第[一二三四五六七八九十百零\d]+章\s*", "", title).strip()
            meta[num] = {
                "chapter_num": num,
                "code": f"{num:02d}",
                "title": title,
                "short_title": short_title,
                "page": page,
                "filename": filename,
                "readme_line_count": line_count,
            }
    return meta


def preprocess_lines(raw_text: str) -> tuple[list[LineItem], list[str]]:
    """Clean OCR glitches, normalize headers, preserve 1-based original line numbers."""
    raw_text = raw_text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    raw_lines = raw_text.split("\n")
    out: list[LineItem] = []
    notes: list[str] = []

    for idx, line in enumerate(raw_lines, 1):
        s = line.strip()

        # Split inline glued 答案及解析 (e.g. ch28 line 74: "有哪些？答案及解析")
        if "答案及解析" in s and not re.match(r"^#{1,3}\s*答案及解析\s*$", s):
            if "见" not in s and "相关内容" not in s:
                parts = s.split("答案及解析", 1)
                if parts[0].strip():
                    out.append(LineItem(idx, parts[0].strip()))
                out.append(LineItem(idx, "## 答案及解析"))
                if parts[1].strip():
                    out.append(LineItem(idx, parts[1].strip()))
                notes.append(f"line {idx}: split inline '答案及解析'")
                continue

        # Flatten MinerU HTML <table> blocks in answers (e.g. ch12 line 246)
        if "<table" in s and "<td>" in s:
            flat = re.sub(r"<eq>(.*?)</eq>", r"$\1$", s, flags=re.S)
            flat = re.sub(r"</?(?:table|tr|td|tbody|thead|th)[^>]*>", " ", flat)
            flat = normalize_text(flat)
            # Split into individual answer lines before "6.D。" / "7. B。" etc.
            # (may follow Chinese punctuation like 。 or ； with no space)
            parts = re.split(r"(?=(?:^|[\s。；;！!])\d+\s*\.\s*[A-E]\s*[。\.．])", flat)
            for p in parts:
                ps = re.sub(r"^[\s。；;！!]+", "", p).strip()
                if ps:
                    # Normalize "6.D。" -> "6. D。"
                    ps = re.sub(r"^(\d+)\s*\.\s*([A-E])\s*([。\.．])", r"\1. \2\3", ps)
                    out.append(LineItem(idx, ps))
            notes.append(f"line {idx}: flattened HTML table into {len(parts)} line(s)")
            continue

        # Split packed answer entries on one line (e.g. ch03 L791: "38.D。...39. C。...40. C。...")
        if re.search(r"[。；;]\s*\d+\s*\.\s*[A-E]\s*[。\.．]", s):
            parts = re.split(r"(?=(?:^|[\s。；;！!])\d+\s*\.\s*[A-E]\s*[。\.．])", s)
            if len(parts) > 1:
                for p in parts:
                    ps = re.sub(r"^[\s。；;！!]+", "", p).strip()
                    if ps:
                        ps = re.sub(r"^(\d+)\s*\.\s*([A-E])\s*([。\.．])", r"\1. \2\3", ps)
                        out.append(LineItem(idx, ps))
                notes.append(f"line {idx}: split packed answer line into {len(parts)} item(s)")
                continue

        # Normalize major section headers (# 内容提要 -> ## 内容提要, etc.)
        m_maj = re.match(r"^#{1,3}\s*(内容提要|试题|答案及解析)\s*$", s)
        if m_maj:
            canonical = f"## {m_maj.group(1)}"
            if s != canonical:
                notes.append(f"line {idx}: normalized header '{s}' -> '{canonical}'")
            out.append(LineItem(idx, canonical))
            continue

        # Split heading with trailing subtype (e.g. "## 一、单项选择题（...） A1 型题")
        m_hdr_sub = re.match(
            r"^(#{1,3}\s*[一二三四五六七八九十]+、.*?(?:单项选择题|选择题).*?)\s+(A1|A2|B)\s*型题\s*$",
            s,
        )
        if m_hdr_sub:
            out.append(LineItem(idx, m_hdr_sub.group(1).strip()))
            out.append(LineItem(idx, f"## {m_hdr_sub.group(2)}型题"))
            notes.append(f"line {idx}: split trailing subtype '{m_hdr_sub.group(2)}型题' from header")
            continue

        # Fix merged subtype + question line (e.g. ch05 line 25: "A1型题 $1.\beta_{2}$ 受体...")
        m_merged_sub = re.match(r"^#{0,3}\s*(A1|A2|B)\s*型题\s+(.+)$", s)
        if m_merged_sub:
            sub = m_merged_sub.group(1)
            rest = m_merged_sub.group(2).strip()
            # Fix "$1.\beta_{2}$" -> "1. $\beta_{2}$"
            rest = re.sub(r"^\$(\d+)\.\s*([^$]+)\$", r"\1. $\2$", rest)
            out.append(LineItem(idx, f"## {sub}型题"))
            out.append(LineItem(idx, rest))
            notes.append(f"line {idx}: split merged '{sub}型题' + question line")
            continue

        # Normalize standalone subtype headers
        m_sub = re.match(r"^#{0,3}\s*(A1|A2|B)\s*型题\s*$", s)
        if m_sub:
            out.append(LineItem(idx, f"## {m_sub.group(1)}型题"))
            continue

        out.append(LineItem(idx, s))

    return out, notes


def split_into_major_blocks(lines: list[LineItem]) -> tuple[str, list[ParsedBlock], int]:
    """Split preprocessed lines into chapter title and major sections.

    Handles chapters where the entire `# 第XX章 ...` heading repeats (e.g., ch34, ch38).
    """
    chapter_title = ""
    blocks: list[ParsedBlock] = []
    current: ParsedBlock | None = None
    repeated_ch_titles = 0

    for item in lines:
        s = item.text
        # Chapter title line (# 第一章 ...)
        if re.match(r"^#\s+第[一二三四五六七八九十百零\d]+章", s):
            if not chapter_title:
                chapter_title = re.sub(r"^#\s+", "", s).strip()
            else:
                repeated_ch_titles += 1
            if current is not None:
                blocks.append(current)
                current = None
            continue

        # Major section headers
        if s == "## 内容提要":
            if current is not None:
                blocks.append(current)
            current = ParsedBlock(heading="内容提要", section_kind="summary")
            continue
        if s == "## 试题":
            if current is not None:
                blocks.append(current)
            current = ParsedBlock(heading="试题", section_kind="questions")
            continue
        if s == "## 答案及解析":
            if current is not None:
                blocks.append(current)
            current = ParsedBlock(heading="答案及解析", section_kind="answers")
            continue

        if current is not None:
            current.lines.append(item)

    if current is not None:
        blocks.append(current)

    return chapter_title, blocks, repeated_ch_titles


def detect_question_type(header_text: str) -> str | None:
    """Map a Chinese section header to canonical question_type."""
    s = re.sub(r"^#{1,3}\s*", "", header_text).strip()
    if not re.match(r"^[一二三四五六七八九十\d]+[、\.．]\s*", s):
        return None
    # Remove parenthetical instruction
    core = re.sub(r"[（(].*", "", s).strip()
    core = re.sub(r"^[一二三四五六七八九十\d]+[、\.．]\s*", "", core).strip()
    if any(k in core for k in ["多项选择题", "多选题"]):
        return "multiple_choice"
    if any(k in core for k in ["单项选择题", "单选题", "选择题"]):
        return "single_choice"
    if "判断题" in core:
        return "judge"
    if "填空题" in core:
        return "fill_blank"
    if "名词解释" in core:
        return "term"
    if any(k in core for k in ["问答题", "简答题", "论述题"]):
        return "essay"
    return None


def split_subsections(lines: list[LineItem]) -> list[tuple[str, list[LineItem]]]:
    """Split a 试题 or 答案及解析 block into (question_type, lines) subsections."""
    subs: list[tuple[str, list[LineItem]]] = []
    cur_type: str | None = None
    cur_lines: list[LineItem] = []

    for item in lines:
        s = item.text
        qtype = None
        if s.startswith("#") or re.match(r"^[一二三四五六七八九十]+[、\.．]\s*(?:单项|多项)?(?:选择题|判断题|填空题|名词解释|问答题|简答题)", s):
            qtype = detect_question_type(s)
        if qtype is not None:
            if cur_type is not None:
                subs.append((cur_type, cur_lines))
            cur_type = qtype
            cur_lines = []
            continue
        if cur_type is not None:
            cur_lines.append(item)

    if cur_type is not None:
        subs.append((cur_type, cur_lines))
    return subs


def parse_knowledge_points(
    chapter_num: int,
    chapter_title: str,
    source_file: str,
    summary_blocks: list[ParsedBlock],
) -> tuple[list[dict[str, Any]], int]:
    """Parse 内容提要 into hierarchical knowledge points; deduplicate repeated blocks."""
    if not summary_blocks:
        return [], 0

    # Pick the longest / most complete summary block
    dedup_removed = 0
    dedup_note: str | None = None
    if len(summary_blocks) > 1:
        def block_score(b: ParsedBlock) -> int:
            return sum(len(x.text) for x in b.lines)
        ranked = sorted(enumerate(summary_blocks), key=lambda p: block_score(p[1]), reverse=True)
        best_idx, chosen = ranked[0]
        dedup_removed = len(summary_blocks) - 1
        dedup_note = f"deduplicated {len(summary_blocks)} 内容提要 blocks; kept block #{best_idx + 1} (most complete)"
    else:
        chosen = summary_blocks[0]

    kps: list[dict[str, Any]] = []
    section_path: list[str] = ["内容提要"]
    buf_lines: list[LineItem] = []
    buf_heading: str = ""
    buf_path: list[str] = ["内容提要"]

    def flush_kp() -> None:
        nonlocal buf_lines, buf_heading, buf_path
        non_empty = [x for x in buf_lines if x.text.strip()]
        if not non_empty:
            buf_lines = []
            return
        content = "\n".join(x.text for x in non_empty).strip()
        start_line = non_empty[0].orig_no
        end_line = non_empty[-1].orig_no
        heading = buf_heading.strip()
        if not heading:
            # Infer heading from leading numbered phrase or section name
            m_lead = re.match(r"^(?:\d+[\.、]\s*)?([^\s：:，,。；（(]{1,24})", content)
            heading = m_lead.group(1) if m_lead else (buf_path[-1] if buf_path else chapter_title)
        kp_id = f"ch{chapter_num:02d}-kp-{len(kps) + 1:03d}"
        kps.append({
            "id": kp_id,
            "chapter_num": chapter_num,
            "chapter_title": chapter_title,
            "section_path": list(buf_path),
            "heading": heading,
            "content": content,
            "source_file": source_file,
            "source_lines": [start_line, end_line],
            "dedup_note": dedup_note,
        })
        buf_lines = []
        buf_heading = ""

    for item in chosen.lines:
        s = item.text
        if not s:
            continue
        # Subheadings like ## 一、大环内酯类 or ### 1. ...
        m_h = re.match(r"^(#{2,4})\s+(.+)$", s)
        if m_h:
            flush_kp()
            level = len(m_h.group(1))
            h_text = m_h.group(2).strip()
            if level == 2:
                section_path = ["内容提要", h_text]
            elif level == 3:
                section_path = section_path[:2] + [h_text]
            else:
                section_path = section_path[:3] + [h_text]
            buf_path = list(section_path)
            continue

        # Numbered top-level bullet in summary (e.g. "1. 灰黄霉素 ...")
        m_num = re.match(r"^(\d+)\s*[\.、．]\s*(.+)$", s)
        if m_num:
            flush_kp()
            buf_path = list(section_path)
            body = m_num.group(2).strip()
            # Try to extract a concise term heading before space / colon
            m_term = re.match(r"^([^\s：:]{1,28}?)(?:[：:\s]+(.+))?$", body)
            if m_term and m_term.group(1):
                cand = m_term.group(1).strip()
                # If candidate is short and clean, use as heading
                buf_heading = cand if len(cand) <= 24 else cand[:24]
            else:
                buf_heading = body[:24]
            buf_lines.append(item)
            continue

        if not buf_lines:
            buf_path = list(section_path)
            if len(section_path) > 1:
                buf_heading = re.sub(r"^[一二三四五六七八九十\d]+[、\.．]\s*", "", section_path[-1]).strip()
        buf_lines.append(item)

    flush_kp()

    # Fallback: deduplicate identical KP content within same chapter
    seen_kp: dict[str, dict[str, Any]] = {}
    unique_kps: list[dict[str, Any]] = []
    for kp in kps:
        key = stem_dedup_key(kp["content"])
        if key in seen_kp:
            dedup_removed += 1
            seen_kp[key]["dedup_note"] = seen_kp[key]["dedup_note"] or "deduplicated identical KP item"
            continue
        seen_kp[key] = kp
        unique_kps.append(kp)

    # Re-index IDs sequentially after dedup
    for i, kp in enumerate(unique_kps, 1):
        kp["id"] = f"ch{chapter_num:02d}-kp-{i:03d}"

    return unique_kps, dedup_removed


def parse_options_from_text(text: str) -> dict[str, str]:
    """Extract A..E options from a single string containing one or more options."""
    opts: dict[str, str] = {}
    # Allow option markers preceded by start, whitespace, CJK, or closing paren/punct
    pattern = re.compile(r"(?:^|(?<=[\s）\)\u4e00-\u9fff。，、；：,:;]))([A-E])\s*[\.．、]\s*")
    raw_matches = list(pattern.finditer(text))
    if not raw_matches:
        return opts
    # Keep matches whose letters advance strictly (A -> B -> C -> D -> E) when possible
    matches = []
    expected_ord = ord("A")
    for m in raw_matches:
        ch = m.group(1)
        if not matches:
            matches.append(m)
            expected_ord = ord(ch) + 1
        elif ord(ch) >= expected_ord:
            matches.append(m)
            expected_ord = ord(ch) + 1
        elif ch not in {x.group(1) for x in matches}:
            # Out-of-order fallback only if letter not yet seen
            matches.append(m)
    for i, m in enumerate(matches):
        key = m.group(1)
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        val = normalize_text(text[start:end])
        if val:
            opts[key] = val
    return opts


def looks_like_option_line(s: str) -> bool:
    return bool(re.match(r"^[A-E]\s*[\.．、]\s*\S", s))


def looks_like_shared_opt_header(s: str) -> tuple[int, int] | None:
    """Match (26~30题共用选项) or （26-30题共用备选答案） or 26～30题共用选项."""
    m = re.match(
        r"^[（(]?\s*(\d+)\s*[~～\-—–至到]\s*(\d+)\s*题?\s*共用(?:备选)?(?:答案|选项)\s*[）)]?[:：]?\s*$",
        s,
    )
    if m:
        return int(m.group(1)), int(m.group(2))
    return None


def parse_choice_questions(
    qtype: str,
    lines: list[LineItem],
) -> list[dict[str, Any]]:
    """Parse single_choice or multiple_choice questions, including A1/A2/B subtypes and shared options."""
    questions: list[dict[str, Any]] = []
    cur_subtype: str | None = "A1" if qtype == "single_choice" else None
    cur_q: dict[str, Any] | None = None
    shared_opts_map: dict[int, dict[str, str]] = {}
    pending_shared_range: tuple[int, int] | None = None
    pending_shared_opts: dict[str, str] = {}
    in_shared_opts = False

    def flush_shared() -> None:
        nonlocal pending_shared_range, pending_shared_opts, in_shared_opts
        if pending_shared_range and pending_shared_opts:
            lo, hi = pending_shared_range
            for num in range(lo, hi + 1):
                shared_opts_map[num] = dict(pending_shared_opts)
        pending_shared_range = None
        pending_shared_opts = {}
        in_shared_opts = False

    def flush_q() -> None:
        nonlocal cur_q
        if cur_q is None:
            return
        cur_q["stem"] = normalize_text(cur_q["stem"])
        # Drop leaked 内容提要 paragraphs sitting at the end of a truncated 试题 block
        # (no options, no shared options, no blank parens, and long prose)
        has_opts = bool(cur_q.get("options")) or bool(cur_q.get("shared_options"))
        has_paren = bool(re.search(r"[（(]\s*[）)]", cur_q["stem"]))
        if not has_opts and not has_paren and len(cur_q["stem"]) >= 25:
            cur_q = None
            return
        questions.append(cur_q)
        cur_q = None

    for item in lines:
        s = item.text
        if not s:
            continue

        # Subtype header
        m_sub = re.match(r"^#{0,3}\s*(A1|A2|B)\s*型题\s*$", s)
        if m_sub:
            flush_q()
            flush_shared()
            cur_subtype = m_sub.group(1)
            continue

        # Shared option header for B-type questions
        sr = looks_like_shared_opt_header(s)
        if sr is not None:
            flush_q()
            flush_shared()
            pending_shared_range = sr
            pending_shared_opts = {}
            in_shared_opts = True
            cur_subtype = "B"
            continue

        # Collect shared options right after "(26~30题共用选项)"
        if in_shared_opts:
            if looks_like_option_line(s):
                parsed = parse_options_from_text(s)
                pending_shared_opts.update(parsed)
                continue
            elif re.match(r"^(\d+)\s*[\.．、]\s*", s):
                flush_shared()
                # fall through to parse question
            else:
                # Continuation of previous shared option
                if pending_shared_opts:
                    last_k = list(pending_shared_opts.keys())[-1]
                    pending_shared_opts[last_k] = normalize_text(pending_shared_opts[last_k] + " " + s)
                continue

        # Start of numbered question: e.g. "1. 下列..."
        m_q = re.match(r"^(\d+)\s*[\.．、]\s*(.+)$", s)
        if m_q and not looks_like_option_line(s):
            q_num = int(m_q.group(1))
            rest = m_q.group(2).strip()
            # Guard against false split when a line is just a decimal number or continuation
            flush_q()
            # Check if options are inline on the same line as the stem
            # (with or without space after closing parenthesis, e.g. "（ ）A.副作用")
            m_inline_opt = re.search(r"(?:(?<=[\s）\)])|^)(A\s*[\.．、]\s*\S+.*)$", rest)
            opts: dict[str, str] = {}
            if m_inline_opt and not re.search(r"[（(]\s*[）)]", m_inline_opt.group(1)):
                stem = rest[:m_inline_opt.start()].strip()
                opts = parse_options_from_text(m_inline_opt.group(1))
            else:
                stem = rest
            shared = shared_opts_map.get(q_num)
            cur_q = {
                "question_type": qtype,
                "subtype": cur_subtype,
                "number": q_num,
                "stem": stem,
                "options": opts,
                "shared_options": dict(shared) if shared else None,
                "source_lines": [item.orig_no, item.orig_no],
            }
            continue

        # Option line (single or multiple options on one line)
        if looks_like_option_line(s):
            parsed = parse_options_from_text(s)
            if cur_q is not None and parsed:
                cur_q["options"].update(parsed)
                cur_q["source_lines"][1] = item.orig_no
                continue

        # Unnumbered question fallback (e.g. ch13/ch17/ch20/ch25 multiple_choice)
        if cur_q is None and re.search(r"[（(]\s*[）)]", s):
            m_inline_opt = re.search(r"(?:(?<=[\s）\)])|^)(A\s*[\.．、]\s*\S+.*)$", s)
            opts: dict[str, str] = {}
            if m_inline_opt and not re.search(r"[（(]\s*[）)]", m_inline_opt.group(1)):
                stem = s[:m_inline_opt.start()].strip()
                opts = parse_options_from_text(m_inline_opt.group(1))
            else:
                stem = s
            cur_q = {
                "question_type": qtype,
                "subtype": cur_subtype,
                "number": len(questions) + 1,
                "stem": stem,
                "options": opts,
                "shared_options": None,
                "source_lines": [item.orig_no, item.orig_no],
                "_unnumbered": True,
            }
            continue

        # Continuation line for stem or last option
        if cur_q is not None:
            if cur_q["options"]:
                last_k = list(cur_q["options"].keys())[-1]
                cur_q["options"][last_k] = normalize_text(cur_q["options"][last_k] + " " + s)
            else:
                cur_q["stem"] = normalize_text(cur_q["stem"] + " " + s)
            cur_q["source_lines"][1] = item.orig_no

    flush_shared()
    flush_q()
    return questions


def parse_simple_questions(qtype: str, lines: list[LineItem]) -> list[dict[str, Any]]:
    """Parse judge, fill_blank, term, essay questions."""
    questions: list[dict[str, Any]] = []
    cur_q: dict[str, Any] | None = None

    def flush_q() -> None:
        nonlocal cur_q
        if cur_q is None:
            return
        stem = normalize_text(cur_q["stem"])
        # Remove trailing empty parentheses on judge statements
        if qtype == "judge":
            stem = re.sub(r"\s*[（(]\s*[）)]\s*$", "", stem).strip()
        cur_q["stem"] = stem
        if stem:
            questions.append(cur_q)
        cur_q = None

    for item in lines:
        s = item.text
        if not s:
            continue
        # Skip standalone empty bracket lines (e.g. "()") in judge section
        if qtype == "judge" and re.match(r"^[（(]\s*[）)]$", s):
            if cur_q is not None:
                cur_q["source_lines"][1] = item.orig_no
            continue
        # Skip stray markdown heading inside question list
        if s.startswith("#"):
            continue

        m_q = re.match(r"^(\d+)\s*[\.．、]\s*(.+)$", s)
        if m_q:
            flush_q()
            cur_q = {
                "question_type": qtype,
                "subtype": None,
                "number": int(m_q.group(1)),
                "stem": m_q.group(2).strip(),
                "options": None,
                "shared_options": None,
                "source_lines": [item.orig_no, item.orig_no],
            }
            continue

        # Unnumbered single term/essay line
        if cur_q is None:
            cur_q = {
                "question_type": qtype,
                "subtype": None,
                "number": len(questions) + 1,
                "stem": s,
                "options": None,
                "shared_options": None,
                "source_lines": [item.orig_no, item.orig_no],
                "_unnumbered": True,
            }
            continue

        # Multi-line continuation
        cur_q["stem"] = normalize_text(cur_q["stem"] + " " + s)
        cur_q["source_lines"][1] = item.orig_no

    flush_q()
    return questions


def parse_choice_answer_body(qtype: str, body: str) -> tuple[str | None, str | None]:
    """Split 'A。解释...' or 'ABC 解释...' into (answer, explanation)."""
    s = body.strip()
    if qtype == "single_choice":
        m = re.match(r"^([A-E])\s*(?:[。\.．、，,:：\s]\s*(.*))?$", s, re.S)
        if m:
            ans = m.group(1)
            exp = m.group(2).strip() if m.group(2) else None
            return ans, exp or None
    else:
        # multiple_choice: e.g. "ABCD。..." or "A、B、C。..." or "A B C ..."
        m = re.match(r"^([A-E](?:\s*[、,，]?\s*[A-E])+)\s*(?:[。\.．、，,:：\s]\s*(.*))?$", s, re.S)
        if m:
            ans = re.sub(r"[\s、,，]", "", m.group(1))
            ans = "".join(sorted(set(ans)))
            exp = m.group(2).strip() if m.group(2) else None
            return ans, exp or None
    return s or None, None


def parse_judge_answer_body(body: str) -> tuple[str | None, str | None]:
    s = body.strip()
    m = re.match(r"^(√|×|正确|错误|对|错|T|F|X)\s*(?:[。\.．、，,:：\s]\s*(.*))?$", s, re.S)
    if m:
        tok = m.group(1)
        ans = "√" if tok in {"√", "正确", "对", "T"} else "×"
        exp = m.group(2).strip() if m.group(2) else None
        return ans, exp or None
    return s or None, None


def parse_answers_for_type(qtype: str, lines: list[LineItem]) -> list[dict[str, Any]]:
    """Parse answers & explanations for a single question_type subsection."""
    entries: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    cur_subtype: str | None = "A1" if qtype == "single_choice" else None

    def flush() -> None:
        nonlocal cur
        if cur is None:
            return
        raw = normalize_text(cur["raw"])
        # Skip stray duplicated choice questions accidentally placed inside ANY
        # answer block (e.g. ch03, ch34, ch35, ch36, ch38, ch41)
        looks_like_leaked_q = (
            bool(re.search(r"[（(]\s*[）)]", raw))
            and bool(re.search(r"A\s*[\.．、]\s*\S+.*B\s*[\.．、]\s*\S+", raw))
        )
        if qtype in ("single_choice", "multiple_choice"):
            ans, exp = parse_choice_answer_body(qtype, raw)
            is_valid = bool(ans) and (
                bool(re.fullmatch(r"[A-E]", ans))
                if qtype == "single_choice"
                else bool(re.fullmatch(r"[A-E]{2,5}", ans))
            )
            if not is_valid and looks_like_leaked_q:
                cur = None
                return
        elif qtype == "judge":
            ans, exp = parse_judge_answer_body(raw)
            if ans not in ("√", "×") and looks_like_leaked_q:
                cur = None
                return
        elif qtype == "fill_blank":
            if looks_like_leaked_q:
                cur = None
                return
            ans, exp = raw, None
        elif qtype == "term":
            if looks_like_leaked_q:
                cur = None
                return
            ans, exp = raw, None
        else:  # essay
            if looks_like_leaked_q:
                cur = None
                return
            ans, exp = raw, None
        entries.append({
            "number": cur["number"],
            "subtype": cur["subtype"],
            "raw": raw,
            "answer": ans,
            "explanation": exp,
            "source_lines": cur["source_lines"],
            "_unnumbered": cur.get("_unnumbered", False),
        })
        cur = None

    for item in lines:
        s = item.text
        if not s:
            continue
        m_sub = re.match(r"^#{0,3}\s*(A1|A2|B)\s*型题\s*$", s)
        if m_sub:
            flush()
            cur_subtype = m_sub.group(1)
            continue
        if s.startswith("#"):
            continue

        # Multi-answer inline line (common for A2/B-type answers):
        # e.g. "26. B 27. A 28. C 29. A。奋乃静属吩噻嗪类..."
        if qtype == "single_choice":
            m_multi = re.match(
                r"^((?:\d+\s*[\.．、]\s*[A-E]\s+){1,}\d+\s*[\.．、]\s*[A-E])\s*(?:[。\.．、，,:：\s]\s*(.*))?$",
                s,
            )
            if m_multi:
                flush()
                pairs = re.findall(r"(\d+)\s*[\.．、]\s*([A-E])", m_multi.group(1))
                shared_exp = m_multi.group(2).strip() if m_multi.group(2) else None
                for p_num, p_ans in pairs:
                    entries.append({
                        "number": int(p_num),
                        "subtype": cur_subtype,
                        "raw": f"{p_ans}。{shared_exp}" if shared_exp else p_ans,
                        "answer": p_ans,
                        "explanation": shared_exp or None,
                        "source_lines": [item.orig_no, item.orig_no],
                        "_unnumbered": False,
                    })
                continue

        # Numbered answer entry: "1. A。..." or "1．√..." or "1. 药物..."
        m_ans = re.match(r"^(\d+)\s*[\.．、]\s*(.+)$", s)
        if m_ans:
            flush()
            cur = {
                "number": int(m_ans.group(1)),
                "subtype": cur_subtype,
                "raw": m_ans.group(2).strip(),
                "source_lines": [item.orig_no, item.orig_no],
            }
            continue

        # Unnumbered answer line (e.g., term / essay / single unnumbered multiple_choice)
        if cur is None:
            cur = {
                "number": len(entries) + 1,
                "subtype": cur_subtype,
                "raw": s,
                "source_lines": [item.orig_no, item.orig_no],
                "_unnumbered": True,
            }
            continue

        # Continuation line
        cur["raw"] = normalize_text(cur["raw"] + " " + s)
        cur["source_lines"][1] = item.orig_no

    flush()
    return entries


def score_question_completeness(q: dict[str, Any]) -> tuple[int, int, int]:
    """Higher tuple = more complete parsed question."""
    opt_count = len(q.get("options") or {}) + (len(q.get("shared_options") or {}) if q.get("shared_options") else 0)
    opt_len = sum(len(v) for v in (q.get("options") or {}).values())
    return (opt_count, len(q.get("stem") or ""), opt_len)


def question_dedup_key(q: dict[str, Any], qtype: str) -> str:
    """Dedup key: include sorted options for choice questions so generic stems
    like '下列说法正确的是（）' with different options are NOT collapsed."""
    sk = stem_dedup_key(q["stem"])
    if not sk:
        return ""
    if qtype in ("single_choice", "multiple_choice"):
        opts = q.get("options") or {}
        if len(opts) >= 2:
            ok = "|".join(f"{k}:{stem_dedup_key(opts[k])}" for k in sorted(opts))
            return f"{sk}||{ok}"
    return sk


def merge_and_dedup_questions(
    per_block_questions: list[list[dict[str, Any]]],
    qtype: str,
) -> tuple[list[dict[str, Any]], int]:
    """Merge repeated question subsections of the same type, keeping the most complete copy."""
    all_q: list[dict[str, Any]] = []
    for lst in per_block_questions:
        all_q.extend(lst)

    dedup_removed = 0
    kept: list[dict[str, Any]] = []
    by_key: dict[str, int] = {}

    for q in all_q:
        key = question_dedup_key(q, qtype)
        if not key:
            continue
        if key in by_key:
            idx = by_key[key]
            existing = kept[idx]
            if score_question_completeness(q) > score_question_completeness(existing):
                kept[idx] = q
            dedup_removed += 1
            continue
        # Handle truncated stem duplicate with same question number & prefix match
        replaced = False
        if q.get("number") is not None and qtype in ("single_choice", "multiple_choice"):
            q_sk = stem_dedup_key(q["stem"])
            for i, existing in enumerate(kept):
                if existing.get("number") == q.get("number") and existing.get("subtype") == q.get("subtype"):
                    ek = stem_dedup_key(existing["stem"])
                    if ek and q_sk and (ek.startswith(q_sk) or q_sk.startswith(ek)):
                        if score_question_completeness(q) > score_question_completeness(existing):
                            kept[i] = q
                            by_key[key] = i
                        dedup_removed += 1
                        replaced = True
                        break
        if replaced:
            continue
        by_key[key] = len(kept)
        kept.append(q)

    return kept, dedup_removed


def is_valid_answer_format(qtype: str, ans_entry: dict[str, Any]) -> bool:
    """Check whether an answer entry has a valid canonical format for its type."""
    ans = (ans_entry.get("answer") or "").strip()
    if not ans:
        return False
    if qtype == "single_choice":
        return bool(re.fullmatch(r"[A-E]", ans))
    if qtype == "multiple_choice":
        return bool(re.fullmatch(r"[A-E]{2,5}", ans))
    if qtype == "judge":
        return ans in ("√", "×")
    return True


def merge_and_dedup_answers(
    per_block_answers: list[list[dict[str, Any]]],
    qtype: str,
) -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]], int]:
    """Merge repeated answer subsections; prefer valid format first, then most complete."""
    by_num: dict[int, dict[str, Any]] = {}
    unnumbered: list[dict[str, Any]] = []
    dedup_removed = 0

    for lst in per_block_answers:
        for ans in lst:
            if ans.get("_unnumbered") and qtype in ("term", "essay"):
                unnumbered.append(ans)
                continue
            num = ans["number"]
            if num in by_num:
                prev = by_num[num]
                # Prefer valid canonical answer over invalid/leaked text, then longer raw
                prev_score = (1 if is_valid_answer_format(qtype, prev) else 0, len(prev.get("raw") or ""))
                cur_score = (1 if is_valid_answer_format(qtype, ans) else 0, len(ans.get("raw") or ""))
                if cur_score > prev_score:
                    by_num[num] = ans
                dedup_removed += 1
            else:
                by_num[num] = ans

    # Deduplicate unnumbered term/essay answers by normalized prefix
    if unnumbered:
        seen_raw: dict[str, dict[str, Any]] = {}
        dedup_u: list[dict[str, Any]] = []
        for ans in unnumbered:
            k = stem_dedup_key(ans["raw"])[:40]
            if k in seen_raw:
                if len(ans["raw"]) > len(seen_raw[k]["raw"]):
                    seen_raw[k]["raw"] = ans["raw"]
                    seen_raw[k]["answer"] = ans["answer"]
                    seen_raw[k]["explanation"] = ans["explanation"]
                dedup_removed += 1
            else:
                seen_raw[k] = ans
                dedup_u.append(ans)
        unnumbered = dedup_u

    return by_num, unnumbered, dedup_removed


def extract_terms(text: str) -> tuple[set[str], set[str]]:
    """Extract Chinese bigrams and ASCII keywords for lightweight KP linking."""
    ascii_terms = {
        m.group(0).lower()
        for m in re.finditer(r"[A-Za-z][A-Za-z0-9\-]{1,15}", text)
    }
    cn_runs = re.findall(r"[\u4e00-\u9fff]{2,}", text)
    bigrams: set[str] = set()
    for run in cn_runs:
        for i in range(len(run) - 1):
            bg = run[i : i + 2]
            if bg not in STOPWORDS_BIGRAM:
                bigrams.add(bg)
    return bigrams, ascii_terms


def link_questions_to_kps(
    questions: list[dict[str, Any]],
    kps: list[dict[str, Any]],
) -> None:
    """Link each question to up to 3 same-chapter knowledge points."""
    if not kps:
        return
    kp_index = []
    for kp in kps:
        h_bg, h_asc = extract_terms(kp["heading"])
        c_bg, c_asc = extract_terms(kp["content"])
        kp_index.append((kp["id"], kp["heading"], h_bg, h_asc, c_bg, c_asc))

    for q in questions:
        q_text = q["stem"]
        if q.get("options"):
            q_text += " " + " ".join(q["options"].values())
        if q.get("shared_options"):
            q_text += " " + " ".join(q["shared_options"].values())
        q_bg, q_asc = extract_terms(q_text)
        scores: list[tuple[float, str]] = []
        for kp_id, heading, h_bg, h_asc, c_bg, c_asc in kp_index:
            score = 0.0
            # Direct heading substring match is strong
            clean_h = re.sub(r"^[一二三四五六七八九十\d]+[、\.．]\s*", "", heading).strip()
            if len(clean_h) >= 2 and clean_h in q_text:
                score += 6.0
            score += 2.0 * len(q_bg & h_bg)
            score += 2.5 * len(q_asc & h_asc)
            score += 1.0 * len(q_bg & c_bg)
            score += 1.5 * len(q_asc & c_asc)
            if score >= 3.0:
                scores.append((score, kp_id))
        scores.sort(key=lambda x: (-x[0], x[1]))
        q["related_kp_ids"] = [kp_id for _, kp_id in scores[:3]]


def parse_chapter(path: Path, readme_meta: dict[int, dict[str, Any]]) -> dict[str, Any]:
    """Parse one chapter markdown file end-to-end."""
    bn = path.name
    m_num = re.match(r"^(\d{2})_", bn)
    chapter_num = int(m_num.group(1)) if m_num else 0
    source_file = f"chapters/{bn}"

    raw_text = path.read_text(encoding="utf-8-sig")
    raw_line_count = len(raw_text.splitlines())

    lines, preprocess_notes = preprocess_lines(raw_text)
    parsed_title, blocks, repeated_titles = split_into_major_blocks(lines)

    rm = readme_meta.get(chapter_num, {})
    chapter_title = rm.get("title") or parsed_title or bn
    short_title = rm.get("short_title") or re.sub(r"^第[一二三四五六七八九十百零\d]+章\s*", "", chapter_title).strip()
    page = rm.get("page")

    summary_blocks = [b for b in blocks if b.section_kind == "summary"]
    question_blocks = [b for b in blocks if b.section_kind == "questions"]
    answer_blocks = [b for b in blocks if b.section_kind == "answers"]

    kps, kp_dedup_removed = parse_knowledge_points(
        chapter_num, chapter_title, source_file, summary_blocks
    )

    # Check for cross-chapter redirect note (e.g. ch39 -> ch40)
    chapter_notes: list[str] = list(preprocess_notes)
    if repeated_titles:
        chapter_notes.append(f"collapsed {repeated_titles} repeated chapter title header(s)")
    for qb in question_blocks:
        joined = " ".join(x.text for x in qb.lines if x.text)
        if "相关内容见" in joined and "试题" in joined:
            chapter_notes.append(joined)

    # Collect parsed questions & answers grouped by question_type
    q_by_type_blocks: dict[str, list[list[dict[str, Any]]]] = defaultdict(list)
    a_by_type_blocks: dict[str, list[list[dict[str, Any]]]] = defaultdict(list)

    for qb in question_blocks:
        for qtype, sub_lines in split_subsections(qb.lines):
            if qtype in ("single_choice", "multiple_choice"):
                parsed_qs = parse_choice_questions(qtype, sub_lines)
                # Guard against OCR-truncated multiple_choice blocks bleeding into
                # high-numbered single_choice questions (e.g. ch03 #38-#50).
                if qtype == "multiple_choice" and parsed_qs:
                    mc_part: list[dict[str, Any]] = []
                    sc_bleed: list[dict[str, Any]] = []
                    prev_num = 0
                    bleeding = False
                    for pq in parsed_qs:
                        pn = pq.get("number") or 0
                        if not bleeding and pn >= 30 and pn - prev_num >= 15:
                            bleeding = True
                        if bleeding:
                            pq["question_type"] = "single_choice"
                            pq["subtype"] = "A1"
                            sc_bleed.append(pq)
                        else:
                            mc_part.append(pq)
                            prev_num = pn
                    if mc_part:
                        q_by_type_blocks["multiple_choice"].append(mc_part)
                    if sc_bleed:
                        q_by_type_blocks["single_choice"].append(sc_bleed)
                        chapter_notes.append(
                            f"reclassified {len(sc_bleed)} bled high-numbered question(s) from multiple_choice to single_choice"
                        )
                    continue
            else:
                parsed_qs = parse_simple_questions(qtype, sub_lines)
            if parsed_qs:
                q_by_type_blocks[qtype].append(parsed_qs)

    for ab in answer_blocks:
        for qtype, sub_lines in split_subsections(ab.lines):
            parsed_as = parse_answers_for_type(qtype, sub_lines)
            if parsed_as:
                a_by_type_blocks[qtype].append(parsed_as)

    questions: list[dict[str, Any]] = []
    chapter_anomalies: list[dict[str, Any]] = []
    total_dedup_removed = kp_dedup_removed

    for qtype in TYPE_ORDER:
        if qtype not in q_by_type_blocks and qtype not in a_by_type_blocks:
            continue

        merged_qs, q_dedup = merge_and_dedup_questions(q_by_type_blocks.get(qtype, []), qtype)
        ans_by_num, ans_unnumbered, a_dedup = merge_and_dedup_answers(
            a_by_type_blocks.get(qtype, []), qtype
        )
        total_dedup_removed += q_dedup + a_dedup

        matched_ans_nums: set[int] = set()
        used_unnumbered: set[int] = set()

        for idx, q in enumerate(merged_qs, 1):
            q_num = q.get("number")
            ans_entry: dict[str, Any] | None = None

            if q_num is not None and q_num in ans_by_num:
                ans_entry = ans_by_num[q_num]
                matched_ans_nums.add(q_num)
            elif qtype in ("term", "essay") and ans_unnumbered:
                # Match single question to single unnumbered answer
                if len(merged_qs) == 1 and len(ans_unnumbered) == 1:
                    ans_entry = ans_unnumbered[0]
                    used_unnumbered.add(0)
                else:
                    # Try matching term stem prefix inside unnumbered answer
                    q_key = stem_dedup_key(q["stem"])
                    for ui, u_ans in enumerate(ans_unnumbered):
                        if ui in used_unnumbered:
                            continue
                        if q_key and stem_dedup_key(u_ans["raw"]).startswith(q_key):
                            ans_entry = u_ans
                            used_unnumbered.add(ui)
                            break

            anomalies: list[str] = []
            if qtype in ("single_choice", "multiple_choice"):
                opt_cnt = len(q.get("options") or {}) + (
                    len(q.get("shared_options") or {}) if q.get("shared_options") else 0
                )
                if opt_cnt < 4:
                    anomalies.append(f"incomplete_options: only {opt_cnt} option(s)")
            if q.get("_unnumbered"):
                anomalies.append("unnumbered_question")

            answer = ans_entry["answer"] if ans_entry else None
            explanation = ans_entry["explanation"] if ans_entry else None
            ans_lines = ans_entry["source_lines"] if ans_entry else None

            if not answer:
                anomalies.append("missing_answer")

            status = "needs_review" if anomalies else "ok"
            qid = f"ch{chapter_num:02d}-{TYPE_SHORT_CODES[qtype]}-{idx:03d}"

            rec = {
                "id": qid,
                "chapter_num": chapter_num,
                "chapter_title": chapter_title,
                "question_type": qtype,
                "question_type_label": TYPE_LABELS[qtype],
                "subtype": q.get("subtype"),
                "number": q_num,
                "stem": q["stem"],
                "options": q["options"] if q.get("options") else None,
                "shared_options": q["shared_options"] if q.get("shared_options") else None,
                "answer": answer,
                "explanation": explanation,
                "related_kp_ids": [],
                "source_file": source_file,
                "source_lines": q["source_lines"],
                "answer_source_lines": ans_lines,
                "status": status,
                "anomalies": anomalies,
            }
            questions.append(rec)

            if status == "needs_review":
                chapter_anomalies.append({
                    "kind": "question_needs_review",
                    "chapter_num": chapter_num,
                    "chapter_title": chapter_title,
                    "question_id": qid,
                    "question_type": qtype,
                    "number": q_num,
                    "source_file": source_file,
                    "source_lines": q["source_lines"],
                    "issues": anomalies,
                    "stem_preview": q["stem"][:80],
                })

        # Report unmatched answers
        for a_num, a_entry in sorted(ans_by_num.items()):
            if a_num not in matched_ans_nums:
                chapter_anomalies.append({
                    "kind": "unmatched_answer",
                    "chapter_num": chapter_num,
                    "chapter_title": chapter_title,
                    "question_type": qtype,
                    "number": a_num,
                    "source_file": source_file,
                    "source_lines": a_entry["source_lines"],
                    "answer_preview": (a_entry["raw"] or "")[:80],
                })

    # Link questions to same-chapter KPs
    link_questions_to_kps(questions, kps)

    type_counts = Counter(q["question_type"] for q in questions)
    answered_count = sum(1 for q in questions if q["answer"])
    needs_review_count = sum(1 for q in questions if q["status"] == "needs_review")

    chapter_obj = {
        "chapter_num": chapter_num,
        "code": f"{chapter_num:02d}",
        "title": chapter_title,
        "short_title": short_title,
        "page": page,
        "source_file": source_file,
        "line_count": raw_line_count,
        "kp_count": len(kps),
        "question_count": len(questions),
        "answered_count": answered_count,
        "needs_review_count": needs_review_count,
        "dedup_removed_count": total_dedup_removed,
        "question_type_counts": {t: type_counts.get(t, 0) for t in TYPE_ORDER if type_counts.get(t, 0) > 0},
        "notes": "; ".join(chapter_notes) if chapter_notes else None,
    }

    return {
        "chapter": chapter_obj,
        "knowledge_points": kps,
        "questions": questions,
        "anomalies": chapter_anomalies,
    }


def build_sqlite_db(
    chapters: list[dict[str, Any]],
    knowledge_points: list[dict[str, Any]],
    questions: list[dict[str, Any]],
) -> None:
    """Create structured/pharmacology.db with FTS5 trigram indexes."""
    if DB_PATH.exists():
        DB_PATH.unlink()

    con = sqlite3.connect(str(DB_PATH))
    try:
        cur = con.cursor()
        cur.executescript("""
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

            CREATE INDEX idx_kp_chapter ON knowledge_points(chapter_num);
            CREATE INDEX idx_q_chapter ON questions(chapter_num);
            CREATE INDEX idx_q_type ON questions(question_type);
            CREATE INDEX idx_q_subtype ON questions(subtype);
            CREATE INDEX idx_q_status ON questions(status);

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
        """)

        cur.executemany(
            """
            INSERT INTO chapters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    c["chapter_num"], c["code"], c["title"], c["short_title"],
                    c["page"], c["source_file"], c["line_count"], c["kp_count"],
                    c["question_count"], c["answered_count"], c["needs_review_count"],
                    c["dedup_removed_count"],
                    json.dumps(c["question_type_counts"], ensure_ascii=False),
                    c["notes"],
                )
                for c in chapters
            ],
        )

        cur.executemany(
            """
            INSERT INTO knowledge_points VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    kp["id"], kp["chapter_num"], kp["chapter_title"],
                    json.dumps(kp["section_path"], ensure_ascii=False),
                    kp["heading"], kp["content"], kp["source_file"],
                    json.dumps(kp["source_lines"], ensure_ascii=False),
                    kp["dedup_note"],
                )
                for kp in knowledge_points
            ],
        )

        cur.executemany(
            """
            INSERT INTO knowledge_points_fts (id, chapter_title, heading, content)
            VALUES (?, ?, ?, ?)
            """,
            [
                (kp["id"], kp["chapter_title"], kp["heading"], kp["content"])
                for kp in knowledge_points
            ],
        )

        cur.executemany(
            """
            INSERT INTO questions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    q["id"], q["chapter_num"], q["chapter_title"],
                    q["question_type"], q["question_type_label"], q["subtype"],
                    q["number"], q["stem"],
                    json.dumps(q["options"], ensure_ascii=False) if q["options"] is not None else None,
                    json.dumps(q["shared_options"], ensure_ascii=False) if q["shared_options"] is not None else None,
                    q["answer"], q["explanation"],
                    json.dumps(q["related_kp_ids"], ensure_ascii=False),
                    q["source_file"],
                    json.dumps(q["source_lines"], ensure_ascii=False),
                    json.dumps(q["answer_source_lines"], ensure_ascii=False) if q["answer_source_lines"] is not None else None,
                    q["status"],
                    json.dumps(q["anomalies"], ensure_ascii=False),
                )
                for q in questions
            ],
        )

        def options_to_text(q: dict[str, Any]) -> str:
            parts: list[str] = []
            for d in (q.get("shared_options"), q.get("options")):
                if d:
                    parts.extend(f"{k}. {v}" for k, v in d.items())
            return " ".join(parts)

        cur.executemany(
            """
            INSERT INTO questions_fts (id, chapter_title, question_type_label, stem, options_text, answer, explanation)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    q["id"], q["chapter_title"], q["question_type_label"],
                    q["stem"], options_to_text(q),
                    q["answer"] or "", q["explanation"] or "",
                )
                for q in questions
            ],
        )

        con.commit()
    finally:
        con.close()


def write_reports(
    chapters: list[dict[str, Any]],
    knowledge_points: list[dict[str, Any]],
    questions: list[dict[str, Any]],
    anomalies: list[dict[str, Any]],
) -> None:
    """Write structured/reports/anomalies.json and validation_report.md."""
    needs_review = [q for q in questions if q["status"] == "needs_review"]
    answered = sum(1 for q in questions if q["answer"])
    total_dedup = sum(c["dedup_removed_count"] for c in chapters)
    type_counts = Counter(q["question_type"] for q in questions)
    subtype_counts = Counter(q["subtype"] for q in questions if q["subtype"])
    linked_q = sum(1 for q in questions if q["related_kp_ids"])

    anomalies_payload = {
        "summary": {
            "chapter_count": len(chapters),
            "kp_count": len(knowledge_points),
            "question_count": len(questions),
            "answered_count": answered,
            "needs_review_count": len(needs_review),
            "unmatched_answer_count": sum(1 for a in anomalies if a["kind"] == "unmatched_answer"),
            "dedup_removed_count": total_dedup,
            "total_anomaly_entries": len(anomalies),
        },
        "anomalies": anomalies,
    }
    (REPORTS_DIR / "anomalies.json").write_text(
        json.dumps(anomalies_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    lines = [
        "# 药理学结构化题库构建验证报告",
        "",
        "## 总体统计",
        "",
        f"- 章节数：{len(chapters)}",
        f"- 知识点数（`knowledge_points`）：{len(knowledge_points)}",
        f"- 题目总数（`questions`）：{len(questions)}",
        f"- 已匹配答案题目数：{answered} ({(answered / len(questions) * 100) if questions else 0:.2f}%)",
        f"- `needs_review` 题目数：{len(needs_review)}",
        f"- 未匹配答案条目数：{anomalies_payload['summary']['unmatched_answer_count']}",
        f"- 去重移除条目/区块数：{total_dedup}",
        f"- 已关联知识点的题目数：{linked_q} ({(linked_q / len(questions) * 100) if questions else 0:.2f}%)",
        "",
        "## 题型分布",
        "",
        "| 题型 | 标签 | 数量 |",
        "| --- | --- | ---: |",
    ]
    for t in TYPE_ORDER:
        lines.append(f"| `{t}` | {TYPE_LABELS[t]} | {type_counts.get(t, 0)} |")

    lines.extend([
        "",
        "## 单选子题型分布",
        "",
        "| 子题型 | 数量 |",
        "| --- | ---: |",
    ])
    for st in ("A1", "A2", "B"):
        lines.append(f"| `{st}` | {subtype_counts.get(st, 0)} |")

    lines.extend([
        "",
        "## 分章明细",
        "",
        "| 章 | 标题 | 原页码 | 知识点 | 题目数 | 已答 | 待复核 | 去重 |",
        "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for c in chapters:
        lines.append(
            f"| {c['code']} | {c['short_title']} | p.{c['page']} | {c['kp_count']} | "
            f"{c['question_count']} | {c['answered_count']} | {c['needs_review_count']} | {c['dedup_removed_count']} |"
        )

    (REPORTS_DIR / "validation_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def apply_pdf_gap_audit(chapter_data_by_num: dict[int, dict[str, Any]]) -> dict[str, int]:
    """Overlay PDF-verified supplements/errata from structured/reports/pdf_gap_audit.json.

    Keeps chapters/ read-only while making rebuilds 100% repeatable.
    """
    audit_path = REPORTS_DIR / "pdf_gap_audit.json"
    stats = {"added": 0, "filled": 0, "fixed": 0, "skipped_dup": 0}
    if not audit_path.exists():
        return stats

    payload = json.loads(audit_path.read_text(encoding="utf-8"))
    items = payload.get("items") or []
    touched_chapters: set[int] = set()

    for it in items:
        action = it.get("action")
        ch_num = it.get("chapter_num")
        if ch_num not in chapter_data_by_num or action == "no_gap_in_pdf":
            continue
        data = chapter_data_by_num[ch_num]
        ch = data["chapter"]
        qs = data["questions"]

        if action in ("fill_answer", "fix_question"):
            target_id = it.get("target_id")
            target_q = next((q for q in qs if q["id"] == target_id), None)
            if target_q is None:
                continue
            if action == "fill_answer":
                if it.get("answer"):
                    target_q["answer"] = it["answer"]
                if it.get("explanation") is not None:
                    target_q["explanation"] = it["explanation"]
                target_q["anomalies"] = [
                    a for a in target_q["anomalies"] if a != "missing_answer"
                ]
                target_q["status"] = "needs_review" if target_q["anomalies"] else "ok"
                stats["filled"] += 1
            else:
                if it.get("stem"):
                    target_q["stem"] = it["stem"]
                if it.get("options"):
                    target_q["options"] = it["options"]
                if it.get("shared_options") is not None:
                    target_q["shared_options"] = it["shared_options"]
                if it.get("answer"):
                    target_q["answer"] = it["answer"]
                if it.get("explanation") is not None:
                    target_q["explanation"] = it["explanation"]
                target_q["anomalies"] = [
                    a for a in target_q["anomalies"]
                    if not a.startswith("incomplete_options") and a != "missing_answer"
                ]
                target_q["status"] = "needs_review" if target_q["anomalies"] else "ok"
                stats["fixed"] += 1
            touched_chapters.add(ch_num)

        elif action == "add_question":
            qtype = it["question_type"]
            stem = it["stem"]
            opts = it.get("options")
            # Deduplicate against already-parsed questions (including by stem+options)
            cand_key = question_dedup_key({"stem": stem, "options": opts or {}}, qtype)
            exists = any(
                q["question_type"] == qtype
                and question_dedup_key(q, qtype) == cand_key
                for q in qs
            )
            if exists:
                stats["skipped_dup"] += 1
                continue
            # Also skip if exact same printed duplicate (e.g. ch41 Q14 identical to Q10)
            note = (it.get("notes") or "").lower()
            if "identical to q" in note and any(
                q["question_type"] == qtype and stem_dedup_key(q["stem"]) == stem_dedup_key(stem)
                for q in qs
            ):
                stats["skipped_dup"] += 1
                continue
            # If same (qtype, number, stem) already exists but is truncated (e.g. ch03 #27),
            # upgrade it in place with the complete PDF transcription.
            same_num_q = next(
                (
                    q for q in qs
                    if q["question_type"] == qtype
                    and q.get("number") == it.get("number")
                    and stem_dedup_key(q["stem"]) == stem_dedup_key(stem)
                ),
                None,
            )
            if same_num_q is not None:
                if opts:
                    same_num_q["options"] = opts
                if it.get("shared_options") is not None:
                    same_num_q["shared_options"] = it["shared_options"]
                if it.get("answer"):
                    same_num_q["answer"] = it["answer"]
                if it.get("explanation") is not None:
                    same_num_q["explanation"] = it["explanation"]
                same_num_q["anomalies"] = [
                    a for a in same_num_q["anomalies"]
                    if not a.startswith("incomplete_options") and a != "missing_answer"
                ]
                same_num_q["status"] = "needs_review" if same_num_q["anomalies"] else "ok"
                stats["fixed"] += 1
                touched_chapters.add(ch_num)
                continue
            # Assign next unique sequential ID for this (chapter, qtype)
            prefix = f"ch{ch_num:02d}-{TYPE_SHORT_CODES[qtype]}-"
            existing_nums = [
                int(q["id"].split("-")[-1])
                for q in qs
                if q["id"].startswith(prefix)
            ]
            next_idx = (max(existing_nums) + 1) if existing_nums else 1
            qid = f"{prefix}{next_idx:03d}"
            new_q = {
                "id": qid,
                "chapter_num": ch_num,
                "chapter_title": ch["title"],
                "question_type": qtype,
                "question_type_label": TYPE_LABELS[qtype],
                "subtype": it.get("subtype"),
                "number": it.get("number"),
                "stem": stem,
                "options": opts,
                "shared_options": it.get("shared_options"),
                "answer": it.get("answer"),
                "explanation": it.get("explanation"),
                "related_kp_ids": [],
                "source_file": f"pdf:p.{it.get('book_page')}",
                "source_lines": [0, 0],
                "answer_source_lines": None,
                "status": "ok" if it.get("answer") else "needs_review",
                "anomalies": [] if it.get("answer") else ["missing_answer"],
            }
            qs.append(new_q)
            stats["added"] += 1
            touched_chapters.add(ch_num)

    # Recompute KP links, anomalies, and chapter stats for touched chapters
    for ch_num in sorted(touched_chapters):
        data = chapter_data_by_num[ch_num]
        ch = data["chapter"]
        qs = data["questions"]
        kps = data["knowledge_points"]
        link_questions_to_kps(qs, kps)

        # Keep remaining genuine needs_review & truly unmatched answers
        existing_q_nums_by_type = {
            (q["question_type"], q["number"]) for q in qs if q.get("number") is not None
        }
        new_anomalies: list[dict[str, Any]] = []
        for q in qs:
            if q["status"] == "needs_review":
                new_anomalies.append({
                    "kind": "question_needs_review",
                    "chapter_num": ch_num,
                    "chapter_title": ch["title"],
                    "question_id": q["id"],
                    "question_type": q["question_type"],
                    "number": q["number"],
                    "source_file": q["source_file"],
                    "source_lines": q["source_lines"],
                    "issues": q["anomalies"],
                    "stem_preview": q["stem"][:80],
                })
        for a in data["anomalies"]:
            if a["kind"] == "unmatched_answer":
                if (a["question_type"], a["number"]) not in existing_q_nums_by_type:
                    new_anomalies.append(a)
        data["anomalies"] = new_anomalies

        type_counts = Counter(q["question_type"] for q in qs)
        ch["question_count"] = len(qs)
        ch["answered_count"] = sum(1 for q in qs if q["answer"])
        ch["needs_review_count"] = sum(1 for q in qs if q["status"] == "needs_review")
        ch["question_type_counts"] = {
            t: type_counts.get(t, 0) for t in TYPE_ORDER if type_counts.get(t, 0) > 0
        }
        patch_note = "patched from structured/reports/pdf_gap_audit.json"
        ch["notes"] = f"{ch['notes']}; {patch_note}" if ch.get("notes") else patch_note

    return stats


def main() -> None:
    STRUCTURED_DIR.mkdir(parents=True, exist_ok=True)
    BY_CHAPTER_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    readme_meta = parse_readme_metadata()
    chapter_files = sorted(
        p for p in CHAPTERS_DIR.glob("[0-9]*.md")
        if re.match(r"^\d{2}_", p.name)
    )

    chapter_data_by_num: dict[int, dict[str, Any]] = {}
    for fpath in chapter_files:
        data = parse_chapter(fpath, readme_meta)
        chapter_data_by_num[data["chapter"]["chapter_num"]] = data

    pdf_stats = apply_pdf_gap_audit(chapter_data_by_num)

    all_chapters: list[dict[str, Any]] = []
    all_kps: list[dict[str, Any]] = []
    all_questions: list[dict[str, Any]] = []
    all_anomalies: list[dict[str, Any]] = []

    for ch_num in sorted(chapter_data_by_num):
        data = chapter_data_by_num[ch_num]
        ch = data["chapter"]
        all_chapters.append(ch)
        all_kps.extend(data["knowledge_points"])
        all_questions.extend(data["questions"])
        all_anomalies.extend(data["anomalies"])

        # Write per-chapter JSON
        (BY_CHAPTER_DIR / f"{ch['code']}.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # Write chapters.json
    (STRUCTURED_DIR / "chapters.json").write_text(
        json.dumps(all_chapters, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # Write knowledge_points.jsonl
    with (STRUCTURED_DIR / "knowledge_points.jsonl").open("w", encoding="utf-8") as fh:
        for kp in all_kps:
            fh.write(json.dumps(kp, ensure_ascii=False) + "\n")

    # Write questions.jsonl
    with (STRUCTURED_DIR / "questions.jsonl").open("w", encoding="utf-8") as fh:
        for q in all_questions:
            fh.write(json.dumps(q, ensure_ascii=False) + "\n")

    # Build SQLite DB + FTS5
    build_sqlite_db(all_chapters, all_kps, all_questions)

    # Write reports
    write_reports(all_chapters, all_kps, all_questions, all_anomalies)

    answered = sum(1 for q in all_questions if q["answer"])
    needs_review = sum(1 for q in all_questions if q["status"] == "needs_review")
    unmatched = sum(1 for a in all_anomalies if a["kind"] == "unmatched_answer")
    dedup = sum(c["dedup_removed_count"] for c in all_chapters)
    print(
        f"Built bank: {len(all_chapters)} chapters, {len(all_kps)} KPs, "
        f"{len(all_questions)} questions ({answered} answered, {needs_review} needs_review, "
        f"{unmatched} unmatched_answers, {dedup} dedup_removed) | "
        f"PDF patch: added={pdf_stats['added']}, filled={pdf_stats['filled']}, "
        f"fixed={pdf_stats['fixed']}, skipped_dup={pdf_stats['skipped_dup']}"
    )


if __name__ == "__main__":
    main()
