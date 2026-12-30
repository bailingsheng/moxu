import katex from 'katex';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

function renderLatex(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return latex;
  }
}

/**
 * Sanitizes parsed Office HTML (.docx / .xlsx / .pptx) and hydrates
 * .moxu-math-block / .moxu-math-inline placeholders with KaTeX.
 */
export function renderRichHtmlWithMath(rawHtml: string): string {
  if (!rawHtml) return '';
  const sanitized = DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['data-latex'],
  });

  if (!sanitized.includes('moxu-math-')) {
    return sanitized;
  }

  const container = document.createElement('div');
  container.innerHTML = sanitized;

  container.querySelectorAll<HTMLElement>('.moxu-math-block, .moxu-math-inline').forEach((el) => {
    const latex = el.getAttribute('data-latex') || '';
    if (!latex.trim()) return;
    const displayMode = el.classList.contains('moxu-math-block');
    el.innerHTML = renderLatex(latex, displayMode);
    el.removeAttribute('data-latex');
  });

  return container.innerHTML;
}

const COPY_ICON_SVG =
  '<svg class="moxu-code-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const CHECK_ICON_SVG =
  '<svg class="moxu-code-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const WRAP_ICON_SVG =
  '<svg class="moxu-code-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><path d="M3 12h15a3 3 0 1 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" y1="18" x2="10" y2="18"/></svg>';

function escapeAttrHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function enhanceCodeBlocksHtml(safeHtml: string): string {
  if (!safeHtml || !safeHtml.includes('<pre')) return safeHtml;
  // Match top-level sanitized <pre><code ...>...</code></pre> or <pre>...</pre>
  return safeHtml.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, (preHtml) => {
    const langMatch = preHtml.match(/<code\b[^>]*\bclass="[^"]*\blanguage-([a-zA-Z0-9_+#.-]+)"/i);
    const lang = langMatch ? langMatch[1] : '';
    const langBadge = lang ? `<span class="moxu-codeblock-lang">${escapeAttrHtml(lang)}</span>` : '<span class="moxu-codeblock-lang"></span>';
    return (
      `<div class="moxu-codeblock">` +
      `<div class="moxu-codeblock-head">` +
      langBadge +
      `<div class="moxu-codeblock-actions">` +
      `<button type="button" class="moxu-code-btn moxu-code-wrap" data-code-action="wrap" aria-pressed="true" title="切换自动换行 / 横向滚动">${WRAP_ICON_SVG}<span>不换行</span></button>` +
      `<button type="button" class="moxu-code-btn moxu-code-copy" data-code-action="copy" title="复制整块内容">${COPY_ICON_SVG}<span>复制</span></button>` +
      `</div>` +
      `</div>` +
      preHtml +
      `</div>`
    );
  });
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Delegated click handler for .moxu-codeblock toolbar buttons (Copy & Wrap toggle).
 */
export function handleProseCodeAction(
  event: { target: EventTarget | null },
  onCopied?: (msg: string) => void
): void {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return;
  const btn = target.closest<HTMLButtonElement>('button[data-code-action]');
  if (!btn) return;
  const block = btn.closest<HTMLElement>('.moxu-codeblock');
  if (!block) return;

  const action = btn.getAttribute('data-code-action');
  if (action === 'wrap') {
    const nowNoWrap = block.classList.toggle('is-nowrap');
    btn.setAttribute('aria-pressed', String(!nowNoWrap));
    const label = btn.querySelector('span');
    if (label) label.textContent = nowNoWrap ? '自动换行' : '不换行';
    return;
  }

  if (action === 'copy') {
    const codeEl = block.querySelector('pre code') || block.querySelector('pre');
    const raw = (codeEl?.textContent || '').replace(/\r?\n$/, '');
    void writeTextToClipboard(raw).then((ok) => {
      if (!ok) {
        onCopied?.('复制失败，请手动选中复制');
        return;
      }
      btn.classList.add('is-copied');
      btn.innerHTML = `${CHECK_ICON_SVG}<span>已复制</span>`;
      const prevTimer = Number(btn.dataset.resetTimer || '0');
      if (prevTimer) window.clearTimeout(prevTimer);
      const timerId = window.setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.innerHTML = `${COPY_ICON_SVG}<span>复制</span>`;
        delete btn.dataset.resetTimer;
      }, 1600);
      btn.dataset.resetTimer = String(timerId);
      onCopied?.('已复制代码块内容');
    });
  }
}

/**
 * Renders Markdown with KaTeX math support ($$...$$, \[...\], $...$, \(...\))
 * while keeping fenced code blocks and inline code spans untouched.
 */
export function renderMarkdownWithMath(markdown: string): string {
  if (!markdown) return '';

  const codePlaceholders: string[] = [];
  const mathItems: { token: string; latex: string; display: boolean }[] = [];

  // 1. Protect fenced code blocks (supports 3+ backticks/tildes, nested fences, and empty blocks)
  let text = markdown.replace(
    /(^|\r?\n)([ \t]*)(`{3,}|~{3,})[^\r\n]*\r?\n(?:(?:[\s\S]*?\r?\n)?[ \t]*\3+[ \t]*(?=\r?\n|$)|[\s\S]*$)/g,
    (full, lead: string) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(full.slice(lead.length));
      return `${lead}MOXUCODEBLOCK${idx}END`;
    }
  );

  text = text.replace(/`[^`\n]+`/g, (codeSpan) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(codeSpan);
    return `MOXUCODEINLINE${idx}END`;
  });

  // 2. Protect escaped \$ so prices like \$100 stay literal
  text = text.replace(/\\\$/g, 'MOXULITERALDOLLAR');

  // 3. Extract display math: $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const idx = mathItems.length;
    const token = `MOXUMDMATHBLOCK${idx}END`;
    mathItems.push({ token, latex: expr, display: true });
    return `\n\n${token}\n\n`;
  });

  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => {
    const idx = mathItems.length;
    const token = `MOXUMDMATHBLOCK${idx}END`;
    mathItems.push({ token, latex: expr, display: true });
    return `\n\n${token}\n\n`;
  });

  // 4. Extract inline math: \(...\) and $...$ (avoiding "$ 50" spaces & pure currency)
  text = text.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => {
    const idx = mathItems.length;
    const token = `MOXUMDMATHINLINE${idx}END`;
    mathItems.push({ token, latex: expr, display: false });
    return token;
  });

  text = text.replace(/(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, (full, expr: string) => {
    // Skip obvious bare currency spans like "$100 to $200" (starts with digit and contains spaces + words)
    if (/^\d[\d.,]*\s+/.test(expr)) return full;
    const idx = mathItems.length;
    const token = `MOXUMDMATHINLINE${idx}END`;
    mathItems.push({ token, latex: expr, display: false });
    return token;
  });

  // 5. Restore protected code spans & literal dollars before Marked runs
  text = text.replace(/MOXULITERALDOLLAR/g, '$');
  text = text.replace(/MOXUCODEINLINE(\d+)END/g, (_m, i: string) => codePlaceholders[Number(i)] || '');
  text = text.replace(/MOXUCODEBLOCK(\d+)END/g, (_m, i: string) => codePlaceholders[Number(i)] || '');

  const rawHtml = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
  let safeHtml = DOMPurify.sanitize(rawHtml);

  // 6. Hydrate KaTeX after DOMPurify sanitization
  for (const item of mathItems) {
    const rendered = renderLatex(item.latex, item.display);
    if (item.display) {
      const blockHtml = `<div class="moxu-math-block">${rendered}</div>`;
      const pRe = new RegExp(`<p>\\s*${item.token}\\s*</p>`, 'g');
      safeHtml = safeHtml.replace(pRe, () => blockHtml);
      safeHtml = safeHtml.replaceAll(item.token, () => blockHtml);
    } else {
      const inlineHtml = `<span class="moxu-math-inline">${rendered}</span>`;
      safeHtml = safeHtml.replaceAll(item.token, () => inlineHtml);
    }
  }

  // 7. Wrap sanitized code blocks with clean copy & wrap toolbar
  return enhanceCodeBlocksHtml(safeHtml);
}
