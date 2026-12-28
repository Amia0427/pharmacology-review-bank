/**
 * richtext.js — 100% XSS-safe HTML escaping, offline pharmacology LaTeX math
 * renderer (all 19 dataset commands + nested sub/sup), lightweight Markdown
 * inline/block renderer, and HTML-safe text-node term highlighter.
 */

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

const MATH_SYMBOLS = {
  // Greek letters (all dataset commands + safe extras)
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  pi: 'π',
  sigma: 'σ',
  tau: 'τ',
  omega: 'ω',
  // Operators & relations
  cdot: '·',
  times: '×',
  sim: '～',
  approx: '≈',
  rightarrow: '→',
  to: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  geqslant: '≥',
  geq: '≥',
  ge: '≥',
  leqslant: '≤',
  leq: '≤',
  le: '≤',
  neq: '≠',
  pm: '±',
  infty: '∞',
  // Functions
  lg: 'lg',
  ln: 'ln',
  log: 'log',
};

const GREEK_COMMANDS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon',
  'kappa', 'lambda', 'mu', 'pi', 'sigma', 'tau', 'omega',
]);

/**
 * Recursive descent parser for already-HTML-escaped TeX math expressions.
 * Handles arbitrarily nested `{...}`, `_{...}`, `^{...}`, `\mathrm{...}`,
 * `\text{...}`, `\mathbf{...}`, `\xrightarrow{...}`, `\%`, `\,`, etc.
 */
function parseTexSequence(src, startPos, stopAtBrace) {
  let pos = startPos;
  let out = '';

  function readArg() {
    while (pos < src.length && src[pos] === ' ') pos++;
    if (pos >= src.length) return '';
    if (src[pos] === '{') {
      const inner = parseTexSequence(src, pos + 1, true);
      pos = inner.pos;
      return inner.html;
    }
    if (src[pos] === '\\') {
      return readCommand();
    }
    if (src[pos] === '&') {
      const semi = src.indexOf(';', pos);
      if (semi !== -1 && semi - pos <= 8) {
        const entity = src.slice(pos, semi + 1);
        pos = semi + 1;
        return entity;
      }
    }
    return src[pos++];
  }

  function readCommand() {
    // src[pos] === '\\'
    pos++;
    if (pos >= src.length) return '';
    const ch = src[pos];

    // Escaped punctuation / spacing
    if (ch === '%') {
      pos++;
      return '%';
    }
    if (ch === ',') {
      pos++;
      return '\u2009';
    }
    if (ch === ';' || ch === ':' || ch === ' ') {
      pos++;
      return '&nbsp;';
    }
    if (ch === '{' || ch === '}') {
      pos++;
      return ch;
    }
    if (ch === '\\') {
      pos++;
      return '<br>';
    }

    // Alphabetic command name
    let end = pos;
    while (end < src.length && /[a-zA-Z]/.test(src[end])) end++;
    if (end === pos) {
      // Unknown single-char escape: emit literally without backslash
      return src[pos++];
    }
    const cmd = src.slice(pos, end);
    pos = end;

    if (cmd === 'mathrm' || cmd === 'text') {
      const content = readArg();
      return `<span class="math-rm">${content}</span>`;
    }
    if (cmd === 'mathbf') {
      const content = readArg();
      return `<strong>${content}</strong>`;
    }
    if (cmd === 'xrightarrow') {
      const label = readArg();
      return `<span class="math-xarrow">─<span class="math-xarrow-label">${label}</span>→</span>`;
    }
    if (Object.prototype.hasOwnProperty.call(MATH_SYMBOLS, cmd)) {
      // For Greek letters like `\mu g`, absorb the single TeX delimiter space before an ASCII letter
      if (
        GREEK_COMMANDS.has(cmd) &&
        pos + 1 < src.length &&
        src[pos] === ' ' &&
        /[a-zA-Z]/.test(src[pos + 1])
      ) {
        pos++;
      }
      return MATH_SYMBOLS[cmd];
    }

    // Fallback: emit command text cleanly without raw backslash
    return cmd;
  }

  while (pos < src.length) {
    const ch = src[pos];
    if (stopAtBrace && ch === '}') {
      pos++;
      return { html: out, pos };
    }
    if (ch === '{') {
      const inner = parseTexSequence(src, pos + 1, true);
      pos = inner.pos;
      out += inner.html;
      continue;
    }
    if (ch === '}') {
      pos++;
      continue;
    }
    if (ch === '_' || ch === '^') {
      const tag = ch === '_' ? 'sub' : 'sup';
      pos++;
      const arg = readArg();
      out += `<${tag}>${arg}</${tag}>`;
      continue;
    }
    if (ch === '\\') {
      out += readCommand();
      continue;
    }
    out += ch;
    pos++;
  }

  return { html: out, pos };
}

/**
 * Internal math renderer operating on already-HTML-escaped text.
 * Matches every `$ ... $` inline math span (non-empty, single-line).
 */
function renderMathOnEscaped(escapedStr) {
  if (!escapedStr || !escapedStr.includes('$')) return escapedStr;
  return escapedStr.replace(/\$([^$\n]+?)\$/g, (_full, expr) => {
    const { html } = parseTexSequence(expr.trim(), 0, false);
    return `<span class="math-inline">${html}</span>`;
  });
}

/**
 * Escapes HTML and renders all `$ ... $` inline pharmacology LaTeX expressions.
 */
export function renderMath(str) {
  if (str === null || str === undefined) return '';
  return renderMathOnEscaped(escapeHtml(str));
}

/**
 * Renders inline Markdown (`**bold**`, `*italic*`, `` `code` ``, `<br>`)
 * and `$ ... $` math on an XSS-safe escaped string.
 */
export function renderInline(str) {
  if (str === null || str === undefined) return '';
  let text = escapeHtml(str);

  // Protect code spans & math spans using private-use placeholders so Markdown
  // emphasis (`*`, `_`) inside math like `$R^*$` or `$t_{1/2}$` never collides.
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\uE000T${idx}\uE001`;
  };

  // 1. Inline code: `...`
  text = text.replace(/`([^`\n]+?)`/g, (_m, code) => stash(`<code class="rt-code">${code}</code>`));

  // 2. Inline math: $...$
  if (text.includes('$')) {
    text = text.replace(/\$([^$\n]+?)\$/g, (_m, expr) => {
      const { html } = parseTexSequence(expr.trim(), 0, false);
      return stash(`<span class="math-inline">${html}</span>`);
    });
  }

  // 3. Explicit <br> tags present in source Markdown table cells
  text = text.replace(/&lt;br\s*\/?&gt;/gi, '<br>');

  // 4. Bold: **...**
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');

  // 5. Italic: *...* (avoid matching stray asterisks with spaces around them)
  text = text.replace(/(^|[^\w*])\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*(?!\*)/g, '$1<em>$2</em>');

  // 6. Restore stashed tokens
  if (tokens.length > 0) {
    text = text.replace(/\uE000T(\d+)\uE001/g, (_m, idx) => tokens[Number(idx)] ?? '');
  }

  return text;
}

/**
 * Renders multi-line rich text: paragraphs, unordered lists (`- ` / `* `),
 * ordered lists (`1. `), and indented nested sub-bullets.
 */
export function renderRichText(str) {
  if (str === null || str === undefined) return '';
  const raw = String(str).replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';

  const lines = raw.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Check ordered list item: "1. ..."
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (!curTrim) {
          i++;
          break;
        }
        const olMatch = curTrim.match(/^\d+\.\s+(.*)$/);
        if (olMatch) {
          items.push({ html: renderInline(olMatch[1]), sub: [] });
          i++;
          // Collect indented sub-bullets belonging to this ordered item
          while (i < lines.length) {
            const subLine = lines[i];
            const subMatch = subLine.match(/^\s{2,}[-*•]\s+(.*)$/);
            if (subMatch && items.length > 0) {
              items[items.length - 1].sub.push(renderInline(subMatch[1]));
              i++;
            } else {
              break;
            }
          }
          continue;
        }
        break;
      }
      const lis = items
        .map((it) => {
          const nested = it.sub.length
            ? `<ul class="rt-sublist">${it.sub.map((s) => `<li>${s}</li>`).join('')}</ul>`
            : '';
          return `<li>${it.html}${nested}</li>`;
        })
        .join('');
      blocks.push(`<ol class="rt-list rt-ol">${lis}</ol>`);
      continue;
    }

    // Check unordered list item: "- ..." or "* ..." or "• ..."
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (!curTrim) {
          i++;
          break;
        }
        const ulMatch = curTrim.match(/^[-*•]\s+(.*)$/);
        if (ulMatch) {
          items.push(`<li>${renderInline(ulMatch[1])}</li>`);
          i++;
          continue;
        }
        break;
      }
      blocks.push(`<ul class="rt-list rt-ul">${items.join('')}</ul>`);
      continue;
    }

    // Regular paragraph line (merge adjacent plain lines into one paragraph with <br> or separate <p>)
    blocks.push(`<p class="rt-p">${renderInline(trimmed)}</p>`);
    i++;
  }

  return blocks.join('');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Highlights matching terms ONLY inside text nodes (never inside HTML tags,
 * attributes, HTML entities, or nested `<mark>` tags) using `<mark class="kp-hl">`.
 */
export function highlightTerms(html, terms) {
  if (!html || !Array.isArray(terms) || terms.length === 0) return html || '';

  const cleaned = Array.from(
    new Set(
      terms
        .filter((t) => typeof t === 'string' && t.trim().length > 0)
        .map((t) => escapeHtml(t.trim()))
    )
  )
    .filter((t) => t.length >= 1)
    .sort((a, b) => b.length - a.length);

  if (cleaned.length === 0) return html;

  const termRegex = new RegExp(`(${cleaned.map(escapeRegExp).join('|')})`, 'gi');
  const parts = String(html).split(/(<[^>]+>)/g);
  let markDepth = 0;

  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;

    if (seg.startsWith('<') && seg.endsWith('>')) {
      if (/^<mark\b/i.test(seg)) markDepth++;
      else if (/^<\/mark\s*>/i.test(seg)) markDepth = Math.max(0, markDepth - 1);
      continue;
    }

    if (markDepth > 0) continue;

    // Split text node by HTML entities so we never match inside `&amp;`, `&lt;`, etc.
    const subParts = seg.split(/(&[a-zA-Z0-9#]+;)/g);
    for (let j = 0; j < subParts.length; j++) {
      const piece = subParts[j];
      if (!piece || (piece.startsWith('&') && piece.endsWith(';'))) continue;
      subParts[j] = piece.replace(termRegex, '<mark class="kp-hl">$1</mark>');
    }
    parts[i] = subParts.join('');
  }

  return parts.join('');
}
