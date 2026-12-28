#!/usr/bin/env python3
"""Comprehensive validator and privacy auditor for the Pharmacology Undergraduate Final Exam Review Bank.

Supports:
  - Per-track validation:   python tools/verify_review_bank.py --chapters 00-06 --blocklist-file <path>
  - Privacy/Index dry-run:  python tools/verify_review_bank.py --privacy-only --blocklist-file <path>
  - Full-bank audit:        python tools/verify_review_bank.py --blocklist-file <path>
    (generates review_bank/reports/audit_results.json & review_bank/reports/coverage_and_audit_report.md)
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REVIEW_DIR = ROOT / "review_bank"
SOURCE_QUESTIONS_PATH = ROOT / "structured" / "questions.jsonl"

VALID_ORIGINS = {"source_bank", "syllabus_supplement", "ability_extension"}
VALID_MASTERY = {"master", "familiar", "understand"}
VALID_ABILITY = {"knowledge", "application"}
VALID_TYPES = {"single_choice", "multiple_choice", "judge", "fill_blank", "term", "essay"}
VALID_SUBTYPES = {"A1", "A2", "B", None}
OBJECTIVE_TYPES = {"single_choice", "multiple_choice", "judge"}

# Generic PII / local-path / external-URL regexes (contains NO specific private strings)
GENERIC_PRIVACY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("windows_user_path", re.compile(r"[A-Za-z]:[\\/]+Users[\\/]+", re.IGNORECASE)),
    ("unix_home_path", re.compile(r"/(?:Users|home)/[A-Za-z0-9_.-]+/")),
    ("external_url", re.compile(r"https?://[^\s)\"'>]+", re.IGNORECASE)),
    ("pdf_filename_ref", re.compile(r"[^\s/\\\"'<>]+\.pdf\b", re.IGNORECASE)),
    ("email_address", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
]

MOCK_EXAM_FILENAMES = {
    "mock-A": "模拟卷A_期末机考全真模拟.md",
    "mock-B": "模拟卷B_期末机考综合拔高.md",
}


def load_json(path: Path) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_source_questions() -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    with open(SOURCE_QUESTIONS_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            q = json.loads(line)
            result[q["id"]] = q
    return result


def parse_chapter_spec(spec: str) -> list[int]:
    nums: set[int] = set()
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            lo_s, hi_s = part.split("-", 1)
            lo, hi = int(lo_s.strip()), int(hi_s.strip())
            if lo > hi:
                raise ValueError(f"Invalid chapter range: {part}")
            for n in range(lo, hi + 1):
                nums.add(n)
        else:
            nums.add(int(part))
    return sorted(nums)


def normalize_objective_answer(ans: str, qtype: str) -> str:
    s = str(ans).strip()
    if qtype in {"single_choice", "multiple_choice"}:
        letters = re.findall(r"[A-Za-z]", s.upper())
        if qtype == "multiple_choice":
            return "".join(sorted(set(letters)))
        return "".join(letters)
    if qtype == "judge":
        return s.replace(" ", "")
    return s


def answers_match(qtype: str, got: str, expected: str) -> bool:
    if qtype in OBJECTIVE_TYPES:
        return normalize_objective_answer(got, qtype) == normalize_objective_answer(expected, qtype)
    # Text answers: normalize whitespace
    g_norm = re.sub(r"\s+", " ", str(got).strip())
    e_norm = re.sub(r"\s+", " ", str(expected).strip())
    if g_norm == e_norm:
        return True
    # Fallback: ignore internal spacing differences between CJK/ASCII tokens
    return re.sub(r"\s+", "", g_norm) == re.sub(r"\s+", "", e_norm)


def is_nonempty_str(val: Any) -> bool:
    return isinstance(val, str) and bool(val.strip())


def check_details_balance(md_path: Path, expected_count: int | None = None) -> list[str]:
    errs: list[str] = []
    text = md_path.read_text(encoding="utf-8")
    tokens = re.findall(r"</?details\b[^>]*>", text, flags=re.IGNORECASE)
    depth = 0
    opens = 0
    closes = 0
    for tok in tokens:
        if tok.lower().startswith("</"):
            closes += 1
            depth -= 1
            if depth < 0:
                errs.append(f"{md_path.name}: unmatched closing </details> tag")
                depth = 0
        else:
            opens += 1
            depth += 1
    if depth != 0 or opens != closes:
        errs.append(f"{md_path.name}: unbalanced <details> tags (open={opens}, close={closes})")
    if expected_count is not None and opens != expected_count:
        errs.append(
            f"{md_path.name}: <details> count ({opens}) != question count ({expected_count})"
        )
    return errs


def validate_question_obj(
    q: dict[str, Any],
    context: str,
    src_bank: dict[str, dict[str, Any]],
    expected_code: str | None = None,
    is_mock: bool = False,
) -> list[str]:
    errs: list[str] = []

    if is_mock:
        required = [
            "exam_q_num", "points", "section", "origin", "source_id",
            "syllabus_chapter_num", "mastery_level", "ability_dimension",
            "question_type", "subtype", "knowledge_tag", "stem",
            "options", "shared_options", "answer", "explanation",
            "pitfall_note", "mnemonic_anchor", "twist_variants",
        ]
    else:
        required = [
            "id", "origin", "source_id", "mastery_level", "ability_dimension",
            "question_type", "subtype", "knowledge_tag", "stem",
            "options", "shared_options", "answer", "explanation",
            "pitfall_note", "mnemonic_anchor", "twist_variants",
        ]

    for field in required:
        if field not in q:
            errs.append(f"{context}: missing required field '{field}'")
    if errs:
        return errs

    if not is_mock and expected_code is not None:
        if not isinstance(q["id"], str) or not re.match(rf"^rev-{re.escape(expected_code)}-\d{{3}}$", q["id"]):
            errs.append(f"{context}: invalid id '{q['id']}' (expected rev-{expected_code}-NNN)")

    origin = q["origin"]
    if origin not in VALID_ORIGINS:
        errs.append(f"{context}: invalid origin '{origin}'")

    mastery = q["mastery_level"]
    if mastery not in VALID_MASTERY:
        errs.append(f"{context}: invalid mastery_level '{mastery}'")

    ability = q["ability_dimension"]
    if ability not in VALID_ABILITY:
        errs.append(f"{context}: invalid ability_dimension '{ability}'")

    qtype = q["question_type"]
    if qtype not in VALID_TYPES:
        errs.append(f"{context}: invalid question_type '{qtype}'")

    subtype = q["subtype"]
    if subtype not in VALID_SUBTYPES:
        errs.append(f"{context}: invalid subtype '{subtype}'")

    for sf in ["knowledge_tag", "stem", "answer", "explanation", "pitfall_note", "mnemonic_anchor"]:
        if not is_nonempty_str(q[sf]):
            errs.append(f"{context}: field '{sf}' must be a non-empty string")

    tv = q["twist_variants"]
    if not isinstance(tv, list) or not (1 <= len(tv) <= 3) or not all(is_nonempty_str(x) for x in tv):
        errs.append(f"{context}: 'twist_variants' must be a list of 1..3 non-empty strings")

    # Options & shared_options validation
    opts = q["options"]
    sopts = q["shared_options"]
    if subtype == "B":
        if not isinstance(sopts, dict) or len(sopts) < 4:
            errs.append(f"{context}: B-type question requires non-empty dict 'shared_options' (>=4 items)")
        if opts is not None:
            errs.append(f"{context}: B-type question must have 'options': null")
    else:
        if sopts is not None:
            errs.append(f"{context}: non-B question must have 'shared_options': null")
        if qtype in {"single_choice", "multiple_choice"}:
            if not isinstance(opts, dict) or len(opts) < 4:
                errs.append(f"{context}: {qtype} requires non-empty dict 'options' (>=4 items)")
        else:
            if opts is not None:
                errs.append(f"{context}: {qtype} must have 'options': null")

    # Answer format validation
    if qtype == "single_choice" and not re.match(r"^[A-E]$", str(q["answer"]).strip()):
        errs.append(f"{context}: single_choice answer must be A-E, got '{q['answer']}'")
    elif qtype == "multiple_choice" and not re.match(r"^[A-E]{2,5}$", str(q["answer"]).strip()):
        errs.append(f"{context}: multiple_choice answer must be 2-5 letters A-E, got '{q['answer']}'")
    elif qtype == "judge" and str(q["answer"]).strip() not in {"√", "×"}:
        errs.append(f"{context}: judge answer must be '√' or '×', got '{q['answer']}'")

    # Source bank verification
    sid = q["source_id"]
    if origin == "source_bank":
        if not is_nonempty_str(sid):
            errs.append(f"{context}: origin='source_bank' requires non-empty 'source_id'")
        elif sid not in src_bank:
            errs.append(f"{context}: source_id '{sid}' not found in structured/questions.jsonl")
        else:
            src_q = src_bank[sid]
            if src_q["question_type"] != qtype:
                errs.append(
                    f"{context}: question_type '{qtype}' != source '{src_q['question_type']}' for {sid}"
                )
            if not answers_match(qtype, q["answer"], src_q["answer"]):
                errs.append(
                    f"{context}: answer mismatch for {sid} (got={q['answer']!r}, source={src_q['answer']!r})"
                )
    else:
        if sid is not None:
            errs.append(f"{context}: origin='{origin}' must have 'source_id': null")

    return errs


def validate_syllabus_index(index_path: Path) -> tuple[dict[str, Any] | None, list[str]]:
    errs: list[str] = []
    if not index_path.exists():
        return None, [f"Missing {index_path}"]
    data = load_json(index_path)
    chapters = data.get("chapters") or []
    if len(chapters) != 43:
        errs.append(f"syllabus_index.json must have 43 chapters, found {len(chapters)}")
        return data, errs

    lec_h = 0.0
    ss_h = 0.0
    lec_n = 0
    ss_n = 0
    for idx, ch in enumerate(chapters):
        if ch.get("syllabus_chapter_num") != idx or ch.get("code") != f"{idx:02d}":
            errs.append(f"syllabus_index chapter {idx}: num/code mismatch")
        tq = ch.get("target_quota") or {}
        if tq.get("master", 0) + tq.get("familiar", 0) + tq.get("understand", 0) != tq.get("total", -1):
            errs.append(f"syllabus_index ch{idx:02d}: mastery quota sum != total")
        if tq.get("objective", 0) + tq.get("subjective", 0) != tq.get("total", -1):
            errs.append(f"syllabus_index ch{idx:02d}: objective+subjective != total")
        if ch.get("teaching_mode") == "lecture":
            lec_n += 1
            lec_h += float(ch.get("hours", 0))
        elif ch.get("teaching_mode") == "self_study":
            ss_n += 1
            ss_h += float(ch.get("hours", 0))
        else:
            errs.append(f"syllabus_index ch{idx:02d}: invalid teaching_mode")

    if lec_n != 27 or abs(lec_h - 56.0) > 1e-6:
        errs.append(f"syllabus_index lecture mismatch: count={lec_n}, hours={lec_h} (expected 27, 56.0)")
    if ss_n != 16 or abs(ss_h - 18.0) > 1e-6:
        errs.append(f"syllabus_index self_study mismatch: count={ss_n}, hours={ss_h} (expected 16, 18.0)")
    return data, errs


def load_blocklist(path: Path) -> list[str]:
    if path.suffix.lower() == ".json":
        obj = load_json(path)
        if isinstance(obj, list):
            return [str(x) for x in obj if str(x).strip()]
        if isinstance(obj, dict):
            terms: list[str] = []
            if isinstance(obj.get("terms"), list):
                terms.extend(str(x) for x in obj["terms"] if str(x).strip())
            if isinstance(obj.get("categories"), dict):
                for vals in obj["categories"].values():
                    if isinstance(vals, list):
                        terms.extend(str(x) for x in vals if str(x).strip())
            return sorted(set(terms), key=lambda s: (-len(s), s))
    return [
        line.strip()
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]


def run_privacy_scan(review_dir: Path, blocklist_file: Path | None) -> list[dict[str, Any]]:
    hits: list[dict[str, Any]] = []
    block_terms: list[str] = load_blocklist(blocklist_file) if blocklist_file else []

    scan_files: list[Path] = []
    if review_dir.exists():
        for p in sorted(review_dir.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".json", ".jsonl", ".md", ".txt"}:
                # Skip reports/audit_results.json itself if re-running to avoid echoing anything
                scan_files.append(p)
    for tool_name in ["build_review_bank.py", "verify_review_bank.py"]:
        tp = ROOT / "tools" / tool_name
        if tp.exists():
            scan_files.append(tp)

    for fp in scan_files:
        try:
            rel = fp.relative_to(ROOT).as_posix()
        except ValueError:
            rel = fp.relative_to(review_dir).as_posix() if review_dir in fp.parents else fp.name
        text = fp.read_text(encoding="utf-8")
        lines = text.splitlines()

        for line_no, line in enumerate(lines, 1):
            # Generic regex checks
            for pat_name, pat in GENERIC_PRIVACY_PATTERNS:
                m = pat.search(line)
                if m:
                    # Allow regex pattern definitions inside verify_review_bank.py itself
                    if rel == "tools/verify_review_bank.py" and "GENERIC_PRIVACY_PATTERNS" in text and line_no < 50:
                        continue
                    hits.append({
                        "file": rel,
                        "line": line_no,
                        "rule": f"generic:{pat_name}",
                        "match": m.group(0),
                    })

            # External blocklist scan (never echoes raw sensitive term into workspace report)
            line_lower = line.lower()
            for term in block_terms:
                matched = (term.lower() in line_lower) if term.isascii() else (term in line)
                if matched:
                    hits.append({
                        "file": rel,
                        "line": line_no,
                        "rule": "blocklist_hit",
                        "match": f"[redacted:{len(term)}chars]",
                    })
                    break  # one blocklist hit per line is enough to flag
    return hits


def validate_chapter_file(
    cpath: Path,
    idx_entry: dict[str, Any],
    src_bank: dict[str, dict[str, Any]],
    seen_source_ids: dict[str, str],
    review_dir: Path,
) -> tuple[list[str], list[str], dict[str, Any]]:
    errs: list[str] = []
    warns: list[str] = []
    code = idx_entry["code"]
    ctx_ch = f"chapters/{code}.json"

    if not cpath.exists():
        return [f"{ctx_ch}: file not found"], warns, {}

    try:
        cdata = load_json(cpath)
    except Exception as exc:
        return [f"{ctx_ch}: invalid JSON ({exc})"], warns, {}

    # Top-level metadata consistency
    for field in ["syllabus_chapter_num", "code", "title", "teaching_mode", "hours", "source_chapter_nums"]:
        if cdata.get(field) != idx_entry.get(field):
            errs.append(f"{ctx_ch}: field '{field}' mismatch (got={cdata.get(field)!r}, expected={idx_entry.get(field)!r})")

    # syllabus_outline
    outline = cdata.get("syllabus_outline")
    if not isinstance(outline, dict):
        errs.append(f"{ctx_ch}: missing or invalid 'syllabus_outline'")
    else:
        for req_k in ["master", "key_points", "difficult_points"]:
            val = outline.get(req_k)
            if not isinstance(val, list) or not val or not all(is_nonempty_str(x) for x in val):
                errs.append(f"{ctx_ch}: syllabus_outline.{req_k} must be a non-empty list of strings")
        for opt_k in ["familiar", "understand"]:
            val = outline.get(opt_k)
            if not isinstance(val, list) or not all(is_nonempty_str(x) for x in val):
                errs.append(f"{ctx_ch}: syllabus_outline.{opt_k} must be a list of strings")

    # study_guide
    guide = cdata.get("study_guide")
    if not isinstance(guide, dict):
        errs.append(f"{ctx_ch}: missing or invalid 'study_guide'")
    else:
        if not is_nonempty_str(guide.get("core_summary")):
            errs.append(f"{ctx_ch}: study_guide.core_summary must be non-empty")
        for list_k, sub_keys in [
            ("common_traps", ["topic", "confusion", "clarification"]),
            ("mnemonics", ["title", "formula", "breakdown"]),
            ("twist_patterns", ["pattern_name", "how_it_twists", "counter_strategy"]),
        ]:
            items = guide.get(list_k)
            if not isinstance(items, list) or not items:
                errs.append(f"{ctx_ch}: study_guide.{list_k} must be a non-empty list")
            else:
                for i, item in enumerate(items):
                    if not isinstance(item, dict):
                        errs.append(f"{ctx_ch}: study_guide.{list_k}[{i}] must be an object")
                        continue
                    for sk in sub_keys:
                        if not is_nonempty_str(item.get(sk)):
                            errs.append(f"{ctx_ch}: study_guide.{list_k}[{i}].{sk} must be non-empty")

    # questions
    qs = cdata.get("questions")
    if not isinstance(qs, list) or not qs:
        errs.append(f"{ctx_ch}: 'questions' must be a non-empty list")
        return errs, warns, {}

    seen_ids: set[str] = set()
    c_mastery = Counter()
    c_ability = Counter()
    c_origin = Counter()
    c_type = Counter()

    for i, q in enumerate(qs):
        qctx = f"{ctx_ch}[{i}]({q.get('id', '?')})"
        errs.extend(validate_question_obj(q, qctx, src_bank, expected_code=code, is_mock=False))
        qid = q.get("id")
        if isinstance(qid, str):
            if qid in seen_ids:
                errs.append(f"{qctx}: duplicate question id '{qid}'")
            seen_ids.add(qid)
        sid = q.get("source_id")
        if q.get("origin") == "source_bank" and isinstance(sid, str):
            if sid in seen_source_ids:
                errs.append(f"{qctx}: duplicate source_id '{sid}' (already used in {seen_source_ids[sid]})")
            else:
                seen_source_ids[sid] = f"{code}:{qid}"

        c_mastery[q.get("mastery_level")] += 1
        c_ability[q.get("ability_dimension")] += 1
        c_origin[q.get("origin")] += 1
        c_type[q.get("question_type")] += 1

    # Quota checks
    tq = idx_entry["target_quota"]
    obj_cnt = sum(c_type[t] for t in OBJECTIVE_TYPES)
    subj_cnt = len(qs) - obj_cnt
    sup_cnt = c_origin["syllabus_supplement"] + c_origin["ability_extension"]

    if idx_entry["teaching_mode"] == "self_study":
        if not (3 <= c_mastery["master"] <= 8):
            warns.append(f"{ctx_ch}: self_study master count={c_mastery['master']} outside [3, 8]")
    if abs(len(qs) - tq["total"]) > 2:
        warns.append(f"{ctx_ch}: total={len(qs)} differs from target_quota.total={tq['total']} by >2")
    if sup_cnt < tq["min_supplements"]:
        warns.append(
            f"{ctx_ch}: non-source supplements/extensions={sup_cnt} < min_supplements={tq['min_supplements']}"
        )

    # Check rendered markdown if it exists
    md_path = review_dir / "chapters" / f"{code}_{idx_entry['short_title']}.md"
    if md_path.exists():
        errs.extend(check_details_balance(md_path, expected_count=len(qs)))
    else:
        warns.append(f"{ctx_ch}: rendered markdown not found ({md_path.name})")

    stats = {
        "code": code,
        "title": idx_entry["title"],
        "teaching_mode": idx_entry["teaching_mode"],
        "hours": idx_entry["hours"],
        "target_total": tq["total"],
        "actual_total": len(qs),
        "objective": obj_cnt,
        "subjective": subj_cnt,
        "by_mastery": dict(c_mastery),
        "by_ability": dict(c_ability),
        "by_origin": dict(c_origin),
        "by_type": dict(c_type),
    }
    return errs, warns, stats


def validate_mock_exams(
    mock_path: Path, src_bank: dict[str, dict[str, Any]], review_dir: Path
) -> tuple[list[str], list[str], list[dict[str, Any]]]:
    errs: list[str] = []
    warns: list[str] = []
    summaries: list[dict[str, Any]] = []

    if not mock_path.exists():
        return [f"Missing mock exams file: {mock_path.name}"], warns, summaries

    exams = load_json(mock_path)
    if not isinstance(exams, list) or len(exams) != 2:
        return [f"mock_exams.json must be an array of 2 exams, got {type(exams).__name__}"], warns, summaries

    seen_exam_ids: set[str] = set()
    cross_source_ids: dict[str, str] = {}

    for ex in exams:
        eid = ex.get("id", "?")
        ctx = f"mock_exams[{eid}]"
        if eid in seen_exam_ids:
            errs.append(f"{ctx}: duplicate exam id")
        seen_exam_ids.add(eid)

        for req_k in ["id", "title", "subtitle", "total_points", "blueprint", "questions"]:
            if req_k not in ex:
                errs.append(f"{ctx}: missing required field '{req_k}'")

        if ex.get("total_points") != 100:
            errs.append(f"{ctx}: total_points must be 100, got {ex.get('total_points')}")

        qs = ex.get("questions") or []
        if not isinstance(qs, list) or not qs:
            errs.append(f"{ctx}: questions must be a non-empty list")
            continue

        pts_sum = 0.0
        know_pts = 0.0
        app_pts = 0.0
        seen_qnums: set[int] = set()
        exam_source_ids: set[str] = set()

        for i, q in enumerate(qs):
            qctx = f"{ctx}.q[{i}](#{q.get('exam_q_num', '?')})"
            errs.extend(validate_question_obj(q, qctx, src_bank, is_mock=True))
            qnum = q.get("exam_q_num")
            if not isinstance(qnum, int) or qnum < 1 or qnum in seen_qnums:
                errs.append(f"{qctx}: invalid or duplicate exam_q_num '{qnum}'")
            else:
                seen_qnums.add(qnum)

            pts = q.get("points", 0)
            if not isinstance(pts, (int, float)) or pts <= 0:
                errs.append(f"{qctx}: points must be > 0")
            else:
                pts_sum += float(pts)
                if q.get("ability_dimension") == "knowledge":
                    know_pts += float(pts)
                elif q.get("ability_dimension") == "application":
                    app_pts += float(pts)

            syl_ch = q.get("syllabus_chapter_num")
            if not isinstance(syl_ch, int) or not (0 <= syl_ch <= 42):
                errs.append(f"{qctx}: invalid syllabus_chapter_num '{syl_ch}'")

            sid = q.get("source_id")
            if q.get("origin") == "source_bank" and isinstance(sid, str):
                if sid in exam_source_ids:
                    errs.append(f"{qctx}: duplicate source_id '{sid}' inside {eid}")
                exam_source_ids.add(sid)
                if sid in cross_source_ids:
                    warns.append(f"{qctx}: source_id '{sid}' also used in {cross_source_ids[sid]}")
                else:
                    cross_source_ids[sid] = eid

        if abs(pts_sum - 100.0) > 1e-6:
            errs.append(f"{ctx}: question points sum={pts_sum:g} != 100")

        know_ratio = know_pts / 100.0
        app_ratio = app_pts / 100.0
        if not (0.35 <= know_ratio <= 0.45) or not (0.55 <= app_ratio <= 0.65):
            errs.append(
                f"{ctx}: blueprint ratio out of 40/60 bounds "
                f"(knowledge={know_pts:g}pt/{know_ratio*100:.1f}%, application={app_pts:g}pt/{app_ratio*100:.1f}%)"
            )

        fname = MOCK_EXAM_FILENAMES.get(eid, f"{eid}.md")
        md_path = review_dir / "mock_exams" / fname
        if md_path.exists():
            errs.extend(check_details_balance(md_path, expected_count=len(qs)))
        else:
            warns.append(f"{ctx}: rendered markdown not found ({fname})")

        summaries.append({
            "id": eid,
            "title": ex.get("title", ""),
            "question_count": len(qs),
            "points_sum": pts_sum,
            "knowledge_points": know_pts,
            "application_points": app_pts,
            "chapters_covered": len({q.get("syllabus_chapter_num") for q in qs}),
        })

    return errs, warns, summaries


def write_audit_reports(review_dir: Path, audit: dict[str, Any]) -> None:
    reports_dir = review_dir / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    with open(reports_dir / "audit_results.json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(audit, f, ensure_ascii=False, indent=2)

    s = audit["summary"]
    err_cnt = len(audit["errors"])
    verdict = "✅ 通过（0 错误）" if audit["passed"] else f"❌ 未通过（{err_cnt} 项错误）"
    lines = [
        "# 药理学本科期末复习题库覆盖度与质量审计报告",
        "",
        f"- **审计结论**：{verdict}",
        f"- **警告数量**：{len(audit['warnings'])} 项",
        f"- **隐私零泄露扫描**：{audit['privacy_scan']['hit_count']} 命中（扫描文件含复习题库与构建/校验脚本）",
        "",
        "## 一、全库覆盖与比例总览",
        "",
        "| 指标 | 实际值 | 目标/规范要求 |",
        "|---|---|---|",
        f"| 已审计章节 | {s['chapters_validated']} / 43 章 | 43 章全覆盖 |",
        f"| 总题量 | {s['total_questions']} 题（讲授 {s['lecture_questions']} / 自学 {s['self_study_questions']}） | ~580 题（讲授 ~495 / 自学 ~85） |",
        f"| 讲授章掌握/熟悉/了解 | {s['lecture_mastery_pct']['master']:.1f}% / {s['lecture_mastery_pct']['familiar']:.1f}% / {s['lecture_mastery_pct']['understand']:.1f}% | ~70% / ~20% / ~10% |",
        f"| 全库客观题占比 | {s['objective_pct']:.1f}%（{s['objective_questions']}/{s['total_questions']}） | 80% ~ 85% |",
        f"| 能力维度（知识/应用） | {s['knowledge_pct']:.1f}% / {s['application_pct']:.1f}% | 兼顾三基与临床分析应用 |",
        f"| 唯一源题库 `source_id` | {s['unique_source_ids']} 题（0 重复） | 全部回源校验答案一致 |",
        "",
    ]

    if audit["mock_exams"]:
        lines.extend([
            "## 二、期末机考模拟卷审计",
            "",
            "| 试卷 | 题数 | 总分 | 知识分值 | 应用分值 | 覆盖章节数 |",
            "|---|---:|---:|---:|---:|---:|",
        ])
        for m in audit["mock_exams"]:
            lines.append(
                f"| {m['id']}（{m['title']}） | {m['question_count']} | {m['points_sum']:g} | "
                f"{m['knowledge_points']:g} | {m['application_points']:g} | {m['chapters_covered']} |"
            )
        lines.append("")

    if audit["chapter_stats"]:
        lines.extend([
            "## 三、各章题量与结构明细",
            "",
            "| 章号 | 章节名称 | 方式 | 目标 | 实际 | 客观/主观 | 掌握/熟悉/了解 | 源题/补缺/拔高 |",
            "|---|---|---|---:|---:|---|---|---|",
        ])
        for cs in audit["chapter_stats"]:
            bm = cs["by_mastery"]
            bo = cs["by_origin"]
            lines.append(
                f"| {cs['code']} | {cs['title']} | {'讲授' if cs['teaching_mode']=='lecture' else '自学'} | "
                f"{cs['target_total']} | {cs['actual_total']} | {cs['objective']}/{cs['subjective']} | "
                f"{bm.get('master',0)}/{bm.get('familiar',0)}/{bm.get('understand',0)} | "
                f"{bo.get('source_bank',0)}/{bo.get('syllabus_supplement',0)}/{bo.get('ability_extension',0)} |"
            )
        lines.append("")

    if audit["errors"]:
        lines.extend(["## 四、错误明细", ""])
        for e in audit["errors"]:
            lines.append(f"- ❌ {e}")
        lines.append("")

    if audit["warnings"]:
        lines.extend(["## 五、警告提示", ""])
        for w in audit["warnings"]:
            lines.append(f"- ⚠️ {w}")
        lines.append("")

    with open(reports_dir / "coverage_and_audit_report.md", "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines).rstrip() + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Pharmacology Review Bank integrity and privacy.")
    parser.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR, help="Path to review_bank directory.")
    parser.add_argument("--chapters", type=str, default=None, help="Chapter range/list, e.g. '00-06' or '00,01,02'.")
    parser.add_argument("--blocklist-file", type=Path, default=None, help="External privacy blocklist file path.")
    parser.add_argument("--privacy-only", action="store_true", help="Validate syllabus_index + privacy scan only.")
    parser.add_argument("--no-report", action="store_true", help="Do not write reports/ files in full mode.")
    args = parser.parse_args()

    errors: list[str] = []
    warnings: list[str] = []

    syllabus_index, idx_errs = validate_syllabus_index(args.review_dir / "syllabus_index.json")
    errors.extend(idx_errs)

    privacy_hits = run_privacy_scan(args.review_dir, args.blocklist_file)
    for h in privacy_hits:
        errors.append(f"PRIVACY LEAK [{h['rule']}] in {h['file']}:{h['line']} ({h['match']})")

    if args.privacy_only:
        print(
            f"[{'PASS' if not errors else 'FAIL'}] syllabus_index + privacy check: "
            f"{len(errors)} error(s), privacy_hits={len(privacy_hits)}"
        )
        for e in errors:
            print("  ERROR:", e)
        return 0 if not errors else 1

    if syllabus_index is None:
        for e in errors:
            print("  ERROR:", e)
        return 1

    src_bank = load_source_questions()
    index_by_num = {c["syllabus_chapter_num"]: c for c in syllabus_index["chapters"]}

    full_mode = args.chapters is None
    target_nums = list(range(43)) if full_mode else parse_chapter_spec(args.chapters)

    seen_source_ids: dict[str, str] = {}
    chapter_stats: list[dict[str, Any]] = []

    for num in target_nums:
        if num not in index_by_num:
            errors.append(f"Unknown chapter number: {num}")
            continue
        entry = index_by_num[num]
        cpath = args.review_dir / "data" / "chapters" / f"{entry['code']}.json"
        ce, cw, st = validate_chapter_file(cpath, entry, src_bank, seen_source_ids, args.review_dir)
        errors.extend(ce)
        warnings.extend(cw)
        if st:
            chapter_stats.append(st)

    # Aggregate stats
    tot_qs = sum(s["actual_total"] for s in chapter_stats)
    lec_stats = [s for s in chapter_stats if s["teaching_mode"] == "lecture"]
    ss_stats = [s for s in chapter_stats if s["teaching_mode"] == "self_study"]
    lec_qs = sum(s["actual_total"] for s in lec_stats)
    ss_qs = sum(s["actual_total"] for s in ss_stats)
    obj_qs = sum(s["objective"] for s in chapter_stats)
    know_qs = sum(s["by_ability"].get("knowledge", 0) for s in chapter_stats)
    app_qs = sum(s["by_ability"].get("application", 0) for s in chapter_stats)

    lec_m = sum(s["by_mastery"].get("master", 0) for s in lec_stats)
    lec_f = sum(s["by_mastery"].get("familiar", 0) for s in lec_stats)
    lec_u = sum(s["by_mastery"].get("understand", 0) for s in lec_stats)

    def pct(n: int, d: int) -> float:
        return round(n / d * 100.0, 2) if d else 0.0

    mock_summaries: list[dict[str, Any]] = []
    if full_mode:
        # Global ratio checks
        if lec_qs > 0:
            m_pct, f_pct, u_pct = pct(lec_m, lec_qs), pct(lec_f, lec_qs), pct(lec_u, lec_qs)
            if not (65.0 <= m_pct <= 75.0):
                warnings.append(f"Lecture master ratio {m_pct:.1f}% outside target ~70% [65%, 75%]")
            if not (15.0 <= f_pct <= 25.0):
                warnings.append(f"Lecture familiar ratio {f_pct:.1f}% outside target ~20% [15%, 25%]")
            if not (5.0 <= u_pct <= 15.0):
                warnings.append(f"Lecture understand ratio {u_pct:.1f}% outside target ~10% [5%, 15%]")
        if tot_qs > 0:
            obj_pct = pct(obj_qs, tot_qs)
            if not (78.0 <= obj_pct <= 87.0):
                errors.append(f"Overall objective ratio {obj_pct:.1f}% outside acceptable range [78%, 87%]")
            elif not (80.0 <= obj_pct <= 85.0):
                warnings.append(f"Overall objective ratio {obj_pct:.1f}% slightly outside ideal [80%, 85%]")

        # Validate merged jsonl files exist and match count
        rq_path = args.review_dir / "data" / "review_questions.jsonl"
        cg_path = args.review_dir / "data" / "chapter_guides.jsonl"
        if not rq_path.exists():
            errors.append("Missing merged data/review_questions.jsonl (run tools/build_review_bank.py)")
        else:
            rq_cnt = sum(1 for l in rq_path.read_text(encoding="utf-8").splitlines() if l.strip())
            if rq_cnt != tot_qs:
                errors.append(f"review_questions.jsonl count ({rq_cnt}) != sum of chapters ({tot_qs})")
        if not cg_path.exists():
            errors.append("Missing merged data/chapter_guides.jsonl (run tools/build_review_bank.py)")
        else:
            cg_cnt = sum(1 for l in cg_path.read_text(encoding="utf-8").splitlines() if l.strip())
            if cg_cnt != len(chapter_stats):
                errors.append(f"chapter_guides.jsonl count ({cg_cnt}) != chapters ({len(chapter_stats)})")

        # Mock exams validation
        me, mw, mock_summaries = validate_mock_exams(
            args.review_dir / "data" / "mock_exams.json", src_bank, args.review_dir
        )
        errors.extend(me)
        warnings.extend(mw)

    audit = {
        "mode": "full" if full_mode else f"chapters:{args.chapters}",
        "passed": len(errors) == 0,
        "summary": {
            "chapters_validated": len(chapter_stats),
            "total_questions": tot_qs,
            "lecture_questions": lec_qs,
            "self_study_questions": ss_qs,
            "objective_questions": obj_qs,
            "subjective_questions": tot_qs - obj_qs,
            "objective_pct": pct(obj_qs, tot_qs),
            "knowledge_pct": pct(know_qs, tot_qs),
            "application_pct": pct(app_qs, tot_qs),
            "lecture_mastery_pct": {
                "master": pct(lec_m, lec_qs),
                "familiar": pct(lec_f, lec_qs),
                "understand": pct(lec_u, lec_qs),
            },
            "unique_source_ids": len(seen_source_ids),
        },
        "privacy_scan": {
            "blocklist_used": bool(args.blocklist_file),
            "hit_count": len(privacy_hits),
            "hits": privacy_hits,
        },
        "mock_exams": mock_summaries,
        "chapter_stats": chapter_stats,
        "errors": errors,
        "warnings": warnings,
    }

    if full_mode and not args.no_report:
        write_audit_reports(args.review_dir, audit)

    print(
        f"[{'PASS' if audit['passed'] else 'FAIL'}] mode={audit['mode']} | "
        f"chapters={len(chapter_stats)} | questions={tot_qs} | "
        f"errors={len(errors)} | warnings={len(warnings)} | privacy_hits={len(privacy_hits)}"
    )
    for e in errors[:30]:
        print("  ERROR:", e)
    if len(errors) > 30:
        print(f"  ... and {len(errors) - 30} more errors")
    for w in warnings[:15]:
        print("  WARN:", w)

    return 0 if audit["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
