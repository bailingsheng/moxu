/**
 * Lightweight, zero-dependency Office Math Markup Language (OMML) -> LaTeX converter.
 * Supports Word (.docx) and PowerPoint (.pptx) native equations (<m:oMathPara>, <m:oMath>)
 * regardless of XML namespace prefix (m:, ns0:, or unprefixed).
 */

interface XmlNode {
  type: 'element' | 'text';
  name: string; // local name without namespace prefix
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export interface ExtractedMathToken {
  token: string;
  latex: string;
  display: boolean;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (code.startsWith('#')) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return ENTITY_MAP[code] ?? full;
  });
}

function localName(tagName: string): string {
  const idx = tagName.indexOf(':');
  return idx >= 0 ? tagName.slice(idx + 1) : tagName;
}

function parseAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const key = localName(m[1]);
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    attrs[key] = val;
  }
  return attrs;
}

function parseXmlFragment(xml: string): XmlNode {
  const root: XmlNode = { type: 'element', name: '__root__', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>]+)([\s\S]*?)(\/?)>/g;

  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    if (m.index > lastIndex) {
      const rawText = xml.slice(lastIndex, m.index);
      if (rawText) {
        stack[stack.length - 1].children.push({
          type: 'text',
          name: '#text',
          attrs: {},
          children: [],
          text: decodeXmlEntities(rawText),
        });
      }
    }
    lastIndex = tokenRe.lastIndex;

    if (m[1] !== undefined) {
      // CDATA
      stack[stack.length - 1].children.push({
        type: 'text',
        name: '#text',
        attrs: {},
        children: [],
        text: m[1],
      });
    } else if (m[2] !== undefined) {
      // Closing tag
      const closeLocal = localName(m[2]);
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].name === closeLocal) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      // Opening or self-closing tag
      const el: XmlNode = {
        type: 'element',
        name: localName(m[3]),
        attrs: parseAttrs(m[4] || ''),
        children: [],
        text: '',
      };
      stack[stack.length - 1].children.push(el);
      if (m[5] !== '/') {
        stack.push(el);
      }
    }
  }

  if (lastIndex < xml.length) {
    const tail = xml.slice(lastIndex);
    if (tail) {
      stack[stack.length - 1].children.push({
        type: 'text',
        name: '#text',
        attrs: {},
        children: [],
        text: decodeXmlEntities(tail),
      });
    }
  }

  return root;
}

function getChild(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((c) => c.type === 'element' && c.name === name);
}

function getChildren(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.type === 'element' && c.name === name);
}

function getTextRecursive(node: XmlNode): string {
  if (node.type === 'text') return node.text;
  return node.children.map(getTextRecursive).join('');
}

const UNICODE_TO_LATEX: Record<string, string> = {
  // Lowercase Greek
  'α': '\\alpha',
  'β': '\\beta',
  'γ': '\\gamma',
  'δ': '\\delta',
  'ε': '\\varepsilon',
  'ϵ': '\\epsilon',
  'ζ': '\\zeta',
  'η': '\\eta',
  'θ': '\\theta',
  'ϑ': '\\vartheta',
  'ι': '\\iota',
  'κ': '\\kappa',
  'λ': '\\lambda',
  'μ': '\\mu',
  'ν': '\\nu',
  'ξ': '\\xi',
  'π': '\\pi',
  'ϖ': '\\varpi',
  'ρ': '\\rho',
  'ϱ': '\\varrho',
  'σ': '\\sigma',
  'ς': '\\varsigma',
  'τ': '\\tau',
  'υ': '\\upsilon',
  'φ': '\\varphi',
  'ϕ': '\\phi',
  'χ': '\\chi',
  'ψ': '\\psi',
  'ω': '\\omega',
  // Uppercase Greek
  'Γ': '\\Gamma',
  'Δ': '\\Delta',
  'Θ': '\\Theta',
  'Λ': '\\Lambda',
  'Ξ': '\\Xi',
  'Π': '\\Pi',
  'Σ': '\\Sigma',
  'Υ': '\\Upsilon',
  'Φ': '\\Phi',
  'Ψ': '\\Psi',
  'Ω': '\\Omega',
  // Operators & relations
  '×': '\\times',
  '÷': '\\div',
  '±': '\\pm',
  '∓': '\\mp',
  '·': '\\cdot',
  '⋅': '\\cdot',
  '∙': '\\cdot',
  '∗': '*',
  '≤': '\\le',
  '⩽': '\\le',
  '≥': '\\ge',
  '⩾': '\\ge',
  '≠': '\\ne',
  '≈': '\\approx',
  '≅': '\\cong',
  '≡': '\\equiv',
  '∼': '\\sim',
  '≃': '\\simeq',
  '∝': '\\propto',
  '≪': '\\ll',
  '≫': '\\gg',
  '∞': '\\infty',
  '∂': '\\partial',
  '∇': '\\nabla',
  '→': '\\to',
  '←': '\\leftarrow',
  '↔': '\\leftrightarrow',
  '⇒': '\\Rightarrow',
  '⇐': '\\Leftarrow',
  '⇔': '\\Leftrightarrow',
  '↦': '\\mapsto',
  '∈': '\\in',
  '∉': '\\notin',
  '⊂': '\\subset',
  '⊃': '\\supset',
  '⊆': '\\subseteq',
  '⊇': '\\supseteq',
  '∪': '\\cup',
  '∩': '\\cap',
  '∅': '\\emptyset',
  '∀': '\\forall',
  '∃': '\\exists',
  '¬': '\\neg',
  '∧': '\\land',
  '∨': '\\lor',
  '⊥': '\\perp',
  '∥': '\\parallel',
  '∠': '\\angle',
  '°': '^{\\circ}',
  '℃': '^{\\circ}\\mathrm{C}',
  '′': "'",
  '″': "''",
  '−': '-',
  '–': '-',
  '—': '-',
  '…': '\\dots',
  '⋯': '\\cdots',
  '⋮': '\\vdots',
  '⋱': '\\ddots',
  'ℏ': '\\hbar',
  'ℓ': '\\ell',
  'ℜ': '\\Re',
  'ℑ': '\\Im',
  '⊕': '\\oplus',
  '⊗': '\\otimes',
  '†': '\\dagger',
  // Fullwidth punctuation occasionally found in Chinese Word equations
  '（': '(',
  '）': ')',
  '，': ',\\ ',
  '；': ';\\ ',
  '：': ':',
  '＝': '=',
  '＋': '+',
  '－': '-',
};

const NARY_MAP: Record<string, string> = {
  '∫': '\\int',
  '∬': '\\iint',
  '∭': '\\iiint',
  '∮': '\\oint',
  '∯': '\\oiint',
  '∑': '\\sum',
  '∏': '\\prod',
  '∐': '\\coprod',
  '⋃': '\\bigcup',
  '⋂': '\\bigcap',
  '⋁': '\\bigvee',
  '⋀': '\\bigwedge',
  '⨁': '\\bigoplus',
  '⨂': '\\bigotimes',
};

const ACCENT_MAP: Record<string, string> = {
  '\u0302': '\\hat',
  '^': '\\hat',
  'ˆ': '\\hat',
  '\u0303': '\\tilde',
  '~': '\\tilde',
  '˜': '\\tilde',
  '\u0304': '\\bar',
  '\u0305': '\\bar',
  '¯': '\\bar',
  'ˉ': '\\bar',
  '\u20d7': '\\vec',
  '→': '\\vec',
  '\u0307': '\\dot',
  '˙': '\\dot',
  '\u0308': '\\ddot',
  '¨': '\\ddot',
  '\u0306': '\\breve',
  '˘': '\\breve',
  '\u030c': '\\check',
  'ˇ': '\\check',
};

const KNOWN_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth',
  'ln', 'log', 'exp', 'lim', 'limsup', 'liminf',
  'max', 'min', 'sup', 'inf', 'det', 'gcd', 'dim', 'ker', 'deg', 'arg', 'Pr', 'hom',
]);

function mapDelimiter(ch: string, fallback: string): string {
  const c = ch === undefined ? fallback : ch;
  if (c === '') return '.';
  switch (c) {
    case '{':
      return '\\{';
    case '}':
      return '\\}';
    case '|':
      return '|';
    case '‖':
    case '∥':
      return '\\|';
    case '⟨':
    case '〈':
      return '\\langle';
    case '⟩':
    case '〉':
      return '\\rangle';
    case '⌈':
      return '\\lceil';
    case '⌉':
      return '\\rceil';
    case '⌊':
      return '\\lfloor';
    case '⌋':
      return '\\rfloor';
    case '[':
    case ']':
    case '(':
    case ')':
    case '/':
      return c;
    case '\\':
      return '\\backslash';
    default:
      return c;
  }
}

function escapeLatexTextSegment(s: string): string {
  return s
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([%#$&_{}])/g, '\\$1');
}

function isCjkChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff00 && cp <= 0xffef)
  );
}

interface RunStyle {
  plain: boolean;
  bold: boolean;
  italic: boolean;
  script: string;
}

function styleAsciiLetters(letters: string, style: RunStyle): string {
  if (style.script === 'double-struck') return `\\mathbb{${letters}}`;
  if (style.script === 'script') return `\\mathcal{${letters}}`;
  if (style.script === 'fraktur') return `\\mathfrak{${letters}}`;
  if (style.script === 'sans-serif') return `\\mathsf{${letters}}`;
  if (style.script === 'monospace') return `\\mathtt{${letters}}`;
  if (style.bold && style.italic) return `\\boldsymbol{${letters}}`;
  if (style.bold) return `\\mathbf{${letters}}`;
  if (style.plain) return `\\mathrm{${letters}}`;
  return letters;
}

function formatRunText(rawText: string, style: RunStyle): string {
  if (!rawText) return '';
  let out = '';
  let i = 0;

  while (i < rawText.length) {
    const ch = rawText[i];

    // Collect contiguous CJK characters into a single \text{...}
    if (isCjkChar(ch) && !UNICODE_TO_LATEX[ch]) {
      let j = i;
      while (j < rawText.length && isCjkChar(rawText[j]) && !UNICODE_TO_LATEX[rawText[j]]) {
        j++;
      }
      out += `\\text{${escapeLatexTextSegment(rawText.slice(i, j))}}`;
      i = j;
      continue;
    }

    // Collect contiguous ASCII letters so multi-letter identifiers like ITC / DTC / eff wrap cleanly
    if (/[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < rawText.length && /[A-Za-z]/.test(rawText[j])) {
        j++;
      }
      const word = rawText.slice(i, j);
      out += styleAsciiLetters(word, style);
      i = j;
      continue;
    }

    // Mapped Unicode symbol / Greek letter
    if (UNICODE_TO_LATEX[ch]) {
      const cmd = UNICODE_TO_LATEX[ch];
      out += cmd.startsWith('\\') ? `${cmd} ` : cmd;
      i++;
      continue;
    }

    // Escape special LaTeX syntax characters inside literal runs
    if (ch === '%' || ch === '#' || ch === '$' || ch === '&') {
      out += `\\${ch}`;
      i++;
      continue;
    }
    if (ch === '{' || ch === '}') {
      out += `\\${ch}`;
      i++;
      continue;
    }
    if (ch === '\\') {
      out += '\\backslash ';
      i++;
      continue;
    }

    // Preserve explicit thin space between a number and an upright unit (e.g., "1279.2 ppm")
    if (ch === ' ' && /\d$/.test(out) && i + 1 < rawText.length && /[A-Za-z]/.test(rawText[i + 1]) && style.plain) {
      out += '\\,';
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function convertRun(node: XmlNode): string {
  // Extract text ONLY from <m:t> or <w:t> children (never from <w:rPr> or <m:rPr>)
  const tNodes = node.children.filter((c) => c.type === 'element' && c.name === 't');
  const rawText = tNodes.map(getTextRecursive).join('');
  if (!rawText) return '';

  const mRpr = getChild(node, 'rPr');
  const style: RunStyle = {
    plain: false,
    bold: false,
    italic: false,
    script: '',
  };

  if (mRpr) {
    if (getChild(mRpr, 'nor')) style.plain = true;
    const sty = getChild(mRpr, 'sty');
    const styVal = sty?.attrs.val;
    if (styVal === 'p') style.plain = true;
    else if (styVal === 'b') style.bold = true;
    else if (styVal === 'bi') {
      style.bold = true;
      style.italic = true;
    } else if (styVal === 'i') {
      style.italic = true;
    }
    const scr = getChild(mRpr, 'scr');
    if (scr?.attrs.val) style.script = scr.attrs.val;
  }

  return formatRunText(rawText, style);
}

function convertChildren(node: XmlNode | undefined): string {
  if (!node) return '';
  return node.children.map(convertNode).join('');
}

function convertNode(node: XmlNode): string {
  if (node.type === 'text') return '';

  switch (node.name) {
    case '__root__':
      return convertChildren(node);

    case 'oMathPara': {
      const maths = getChildren(node, 'oMath');
      if (maths.length === 0) return convertChildren(node);
      if (maths.length === 1) return convertNode(maths[0]);
      const lines = maths.map((m) => convertNode(m).trim()).filter(Boolean);
      return lines.length > 1 ? `\\begin{aligned}${lines.join(' \\\\ ')}\\end{aligned}` : (lines[0] || '');
    }

    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'deg':
    case 'lim':
    case 'fName':
    case 'box':
    case 'phant':
      return convertChildren(node);

    case 'r':
      return convertRun(node);

    case 'f': {
      const fPr = getChild(node, 'fPr');
      const fType = getChild(fPr ?? { type: 'element', name: '', attrs: {}, children: [], text: '' }, 'type')?.attrs.val;
      const num = convertChildren(getChild(node, 'num')).trim();
      const den = convertChildren(getChild(node, 'den')).trim();
      if (fType === 'noBar') return `\\genfrac{}{}{0pt}{}{${num}}{${den}}`;
      if (fType === 'lin' || fType === 'skw') return `${num} / ${den}`;
      return `\\frac{${num}}{${den}}`;
    }

    case 'rad': {
      const radPr = getChild(node, 'radPr');
      const degHide = radPr ? getChild(radPr, 'degHide')?.attrs.val : undefined;
      const deg = convertChildren(getChild(node, 'deg')).trim();
      const base = convertChildren(getChild(node, 'e')).trim();
      if (deg && degHide !== '1' && degHide !== 'on' && degHide !== 'true') {
        return `\\sqrt[${deg}]{${base}}`;
      }
      return `\\sqrt{${base}}`;
    }

    case 'sSub': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const sub = convertChildren(getChild(node, 'sub')).trim();
      return `{${base}}_{${sub}}`;
    }

    case 'sSup': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const sup = convertChildren(getChild(node, 'sup')).trim();
      return `{${base}}^{${sup}}`;
    }

    case 'sSubSup': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const sub = convertChildren(getChild(node, 'sub')).trim();
      const sup = convertChildren(getChild(node, 'sup')).trim();
      return `{${base}}_{${sub}}^{${sup}}`;
    }

    case 'sPre': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const sub = convertChildren(getChild(node, 'sub')).trim();
      const sup = convertChildren(getChild(node, 'sup')).trim();
      const preSub = sub ? `_{${sub}}` : '';
      const preSup = sup ? `^{${sup}}` : '';
      return `{}${preSub}${preSup}{${base}}`;
    }

    case 'nary': {
      const naryPr = getChild(node, 'naryPr');
      const chr = naryPr ? getChild(naryPr, 'chr')?.attrs.val : undefined;
      const op = NARY_MAP[chr || '∫'] || '\\int';
      const sub = convertChildren(getChild(node, 'sub')).trim();
      const sup = convertChildren(getChild(node, 'sup')).trim();
      const body = convertChildren(getChild(node, 'e')).trim();
      const subPart = sub ? `_{${sub}}` : '';
      const supPart = sup ? `^{${sup}}` : '';
      return `${op}${subPart}${supPart} ${body}`;
    }

    case 'd': {
      const dPr = getChild(node, 'dPr');
      const begAttr = dPr ? getChild(dPr, 'begChr')?.attrs.val : undefined;
      const endAttr = dPr ? getChild(dPr, 'endChr')?.attrs.val : undefined;
      const sepAttr = dPr ? getChild(dPr, 'sepChr')?.attrs.val : undefined;
      const beg = mapDelimiter(begAttr === undefined ? '(' : begAttr, '(');
      const end = mapDelimiter(endAttr === undefined ? ')' : endAttr, ')');
      const sep = sepAttr === undefined ? '|' : sepAttr;
      const elems = getChildren(node, 'e').map((el) => convertNode(el).trim());
      return `\\left${beg}${elems.join(sep ? ` ${sep} ` : ' ')}\\right${end}`;
    }

    case 'acc': {
      const accPr = getChild(node, 'accPr');
      const chr = accPr ? getChild(accPr, 'chr')?.attrs.val : undefined;
      const cmd = ACCENT_MAP[chr || '\u0302'] || '\\hat';
      const base = convertChildren(getChild(node, 'e')).trim();
      return `${cmd}{${base}}`;
    }

    case 'bar': {
      const barPr = getChild(node, 'barPr');
      const pos = barPr ? getChild(barPr, 'pos')?.attrs.val : 'top';
      const base = convertChildren(getChild(node, 'e')).trim();
      return pos === 'bot' ? `\\underline{${base}}` : `\\overline{${base}}`;
    }

    case 'func': {
      const rawName = convertChildren(getChild(node, 'fName')).trim();
      const cleanName = rawName.replace(/^\\mathrm\{([^}]+)\}$/, '$1').trim();
      const arg = convertChildren(getChild(node, 'e')).trim();
      if (KNOWN_FUNCS.has(cleanName)) {
        return `\\${cleanName} ${arg}`;
      }
      return `${rawName} ${arg}`;
    }

    case 'limLow': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const lim = convertChildren(getChild(node, 'lim')).trim();
      const cleanBase = base.replace(/^\\mathrm\{([^}]+)\}$/, '$1').trim();
      if (cleanBase === 'lim' || cleanBase === '\\lim') {
        return `\\lim_{${lim}}`;
      }
      return `\\underset{${lim}}{${base}}`;
    }

    case 'limUpp': {
      const base = convertChildren(getChild(node, 'e')).trim();
      const lim = convertChildren(getChild(node, 'lim')).trim();
      return `\\overset{${lim}}{${base}}`;
    }

    case 'groupChr': {
      const pr = getChild(node, 'groupChrPr');
      const chr = pr ? getChild(pr, 'chr')?.attrs.val : undefined;
      const pos = pr ? getChild(pr, 'pos')?.attrs.val : undefined;
      const base = convertChildren(getChild(node, 'e')).trim();
      if (chr === '⏞' || pos === 'top') return `\\overbrace{${base}}`;
      return `\\underbrace{${base}}`;
    }

    case 'eqArr': {
      const rows = getChildren(node, 'e').map((el) => convertNode(el).trim()).filter(Boolean);
      return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
    }

    case 'm': {
      const rows = getChildren(node, 'mr').map((mr) =>
        getChildren(mr, 'e').map((cell) => convertNode(cell).trim()).join(' & ')
      );
      return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`;
    }

    case 'borderBox': {
      const base = convertChildren(getChild(node, 'e')).trim();
      return `\\boxed{${base}}`;
    }

    // Properties & non-rendered metadata nodes
    case 'oMathParaPr':
    case 'rPr':
    case 'fPr':
    case 'radPr':
    case 'sSubPr':
    case 'sSupPr':
    case 'sSubSupPr':
    case 'sPrePr':
    case 'naryPr':
    case 'dPr':
    case 'accPr':
    case 'barPr':
    case 'funcPr':
    case 'limLowPr':
    case 'limUppPr':
    case 'groupChrPr':
    case 'eqArrPr':
    case 'mPr':
    case 'boxPr':
    case 'borderBoxPr':
    case 'phantPr':
    case 'ctrlPr':
      return '';

    default:
      return convertChildren(node);
  }
}

/**
 * Convert an OMML XML snippet (<m:oMathPara>...</m:oMathPara> or <m:oMath>...</m:oMath>)
 * into a clean KaTeX-ready LaTeX string.
 */
export function ommlToLatex(ommlXml: string): string {
  const tree = parseXmlFragment(ommlXml);
  return convertNode(tree)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scans Word document.xml for top-level <*:oMathPara> (display math) and standalone <*:oMath> (inline math),
 * converts each to LaTeX, and replaces it in the XML with a plain <w:r><w:t>TOKEN</w:t></w:r> marker
 * so Mammoth preserves exact positioning inside paragraphs, lists, and table cells.
 */
export function replaceOmmlInWordXml(xml: string): {
  xml: string;
  formulas: ExtractedMathToken[];
} {
  if (!/oMath\b|oMathPara\b/.test(xml)) {
    return { xml, formulas: [] };
  }

  const formulas: ExtractedMathToken[] = [];
  const openRe = /<([a-zA-Z0-9_-]+:)?(oMathPara|oMath)(?=[\s/>])/g;

  let out = '';
  let cursor = 0;

  while (cursor < xml.length) {
    openRe.lastIndex = cursor;
    const m = openRe.exec(xml);
    if (!m) {
      out += xml.slice(cursor);
      break;
    }

    const start = m.index;
    const prefix = m[1] || '';
    const tagLocal = m[2]; // 'oMathPara' or 'oMath'
    const fullTag = `${prefix}${tagLocal}`;

    // Find the matching closing tag accounting for nesting
    const openTagEnd = xml.indexOf('>', start);
    if (openTagEnd === -1) {
      out += xml.slice(cursor);
      break;
    }

    let end = openTagEnd + 1;
    if (xml[openTagEnd - 1] !== '/') {
      const nestedRe = new RegExp(`<(\\/?)${fullTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s/>])`, 'g');
      nestedRe.lastIndex = openTagEnd + 1;
      let depth = 1;
      let nm: RegExpExecArray | null;
      while ((nm = nestedRe.exec(xml)) !== null) {
        const tagEnd = xml.indexOf('>', nm.index);
        if (tagEnd === -1) break;
        if (nm[1] === '/') {
          depth--;
          if (depth === 0) {
            end = tagEnd + 1;
            break;
          }
        } else if (xml[tagEnd - 1] !== '/') {
          depth++;
        }
        nestedRe.lastIndex = tagEnd + 1;
      }
      if (depth !== 0) {
        // Malformed XML safety fallback
        out += xml.slice(cursor, openTagEnd + 1);
        cursor = openTagEnd + 1;
        continue;
      }
    }

    out += xml.slice(cursor, start);
    const snippet = xml.slice(start, end);
    const latex = ommlToLatex(snippet);

    if (latex) {
      const display = tagLocal === 'oMathPara';
      const idx = formulas.length;
      const token = display ? `MOXUMATHBLOCK${idx}END` : `MOXUMATHINLINE${idx}END`;
      formulas.push({ token, latex, display });
      out += `<w:r><w:t xml:space="preserve">${token}</w:t></w:r>`;
    }

    cursor = end;
  }

  return { xml: out, formulas };
}
