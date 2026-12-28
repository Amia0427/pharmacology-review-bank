/**
 * matcher.js — Smart pharmacology knowledge-point relevance matcher.
 * Extracts high-signal drug, receptor, mechanism, and concept tokens from a
 * question's knowledge_tag (3x weight) and stem (1x weight), then scores and
 * partitions chapter study guides and mapped textbook knowledge points.
 */

const STOPWORDS = new Set([
  '下列', '关于', '属于', '不属于', '不正确', '正确', '错误', '哪项', '哪种', '哪些',
  '叙述', '描述', '说法', '选项', '药物', '作用', '治疗', '主要', '临床', '应用',
  '用于', '患者', '男性', '女性', '有关', '包括', '首选', '特点', '机制', '适应证',
  '适应症', '不良反应', '禁忌证', '禁忌症', '常见', '引起', '导致', '可以', '不能',
  '应当', '具有', '以下', '上述', '出现', '表现', '诊断', '给予', '使用', '服用',
  '注射', '口服', '静注', '静滴', '一次', '每日', '临床应用', '药理作用', '作用机制',
  '常见不良反应', '主要特点', '首选药', '首选药物', '哪一项', '正确的是', '错误的是',
  '不正确的是', '不包括', '最常见', '主要是', '一般', '通常', '明显', '显著', '重要',
  '以及', '或者', '但是', '因此', '由于', '通过', '进行', '产生', '发生', '形成',
  '概念', '定义', '分类', '比较', '区别', '关系', '规律', '原理', '过程', '影响',
]);

const LATEX_NORMALIZE_MAP = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\mu\b/g, 'μ'],
  [/\\tau\b/g, 'τ'],
  [/\\delta\b/g, 'δ'],
  [/\\kappa\b/g, 'κ'],
  [/\\mathrm\{([^}]*)\}/g, '$1'],
  [/\\text\{([^}]*)\}/g, '$1'],
  [/\\mathbf\{([^}]*)\}/g, '$1'],
  [/\\xrightarrow\{([^}]*)\}/g, ' $1 '],
  [/\\(?:cdot|times|sim|approx|rightarrow|geqslant|lg|ln|log)\b/g, ' '],
  [/\\[,;%]/g, ' '],
  [/[$_{}^]/g, ''],
];

/**
 * Normalizes LaTeX / Unicode subscript differences so `$\beta_{1}$`, `β1`, `β₁`
 * all match cleanly against both questions and textbook knowledge points.
 */
function normalizePharmText(text) {
  if (!text) return '';
  let s = String(text);
  for (const [re, rep] of LATEX_NORMALIZE_MAP) {
    s = s.replace(re, rep);
  }
  // Convert Unicode subscript/superscript digits to ASCII digits
  s = s
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) => String('₀₁₂₃₄₅₆₇₈₉'.indexOf(c)))
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)))
    .replace(/[⁺]/g, '+')
    .replace(/[⁻]/g, '-')
    .replace(/[\u2009\u00A0]/g, ' ');
  return s;
}

const CN_SPLIT_RE = /(?:及其|以及|或者|与|和|及|的|在|中|对|为|是|或|等|、|，|。|；|：|（|）|\(|\)|\[|\]|【|】|“|”|"|'|\/|—|-|·|\s)+/;

/**
 * Extracts deduplicated high-signal pharmacology keywords from text:
 * - Receptor / parameter / acronym tokens (`α1`, `β2`, `M3`, `H1`, `GABA`, `ACEI`, `ED50`, `t1/2`, etc.)
 * - Chinese pharmacology terms & informative n-grams, excluding generic question stopwords.
 */
export function extractKeywords(text) {
  if (!text) return [];
  const norm = normalizePharmText(text);
  const found = [];
  const seen = new Set();

  const pushToken = (raw) => {
    const t = raw.trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    if (STOPWORDS.has(t)) return;
    // Skip pure numbers or single generic ASCII chars except M/N/H/D/α/β/μ/κ/δ
    if (/^\d+(?:\.\d+)?$/.test(t)) return;
    if (t.length === 1 && !/^[αβμδκ]$/.test(t)) return;
    seen.add(key);
    found.push(t);
  };

  // 1. High-signal pharmacology symbols, receptors, acronyms, formulas
  const symbolRe =
    /(?:5-HT\d?[A-Za-z]?|COX-[12]|GABA[A-C]?|G-6-PD|Na\+|K\+|Ca2\+|Cl-|Mg2\+|Fe2\+|Fe3\+|t1\/2|pKa|pH|pD2|pA2|ED50|ED95|LD50|LD5|EC50|TD50|Emax|Css|Cmax|Tmax|AUC|Vd|CL|TI|ke|ACEI|ARB|CCB|NSAIDs?|MAO-?B?|COMT|AChE?|NA|AD|DA|PGI2|PGE[12]|TXA2|cAMP|IP3|ATP|[αβμδκ][0-9]?|[MNHDP][0-9]|[NM][MN]|[A-Za-z]{2,10}[0-9]{0,2})/g;
  let m;
  while ((m = symbolRe.exec(norm)) !== null) {
    const tok = m[0];
    if (tok.length === 1 && !/[αβμδκ]/.test(tok)) continue;
    if (/^(?:mg|kg|ml|min|max|vs|the|and|for|with|from)$/i.test(tok)) continue;
    pushToken(tok);
  }

  // 2. Chinese segments split by structural connectors
  const chunks = norm.split(CN_SPLIT_RE).filter(Boolean);
  for (const chunk of chunks) {
    if (!/[\u4e00-\u9fa5]/.test(chunk)) continue;
    // Strip leading/trailing non-Chinese punctuation
    const cnOnly = chunk.replace(/^[^\u4e00-\u9fa5αβμδκA-Za-z0-9]+|[^\u4e00-\u9fa5αβμδκA-Za-z0-9]+$/g, '');
    if (cnOnly.length < 2) continue;

    // Strip common trailing generic words like "的作用" / "的机制"
    const stripped = cnOnly.replace(/(?:不良反应|临床应用|药理作用|作用机制|禁忌证|适应证|特点|机制|作用|治疗|应用|分类|定义|概念|比较|区别)$/g, '');
    if (cnOnly.length <= 10 && !STOPWORDS.has(cnOnly)) {
      pushToken(cnOnly);
    }
    if (stripped.length >= 2 && stripped !== cnOnly && !STOPWORDS.has(stripped)) {
      pushToken(stripped);
    }

    // For longer Chinese compounds (e.g. "竞争性拮抗药", "有机磷酸酯类中毒"), add 3-gram & 2-gram sub-tokens
    const pureCn = (stripped.length >= 4 ? stripped : cnOnly).replace(/[^\u4e00-\u9fa5]/g, '');
    if (pureCn.length >= 4 && pureCn.length <= 14) {
      for (let len = 3; len >= 2; len--) {
        for (let i = 0; i <= pureCn.length - len; i++) {
          const sub = pureCn.slice(i, i + len);
          if (!STOPWORDS.has(sub)) {
            pushToken(sub);
          }
        }
      }
    }
  }

  return found;
}

/**
 * Builds weighted keyword list from a question's knowledge_tag (3x) and stem (1x).
 */
function buildWeightedKeywords(question) {
  const weightMap = new Map(); // lowerKey -> { term, weight, isPrimary }

  const addTokens = (tokens, baseWeight, isPrimary) => {
    for (const term of tokens) {
      const key = term.toLowerCase();
      // Longer, more specific drug/concept terms get a mild specificity boost
      const specificity = term.length >= 4 ? 1.35 : term.length === 3 ? 1.15 : 1.0;
      const w = baseWeight * specificity;
      const prev = weightMap.get(key);
      if (!prev || w > prev.weight) {
        weightMap.set(key, {
          term,
          weight: prev ? Math.max(prev.weight, w) + 0.4 : w,
          isPrimary: Boolean(prev?.isPrimary || isPrimary),
        });
      }
    }
  };

  const tagText = question?.knowledge_tag || '';
  const stemText = question?.stem || '';

  // Direct split phrases from knowledge_tag get highest priority (3x)
  const tagDirect = normalizePharmText(tagText)
    .split(CN_SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !STOPWORDS.has(s));
  addTokens(tagDirect, 3.6, true);
  addTokens(extractKeywords(tagText), 3.0, true);

  // Stem tokens get 1x weight
  addTokens(extractKeywords(stemText), 1.0, false);

  return Array.from(weightMap.values()).sort((a, b) => b.weight - a.weight);
}

function scoreCandidate(weightedKeywords, titleText, bodyText) {
  const normTitle = normalizePharmText(titleText).toLowerCase();
  const normBody = normalizePharmText(bodyText).toLowerCase();
  let score = 0;
  const matchedTerms = [];

  for (const kw of weightedKeywords) {
    const needle = kw.term.toLowerCase();
    const inTitle = normTitle.includes(needle);
    const inBody = normBody.includes(needle);
    if (!inTitle && !inBody) continue;

    // Avoid over-counting a short sub-token if a longer term containing it already matched
    const subsumed = matchedTerms.some((existing) => existing.toLowerCase().includes(needle));
    if (subsumed) continue;

    const locBoost = inTitle ? 1.65 : 1.0;
    score += kw.weight * locBoost;
    matchedTerms.push(kw.term);
  }

  return { score, matchedTerms };
}

function partitionList(items, weightedKeywords, getTitle, getBody, threshold = 2.6) {
  if (!Array.isArray(items) || items.length === 0) {
    return { matched: [], other: [] };
  }

  const scored = items.map((item, idx) => {
    const { score, matchedTerms } = scoreCandidate(
      weightedKeywords,
      getTitle(item),
      getBody(item)
    );
    return { item, idx, score, matchedTerms };
  });

  const matched = [];
  const other = [];

  for (const entry of scored) {
    if (entry.score >= threshold) {
      matched.push({
        ...entry.item,
        _score: Math.round(entry.score * 10) / 10,
        _matchedTerms: entry.matchedTerms,
      });
    } else {
      other.push(entry.item);
    }
  }

  matched.sort((a, b) => b._score - a._score);
  return { matched, other };
}

/**
 * Matches and partitions a chapter's study_guide traps/mnemonics/twists and
 * mapped textbook knowledge points against a specific question.
 */
export function matchKnowledgeForQuestion(question, guide, textbookKps = []) {
  const weighted = question ? buildWeightedKeywords(question) : [];
  const sg = guide?.study_guide || {};

  const traps = partitionList(
    sg.common_traps || [],
    weighted,
    (t) => t.topic || '',
    (t) => `${t.confusion || ''} ${t.clarification || ''}`,
    2.6
  );

  const mnemonics = partitionList(
    sg.mnemonics || [],
    weighted,
    (m) => `${m.title || ''} ${m.formula || ''}`,
    (m) => m.breakdown || '',
    2.6
  );

  const twists = partitionList(
    sg.twist_patterns || [],
    weighted,
    (tw) => tw.pattern_name || '',
    (tw) => `${tw.how_it_twists || ''} ${tw.counter_strategy || ''}`,
    2.6
  );

  const kps = partitionList(
    Array.isArray(textbookKps) ? textbookKps : [],
    weighted,
    (kp) => `${kp.heading || ''} ${(kp.section_path || []).join(' ')}`,
    (kp) => kp.content || '',
    2.8
  );

  // Collect concise highlight terms (prefer matched full terms + primary tag terms,
  // avoiding jagged 3-char sliding slices that overlap a longer matched phrase)
  const hlCandidates = [];
  const hlSeen = new Set();
  const pushHl = (t) => {
    if (!t) return;
    if (t.length < 2 && !/^[αβμδκ]$/.test(t)) return;
    const key = t.toLowerCase();
    if (hlSeen.has(key)) return;
    hlSeen.add(key);
    hlCandidates.push(t);
  };

  for (const kw of weighted) {
    if (kw.isPrimary && kw.weight >= 3.2) pushHl(kw.term);
  }
  for (const list of [traps.matched, mnemonics.matched, twists.matched, kps.matched]) {
    for (const item of list) {
      for (const t of item._matchedTerms || []) {
        pushHl(t);
      }
    }
  }

  // Sort longest-first and drop shorter fragments subsumed inside a longer highlight term
  hlCandidates.sort((a, b) => b.length - a.length);
  const keywords = [];
  for (const term of hlCandidates) {
    if (keywords.length >= 12) break;
    const low = term.toLowerCase();
    if (keywords.some((existing) => existing.toLowerCase().includes(low))) continue;
    keywords.push(term);
  }

  return {
    keywords,
    matchedTraps: traps.matched,
    otherTraps: traps.other,
    matchedMnemonics: mnemonics.matched,
    otherMnemonics: mnemonics.other,
    matchedTwists: twists.matched,
    otherTwists: twists.other,
    matchedKps: kps.matched,
    otherKps: kps.other,
    masteryKey: question?.mastery_level || null,
  };
}
