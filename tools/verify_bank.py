#!/usr/bin/env python3
"""Zero-dependency verification script for the structured pharmacology bank."""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent

# Baseline SHA256 hashes of all files under chapters/ before pipeline execution.
BASELINE_CHAPTER_HASHES: dict[str, str] = {
    "01_第一章_绪言.md": "379838e5d0a57d67241cb891e67adaa75f30f30478aa76646c602ec70a880429",
    "02_第二章_药物效应动力学.md": "94778b9c820170302490412bc39ba36921ff3ab8efa93c46de1d0ef64634fc49",
    "03_第三章_药物代谢动力学.md": "69ff2788c887fbb74facb6d6e4949874e9426dc9fefee38b73479f536c4ade79",
    "04_第四章_影响药物效应的因素.md": "666c83f6d4a61a39e2243889055246ddd33e9e0cfc0dfe8980ca35ac229fa153",
    "05_第五章_传出神经系统药理概论.md": "bd69faacbba782b0f976f076d8cfccbcdb3cdac242c4e1c944cc6ee49fecec9d",
    "06_第六章_拟胆碱药和抗胆碱药.md": "5e7a8410b96d2c98526a5645402ec909c79f5d2d29202399c69c59422a620ab8",
    "07_第七章_肾上腺素受体激动药与拮抗药.md": "3da46b434d2936f53f9a6a14d93bec79479fabb7040cfe9fe381b024ff9d0506",
    "08_第八章_中枢神经递质及其受体.md": "30cef6b44a06e41c714762fa988b07fdd9907db4b202104073950d74a6e1b7be",
    "09_第九章_麻醉药.md": "18b12e9586d0ccaa116f289f5d28c52023147eee02e2e0495942f399e44bbf22",
    "10_第十章_镇静催眠药.md": "fe0b28bc7b0304797fca7e2936154e92d203e7285e0075c37658d22fbbf7d294",
    "11_第十一章_抗癫痫药及抗惊厥药.md": "fc3eb1b3c22eae69d7570b55c5d800b33f6fd5506cbc602079ffa0b15bc681ee",
    "12_第十二章_抗精神病药.md": "0251288da3c30cea4877a843b7df1d09883a1a9b289b52f8de14b52abf73c2b9",
    "13_第十三章_镇痛药.md": "023e39d95133ebb49a2c6ff396d82006d217a8357ca2373cc5642e3a50960df3",
    "14_第十四章_解热镇痛抗炎药.md": "94258943d3c2754a30843f14777c3679f85c363cc7dac7fcb2d9e00faa7b59ba",
    "15_第十五章_治疗神经退行性疾病的药物.md": "ff2c4aaa60bb87064110bbe7131ddedfa0a3e1565329f58326ebe52064e65d93",
    "16_第十六章_利尿药与脱水药.md": "c639755e712d910d75542ec599a61347541dd79bed075ff2ef195a8bc77ce977",
    "17_第十七章_抗高血压药.md": "476265f7fec5267b3e0380a1c42921a2437b7b608d7ee1a5eb8d12d667169c68",
    "18_第十八章_调血脂药与抗动脉粥样硬化药.md": "ff18d1e5c0c6aaa4f6d730e534d724cd8e3135cc4881e877f41ab2de081a539e",
    "19_第十九章_抗心绞痛药.md": "98edbe1ec504279203af647adc5bdc0d09ecc780a1bdbdd903ef7daa0466eff2",
    "20_第二十章_抗心律失常药.md": "2662812b25d11c9069f127aaa35717401779c0d8e0651eea129cc77e77e16090",
    "21_第二十一章_治疗充血性心力衰竭的药物.md": "848165b6f346ac24fd13d03dd11862ee2585fa676d0ffba7dbcb351bf32cda02",
    "22_第二十二章_影响自体活性物质的药物.md": "e67e62f10c0f3a9baed55996a4576adbfb7107587ec1dca08821a9b8fca50152",
    "23_第二十三章_肾上腺皮质激素类药物.md": "6347e8f6f80493ad952a0dc1fb117a4f2f269fd2f68b90bc0c8d75526859c46d",
    "24_第二十四章_胰岛素及口服降血糖药.md": "632f31f139dc706cecd2bcb8aebe8ffc27f77376133245e3dccc7fd47f40ada4",
    "25_第二十五章_甲状腺激素及抗甲状腺药.md": "3b52e32c9229d6e628e0ef616129bf7498bafc066cb5b341349671aad0232c22",
    "26_第二十六章_性激素与作用于生殖系统的药物.md": "a576220b7db0c2be4f4c734ec2c272f852b7b4494bc4a9bf9a2a253e48d7d051",
    "27_第二十七章_影响骨代谢及骨质疏松的药物.md": "0368729340cdc6f5cc17fa1f3b5e320457d011a24dbec240ad8c0958fffc31dc",
    "28_第二十八章_影响免疫功能的药物.md": "f1a34effaa94e65b316d706ed123377c4d3b1ae520d245b0fe58c6b96fb79933",
    "29_第二十九章_作用于呼吸系统的药物.md": "213f87f7fecdc219a59d07be64437ab84ff4b3333541384275772620c622edfd",
    "30_第三十章_作用于消化系统的药物.md": "4c25739a2f558f0d87c728f964c034fabe65499cdaaec37b5621c2b14cff56d9",
    "31_第三十一章_作用于血液及造血器官的药物.md": "26d091111109a4632941dfb452f8ccf09e2ba58420306ede1bd03c7cecc5d4be",
    "32_第三十二章_抗菌药物概论.md": "0eafc6b8473f4d5084ad5c588d3375728c5cf61f4c2da19c257bc638aceed71a",
    "33_第三十三章_β-内酰胺类抗生素及其他影响细胞壁合成的抗生素.md": "777677bf53ada13ae3408095eaa70a65c93273b0f51d45d61b678c81e2439c24",
    "34_第三十四章_大环内酯类及林可霉素类抗生素.md": "c69882929de1e822331a0b0260bcfc2ed6e9e0b4757fa24acae55d5ac9ebb2d2",
    "35_第三十五章_氨基糖苷类及多黏菌素类抗生素.md": "4e8e570dcc377cbd1ea15b31d2d7734f43ca72b8ec08c331a3a126ebf43d20d5",
    "36_第三十六章_四环素类及氯霉素.md": "f6661ea752e5abc6c64e824fc6874c828bf28da5bcbca1e770e260e951b70051",
    "37_第三十七章_人工合成抗菌药.md": "f27c103df0ef65511728bd0e105d895a9e4c8c77f259917ea59f10c1102751d2",
    "38_第三十八章_抗结核病药与抗麻风病药.md": "90a304adb7fa7d5eb44c35d45cea0c73b7c35c337ce74f3e80ec2fc6e869c7ff",
    "39_第三十九章_抗真菌药.md": "aee0fdf9247f1a008eeac3af3202f20a79865c97ab4f50eb232bc07d5957ff93",
    "40_第四十章_抗病毒药.md": "c7c4f25e6173a7293483537ccafe66c073736f21761be57304859b63e812a2ae",
    "41_第四十一章_抗寄生虫药物.md": "a55b6349547ddc36e4a75a06184e2a5a0fd16466ac99c4cd119b33d945a4a376",
    "42_第四十二章_抗恶性肿瘤药.md": "6245e713c5a02789d1cc2c1b453e28dd0ee9dcac0c22bfc2fc041c55084879d2",
    "43_第四十三章_常见中毒及其解毒药.md": "43accee76c29a1a819df0128b252136dbfe9889f8bec36fbadbb578c072e335d",
    "README.md": "21d8a821493c2428c566077f34e8058caaae85c9b91b9cdfb335e7815421de2f",
}


class Verifier:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.structured = root / "structured"
        self.chapters_dir = root / "chapters"
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.checks_passed = 0

    def pass_check(self, msg: str) -> None:
        self.checks_passed += 1
        print(f"[PASS] {msg}")

    def fail_check(self, msg: str) -> None:
        self.errors.append(msg)
        print(f"[FAIL] {msg}")

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)
        print(f"[WARN] {msg}")

    def sha256_file(self, path: Path) -> str:
        h = hashlib.sha256()
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
        return h.hexdigest().lower()

    def load_json(self, path: Path) -> Any | None:
        if not path.exists():
            self.fail_check(f"Missing required file: {path.relative_to(self.root)}")
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            self.fail_check(f"Invalid JSON in {path.relative_to(self.root)}: {exc}")
            return None

    def load_jsonl(self, path: Path) -> list[dict[str, Any]] | None:
        if not path.exists():
            self.fail_check(f"Missing required file: {path.relative_to(self.root)}")
            return None
        rows: list[dict[str, Any]] = []
        bad_lines: list[str] = []
        with path.open("r", encoding="utf-8") as f:
            for lineno, raw in enumerate(f, start=1):
                line = raw.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                    if not isinstance(obj, dict):
                        bad_lines.append(f"line {lineno}: expected JSON object, got {type(obj).__name__}")
                        continue
                    rows.append(obj)
                except Exception as exc:
                    bad_lines.append(f"line {lineno}: {exc}")
        if bad_lines:
            sample = "; ".join(bad_lines[:5])
            self.fail_check(f"Invalid JSONL in {path.relative_to(self.root)} ({len(bad_lines)} bad lines): {sample}")
            return None
        self.pass_check(f"Valid JSONL: {path.relative_to(self.root)} ({len(rows)} records)")
        return rows

    def verify_chapters_untouched(self) -> None:
        if not self.chapters_dir.exists():
            self.fail_check("Missing chapters/ directory")
            return
        actual_files = {p.name: p for p in self.chapters_dir.iterdir() if p.is_file()}
        expected_names = set(BASELINE_CHAPTER_HASHES.keys())
        actual_names = set(actual_files.keys())

        missing = sorted(expected_names - actual_names)
        extra = sorted(actual_names - expected_names)
        changed = []
        for name in sorted(expected_names & actual_names):
            digest = self.sha256_file(actual_files[name])
            if digest != BASELINE_CHAPTER_HASHES[name]:
                changed.append(name)

        if missing or extra or changed:
            parts = []
            if missing:
                parts.append(f"missing={missing}")
            if extra:
                parts.append(f"extra={extra}")
            if changed:
                parts.append(f"modified={changed}")
            self.fail_check(f"chapters/ integrity check failed: {'; '.join(parts)}")
        else:
            self.pass_check(f"chapters/ raw files untouched ({len(actual_files)} files, SHA256 verified)")

    def verify_chapter_coverage(self) -> list[dict[str, Any]] | None:
        chapters_path = self.structured / "chapters.json"
        chapters = self.load_json(chapters_path)
        if chapters is None:
            return None
        if not isinstance(chapters, list):
            self.fail_check(f"chapters.json must be a list, got {type(chapters).__name__}")
            return None

        expected_nums = set(range(1, 44))
        actual_nums = [c.get("chapter_num") for c in chapters if isinstance(c, dict)]
        if len(actual_nums) != len(set(actual_nums)):
            dups = [k for k, v in Counter(actual_nums).items() if v > 1]
            self.fail_check(f"Duplicate chapter_num in chapters.json: {dups}")
        elif set(actual_nums) != expected_nums:
            self.fail_check(
                f"chapters.json coverage mismatch: missing={sorted(expected_nums - set(actual_nums))}, "
                f"extra={sorted(set(actual_nums) - expected_nums)}"
            )
        else:
            self.pass_check("chapters.json contains all 43 unique chapters (1..43)")

        by_ch_dir = self.structured / "by_chapter"
        missing_files = []
        invalid_files = []
        for n in range(1, 44):
            p = by_ch_dir / f"{n:02d}.json"
            if not p.exists():
                missing_files.append(p.name)
                continue
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    invalid_files.append(f"{p.name}: not a dict")
            except Exception as exc:
                invalid_files.append(f"{p.name}: {exc}")

        if missing_files or invalid_files:
            self.fail_check(
                f"by_chapter/ check failed: missing={missing_files}, invalid={invalid_files}"
            )
        else:
            self.pass_check("structured/by_chapter/01.json..43.json all exist and are valid JSON")

        return chapters

    def verify_ids_and_dedup(
        self,
        kps: list[dict[str, Any]],
        questions: list[dict[str, Any]],
    ) -> set[str]:
        kp_ids = [kp.get("id") for kp in kps]
        q_ids = [q.get("id") for q in questions]

        if any(not isinstance(i, str) or not i.strip() for i in kp_ids):
            self.fail_check("Some knowledge_points records have missing/empty id")
        if any(not isinstance(i, str) or not i.strip() for i in q_ids):
            self.fail_check("Some questions records have missing/empty id")

        kp_dups = [k for k, v in Counter(kp_ids).items() if v > 1]
        q_dups = [k for k, v in Counter(q_ids).items() if v > 1]
        kp_id_set = set(kp_ids)
        q_id_set = set(q_ids)
        cross_dups = sorted(kp_id_set & q_id_set)

        if kp_dups:
            self.fail_check(f"Duplicate KP IDs ({len(kp_dups)}): {kp_dups[:5]}")
        else:
            self.pass_check(f"All {len(kp_ids)} KP IDs are globally unique")

        if q_dups:
            self.fail_check(f"Duplicate question IDs ({len(q_dups)}): {q_dups[:5]}")
        else:
            self.pass_check(f"All {len(q_ids)} question IDs are globally unique")

        if cross_dups:
            self.fail_check(f"ID collisions between KPs and questions ({len(cross_dups)}): {cross_dups[:5]}")
        else:
            self.pass_check("No ID collisions between knowledge_points and questions")

        # Exact duplicate check on (chapter_num, question_type, stem, sorted options for choice types)
        seen_keys: dict[tuple[Any, Any, str, str], list[str]] = defaultdict(list)
        for q in questions:
            stem = q.get("stem", "")
            norm_stem = stem if isinstance(stem, str) else str(stem)
            qt = q.get("question_type")
            if qt in ("single_choice", "multiple_choice"):
                opts = q.get("options") or {}
                opts_sig = json.dumps(opts, ensure_ascii=False, sort_keys=True)
            else:
                opts_sig = ""
            key = (q.get("chapter_num"), qt, norm_stem, opts_sig)
            seen_keys[key].append(str(q.get("id", "?")))
        exact_dups = {k: v for k, v in seen_keys.items() if len(v) > 1}
        if exact_dups:
            sample = [
                f"ch{k[0]}:{k[1]} ids={v} stem={k[2][:40]!r}"
                for k, v in list(exact_dups.items())[:5]
            ]
            self.fail_check(
                f"Exact duplicate (chapter_num, question_type, stem, options) found ({len(exact_dups)} groups): {'; '.join(sample)}"
            )
        else:
            self.pass_check("Zero exact duplicate (chapter_num, question_type, stem, options) items in questions.jsonl")

        # related_kp_ids referential integrity
        broken_refs: list[str] = []
        total_refs = 0
        for q in questions:
            refs = q.get("related_kp_ids", [])
            if refs is None:
                continue
            if not isinstance(refs, list):
                broken_refs.append(f"{q.get('id')}: related_kp_ids is not a list")
                continue
            for ref in refs:
                total_refs += 1
                if ref not in kp_id_set:
                    broken_refs.append(f"{q.get('id')} -> {ref}")
        if broken_refs:
            self.fail_check(
                f"Broken related_kp_ids references ({len(broken_refs)}): {broken_refs[:10]}"
            )
        else:
            self.pass_check(f"All {total_refs} related_kp_ids references resolve to existing KPs")

        return kp_id_set

    def verify_by_chapter_totals(
        self,
        kps: list[dict[str, Any]],
        questions: list[dict[str, Any]],
    ) -> None:
        kp_total = 0
        q_total = 0
        for n in range(1, 44):
            p = self.structured / "by_chapter" / f"{n:02d}.json"
            if not p.exists():
                return
            data = json.loads(p.read_text(encoding="utf-8"))
            ch_kps = data.get("knowledge_points", [])
            ch_qs = data.get("questions", [])
            kp_total += len(ch_kps)
            q_total += len(ch_qs)
        if kp_total != len(kps):
            self.fail_check(f"by_chapter KP sum ({kp_total}) != knowledge_points.jsonl ({len(kps)})")
        elif q_total != len(questions):
            self.fail_check(f"by_chapter question sum ({q_total}) != questions.jsonl ({len(questions)})")
        else:
            self.pass_check(f"by_chapter/ totals match JSONL ({kp_total} KPs, {q_total} questions)")

    def verify_sqlite(
        self,
        chapters: list[dict[str, Any]],
        kps: list[dict[str, Any]],
        questions: list[dict[str, Any]],
    ) -> None:
        db_path = self.structured / "pharmacology.db"
        if not db_path.exists():
            self.fail_check("Missing structured/pharmacology.db")
            return
        try:
            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        except Exception as exc:
            self.fail_check(f"Cannot open pharmacology.db: {exc}")
            return

        try:
            tables = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")
            }
            expected_tables = [
                "chapters",
                "knowledge_points",
                "questions",
                "knowledge_points_fts",
                "questions_fts",
            ]
            missing = [t for t in expected_tables if t not in tables]
            if missing:
                self.fail_check(f"Missing SQLite tables: {missing}")
                return

            counts = {
                t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                for t in expected_tables
            }
            ok = True
            if counts["chapters"] != len(chapters):
                self.fail_check(f"SQLite chapters={counts['chapters']} != chapters.json={len(chapters)}")
                ok = False
            if counts["knowledge_points"] != len(kps):
                self.fail_check(
                    f"SQLite knowledge_points={counts['knowledge_points']} != knowledge_points.jsonl={len(kps)}"
                )
                ok = False
            if counts["questions"] != len(questions):
                self.fail_check(
                    f"SQLite questions={counts['questions']} != questions.jsonl={len(questions)}"
                )
                ok = False
            if counts["knowledge_points_fts"] != len(kps):
                self.fail_check(
                    f"SQLite knowledge_points_fts={counts['knowledge_points_fts']} != {len(kps)}"
                )
                ok = False
            if counts["questions_fts"] != len(questions):
                self.fail_check(
                    f"SQLite questions_fts={counts['questions_fts']} != {len(questions)}"
                )
                ok = False

            if ok:
                self.pass_check(
                    f"SQLite row counts match JSON/JSONL (chapters={counts['chapters']}, "
                    f"kps={counts['knowledge_points']}, questions={counts['questions']}, FTS5 synced)"
                )
        finally:
            conn.close()

    def verify_anomalies(self, questions: list[dict[str, Any]]) -> None:
        anomalies_path = self.structured / "reports" / "anomalies.json"
        data = self.load_json(anomalies_path)
        if data is None:
            return

        actual_total = len(questions)
        actual_with_answer = sum(1 for q in questions if str(q.get("answer") or "").strip())
        actual_needs_review = sum(1 for q in questions if q.get("status") == "needs_review")

        # Answer format sanity check for choice and judge questions
        suspicious_answers: list[str] = []
        for q in questions:
            qt = q.get("question_type")
            ans = str(q.get("answer") or "").strip()
            if not ans:
                continue
            if qt in ("single_choice", "multiple_choice") and len(ans) > 6:
                suspicious_answers.append(f"{q.get('id')}({qt}): {ans[:50]!r}")
            elif qt == "judge" and len(ans) > 4:
                suspicious_answers.append(f"{q.get('id')}({qt}): {ans[:50]!r}")
        if suspicious_answers:
            self.fail_check(
                f"Suspiciously long choice/judge answers ({len(suspicious_answers)}): "
                f"{'; '.join(suspicious_answers[:6])}"
            )
        else:
            self.pass_check("All choice/judge answers have valid concise format")

        if isinstance(data, dict):
            summary = data.get("summary", data) if isinstance(data.get("summary"), dict) else data
            reported_total = summary.get("total_questions")
            reported_with_answer = (
                summary.get("with_answer")
                if "with_answer" in summary
                else summary.get("questions_with_answer")
            )
            if reported_with_answer is None and "answered_count" in summary:
                reported_with_answer = summary.get("answered_count")
            if reported_with_answer is None and "answered_questions" in summary:
                reported_with_answer = summary.get("answered_questions")
            if reported_with_answer is None and "matched_answers" in summary:
                reported_with_answer = summary.get("matched_answers")

            reported_needs_review = (
                summary.get("needs_review")
                if "needs_review" in summary
                else summary.get("needs_review_count")
            )

            mismatches = []
            if reported_total is not None and reported_total != actual_total:
                mismatches.append(f"total_questions: report={reported_total} vs jsonl={actual_total}")
            if reported_with_answer is not None and reported_with_answer != actual_with_answer:
                mismatches.append(
                    f"with_answer: report={reported_with_answer} vs jsonl={actual_with_answer}"
                )
            if reported_needs_review is not None and reported_needs_review != actual_needs_review:
                mismatches.append(
                    f"needs_review: report={reported_needs_review} vs jsonl={actual_needs_review}"
                )

            if reported_with_answer is None:
                self.warn(
                    f"anomalies.json does not have a recognized answer-count key (keys={list(summary.keys())})"
                )
            if reported_needs_review is None:
                self.warn(
                    f"anomalies.json does not have a recognized needs_review key (keys={list(summary.keys())})"
                )

            if mismatches:
                self.fail_check(f"anomalies.json mismatch: {'; '.join(mismatches)}")
            else:
                pct = (actual_with_answer / actual_total * 100.0) if actual_total else 0.0
                self.pass_check(
                    f"anomalies.json matches questions.jsonl "
                    f"(total={actual_total}, with_answer={actual_with_answer} [{pct:.1f}%], "
                    f"needs_review={actual_needs_review})"
                )
        else:
            self.fail_check(f"anomalies.json expected object, got {type(data).__name__}")

    def spot_check(self, questions: list[dict[str, Any]], chapters: list[int]) -> None:
        print("\n=== Spot-Check Sample Questions ===")
        by_ch: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for q in questions:
            by_ch[int(q.get("chapter_num", -1))].append(q)

        for ch in chapters:
            items = by_ch.get(ch, [])
            print(f"\n--- Chapter {ch:02d} (total={len(items)}) ---")
            if not items:
                print("  [EMPTY]")
                continue
            # Pick up to 2 questions covering different types if available
            picked: list[dict[str, Any]] = []
            seen_types: set[str] = set()
            for q in items:
                qt = str(q.get("question_type"))
                if qt not in seen_types:
                    picked.append(q)
                    seen_types.add(qt)
                if len(picked) >= 2:
                    break
            for q in picked:
                stem = str(q.get("stem", ""))[:120].replace("\n", " ")
                ans = str(q.get("answer", ""))[:100].replace("\n", " ")
                expl = str(q.get("explanation", ""))[:120].replace("\n", " ")
                opts = q.get("options") or {}
                shared = q.get("shared_options") or {}
                print(
                    f"  [{q.get('id')}] type={q.get('question_type')} subtype={q.get('subtype')} "
                    f"status={q.get('status')} opts={len(opts)} shared={len(shared)}"
                )
                print(f"    Stem: {stem}")
                if opts:
                    opt_preview = " | ".join(f"{k}:{str(v)[:20]}" for k, v in list(opts.items())[:5])
                    print(f"    Opts: {opt_preview}")
                print(f"    Ans : {ans or '(MISSING)'}")
                if expl:
                    print(f"    Expl: {expl}")
                if q.get("anomalies"):
                    print(f"    Anom: {q.get('anomalies')}")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Verify structured pharmacology question bank")
    parser.add_argument(
        "--root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root directory (default: parent of tools/)",
    )
    parser.add_argument(
        "--spot-check",
        action="store_true",
        help="Print sample questions from anomalous chapters (02, 03, 33, 34, 38, 41)",
    )
    args = parser.parse_args()

    v = Verifier(args.root.resolve())
    v.verify_chapters_untouched()
    chapters = v.verify_chapter_coverage()
    kps = v.load_jsonl(v.structured / "knowledge_points.jsonl")
    questions = v.load_jsonl(v.structured / "questions.jsonl")

    if kps is not None and questions is not None:
        v.verify_ids_and_dedup(kps, questions)
        v.verify_by_chapter_totals(kps, questions)
        if chapters is not None:
            v.verify_sqlite(chapters, kps, questions)
        v.verify_anomalies(questions)
        if args.spot_check:
            v.spot_check(questions, [2, 3, 33, 34, 38, 41])

    print(f"\n=== Verification Summary: {v.checks_passed} passed, {len(v.warnings)} warnings, {len(v.errors)} failed ===")
    if v.errors:
        for e in v.errors:
            print(f"  ERROR: {e}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
