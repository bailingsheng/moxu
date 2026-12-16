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

/**
 * Renders Markdown with KaTeX math support ($$...$$, \[...\], $...$, \(...\))
 * while keeping fenced code blocks and inline code spans untouched.
 */
export function renderMarkdownWithMath(markdown: string): string {
  if (!markdown) return '';

  const codePlaceholders: string[] = [];
  const mathItems: { token: string; latex: string; display: boolean }[] = [];

  // 1. Protect fenced code blocks and inline code spans
  let text = markdown.replace(/(^|\n)(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, (_m, lead: string, block: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(block);
    return `${lead}MOXUCODEBLOCK${idx}END`;
  });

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

  return safeHtml;
}
