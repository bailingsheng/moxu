import JSZip from 'jszip';
import mammoth from 'mammoth';
import { decodeXmlEntities, ommlToLatex, replaceOmmlInWordXml } from './ommlToLatex.js';

export interface OfficeParseOutput {
  contentText: string;
  renderedHtml: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Parses a .docx buffer with full Word OMML (<m:oMath> / <m:oMathPara>) equation preservation.
 * Formulas are converted to LaTeX and embedded as semantic placeholders in renderedHtml
 * (<div class="moxu-math-block" data-latex="..."> / <span class="moxu-math-inline" data-latex="...">)
 * for KaTeX rendering, and as $$...$$ / $...$ in contentText for Diff & full-text search.
 */
export async function parseDocxBuffer(buffer: Buffer): Promise<OfficeParseOutput> {
  let workingBuffer = buffer;
  let formulas: { token: string; latex: string; display: boolean }[] = [];

  try {
    const zip = await JSZip.loadAsync(buffer);
    const docEntry = zip.file('word/document.xml');
    if (docEntry) {
      const xml = await docEntry.async('string');
      if (/oMath\b|oMathPara\b/.test(xml)) {
        const replaced = replaceOmmlInWordXml(xml);
        if (replaced.formulas.length > 0) {
          formulas = replaced.formulas;
          zip.file('word/document.xml', replaced.xml);
          workingBuffer = await zip.generateAsync({ type: 'nodebuffer' });
        }
      }
    }
  } catch {
    // Fall back to original buffer if ZIP preprocessing fails
    workingBuffer = buffer;
    formulas = [];
  }

  const [htmlRes, textRes] = await Promise.all([
    mammoth.convertToHtml({ buffer: workingBuffer }),
    mammoth.extractRawText({ buffer: workingBuffer }),
  ]);

  let renderedHtml = htmlRes.value || '';
  let contentText = (textRes.value || '').trim();

  if (formulas.length > 0) {
    for (const f of formulas) {
      const attrVal = escapeHtml(f.latex);
      if (f.display) {
        const blockHtml = `<div class="moxu-math-block" data-latex="${attrVal}"></div>`;
        // Replace standalone paragraph wrapping the block token cleanly so we don't nest <div> inside <p>
        const pTokenRe = new RegExp(`<p[^>]*>\\s*${f.token}\\s*</p>`, 'g');
        renderedHtml = renderedHtml.replace(pTokenRe, () => blockHtml);
        renderedHtml = renderedHtml.replaceAll(f.token, () => blockHtml);
        contentText = contentText.replaceAll(f.token, () => `$$ ${f.latex} $$`);
      } else {
        const inlineHtml = `<span class="moxu-math-inline" data-latex="${attrVal}"></span>`;
        renderedHtml = renderedHtml.replaceAll(f.token, () => inlineHtml);
        contentText = contentText.replaceAll(f.token, () => `$${f.latex}$`);
      }
    }
  }

  return { contentText, renderedHtml };
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function extractTagText(xml: string, localTag: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${localTag}>`, 'g');
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out += decodeXmlEntities(m[1]);
  }
  return out;
}

/**
 * Parses an .xlsx workbook into multi-sheet HTML tables and searchable tab-separated text.
 */
export async function parseXlsxBuffer(buffer: Buffer): Promise<OfficeParseOutput> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Parse shared strings
  const sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siRe = /<(?:[a-zA-Z0-9_-]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?si>/g;
    let m: RegExpExecArray | null;
    while ((m = siRe.exec(ssXml)) !== null) {
      sharedStrings.push(extractTagText(m[1], 't'));
    }
  }

  // 2. Discover sheets in workbook order
  const sheets: { name: string; path: string }[] = [];
  const wbFile = zip.file('xl/workbook.xml');
  const relsFile = zip.file('xl/_rels/workbook.xml.rels');
  if (wbFile && relsFile) {
    const [wbXml, relsXml] = await Promise.all([wbFile.async('string'), relsFile.async('string')]);
    const relMap = new Map<string, string>();
    const relRe = /<Relationship\b[^>]*>/g;
    let rm: RegExpExecArray | null;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const idM = /\bId="([^"]+)"/.exec(rm[0]);
      const targetM = /\bTarget="([^"]+)"/.exec(rm[0]);
      if (idM && targetM) {
        const target = targetM[1].replace(/^\/+/, '');
        relMap.set(idM[1], target.startsWith('xl/') ? target : `xl/${target}`);
      }
    }

    const sheetRe = /<(?:[a-zA-Z0-9_-]+:)?sheet\b[^>]*>/g;
    let sm: RegExpExecArray | null;
    while ((sm = sheetRe.exec(wbXml)) !== null) {
      const nameM = /\bname="([^"]+)"/.exec(sm[0]);
      const ridM = /\b(?:r:)?id="([^"]+)"/.exec(sm[0]);
      if (nameM && ridM && relMap.has(ridM[1])) {
        sheets.push({ name: decodeXmlEntities(nameM[1]), path: relMap.get(ridM[1])! });
      }
    }
  }

  if (sheets.length === 0) {
    const found = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(/\d+/.exec(a)?.[0] || 0);
        const nb = Number(/\d+/.exec(b)?.[0] || 0);
        return na - nb;
      });
    found.forEach((p, idx) => sheets.push({ name: `Sheet ${idx + 1}`, path: p }));
  }

  const MAX_ROWS = 200;
  const MAX_COLS = 40;
  const htmlParts: string[] = [];
  const textParts: string[] = [];

  for (const sheet of sheets) {
    const entry = zip.file(sheet.path);
    if (!entry) continue;
    const xml = await entry.async('string');

    const rows: string[][] = [];
    let maxColCount = 0;
    let totalRowCount = 0;

    const rowRe = /<(?:[a-zA-Z0-9_-]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?row>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(xml)) !== null) {
      totalRowCount++;
      if (rows.length >= MAX_ROWS) continue;

      const rowXml = rm[1];
      const cells: string[] = [];
      let nextCol = 0;
      const cellRe = /<(?:[a-zA-Z0-9_-]+:)?c\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rowXml)) !== null) {
        const attrs = cm[1];
        const body = cm[2];
        const refM = /\br="([A-Z]+)\d+"/i.exec(attrs);
        const colIdx = refM ? colLettersToIndex(refM[1].toUpperCase()) : nextCol;
        nextCol = colIdx + 1;
        if (colIdx >= MAX_COLS) continue;

        const typeM = /\bt="([^"]+)"/.exec(attrs);
        const cellType = typeM ? typeM[1] : '';
        let val = '';

        if (cellType === 's') {
          const vRaw = extractTagText(body, 'v').trim();
          const ssIdx = Number(vRaw);
          val = Number.isInteger(ssIdx) && sharedStrings[ssIdx] !== undefined ? sharedStrings[ssIdx] : vRaw;
        } else if (cellType === 'inlineStr') {
          val = extractTagText(body, 't');
        } else if (cellType === 'b') {
          val = extractTagText(body, 'v').trim() === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = extractTagText(body, 'v');
        }

        while (cells.length < colIdx) cells.push('');
        cells[colIdx] = val;
      }

      // Skip completely empty trailing rows
      if (cells.some((c) => c.trim() !== '')) {
        maxColCount = Math.max(maxColCount, cells.length);
        rows.push(cells);
      }
    }

    if (rows.length === 0) {
      htmlParts.push(
        `<section class="moxu-sheet-block"><h3 class="moxu-sheet-title">${escapeHtml(sheet.name)}</h3><p class="moxu-sheet-empty">（空工作表）</p></section>`
      );
      continue;
    }

    const headerRow = rows[0];
    const bodyRows = rows.slice(1);
    const colSpan = Math.max(1, maxColCount);

    const thCells = Array.from({ length: colSpan }, (_, c) => `<th>${escapeHtml(headerRow[c] ?? '')}</th>`).join('');
    const trRows = bodyRows
      .map(
        (r) =>
          `<tr>${Array.from({ length: colSpan }, (_, c) => `<td>${escapeHtml(r[c] ?? '')}</td>`).join('')}</tr>`
      )
      .join('');

    const truncatedNote =
      totalRowCount > MAX_ROWS
        ? `<div class="moxu-sheet-note">仅展示前 ${MAX_ROWS} 行（共 ${totalRowCount} 行），点击右上角「用表格打开」查看完整数据。</div>`
        : '';

    htmlParts.push(
      `<section class="moxu-sheet-block"><h3 class="moxu-sheet-title">${escapeHtml(sheet.name)}</h3><div class="moxu-table-wrap"><table><thead><tr>${thCells}</tr></thead><tbody>${trRows}</tbody></table></div>${truncatedNote}</section>`
    );

    const sheetText = [
      `=== ${sheet.name} ===`,
      ...rows.map((r) => r.join('\t')),
    ].join('\n');
    textParts.push(sheetText);
  }

  return {
    contentText: textParts.join('\n\n').trim(),
    renderedHtml: htmlParts.join('\n'),
  };
}

function renderPptParagraph(pXml: string): { html: string; text: string } {
  // Handle both regular text runs (<a:t>) and embedded Office Math (<m:oMath>) in order
  const tokenRe = /<(?:[a-zA-Z0-9_-]+:)?oMath\b[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?oMath>|<(?:[a-zA-Z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?t>/g;
  let html = '';
  let text = '';
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(pXml)) !== null) {
    if (m[1] !== undefined) {
      const seg = decodeXmlEntities(m[1]);
      html += escapeHtml(seg);
      text += seg;
    } else {
      const latex = ommlToLatex(m[0]);
      if (latex) {
        html += `<span class="moxu-math-inline" data-latex="${escapeHtml(latex)}"></span>`;
        text += `$${latex}$`;
      }
    }
  }
  return { html: html.trim(), text: text.trim() };
}

/**
 * Parses a .pptx presentation into slide-by-slide HTML cards (text, tables, OMML equations)
 * and clean outline text for full-text search & version Diff.
 */
export async function parsePptxBuffer(buffer: Buffer): Promise<OfficeParseOutput> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(/slide(\d+)\.xml/i.exec(a)?.[1] || 0);
      const nb = Number(/slide(\d+)\.xml/i.exec(b)?.[1] || 0);
      return na - nb;
    });

  const htmlSlides: string[] = [];
  const textSlides: string[] = [];

  for (let idx = 0; idx < slidePaths.length; idx++) {
    const xml = await zip.file(slidePaths[idx])!.async('string');
    const slideNo = idx + 1;

    const bodyHtmlParts: string[] = [];
    const slideTextLines: string[] = [];
    let slideTitleHtml = '';
    let slideTitleText = '';

    // Extract text boxes / shapes (<p:sp>)
    const spRe = /<p:sp\b[\s\S]*?<\/p:sp>/g;
    let sm: RegExpExecArray | null;
    while ((sm = spRe.exec(xml)) !== null) {
      const spXml = sm[0];
      const isTitleShape = /<p:ph\b[^>]*\btype="(?:title|ctrTitle)"/.test(spXml);
      const pRe = /<a:p\b[\s\S]*?<\/a:p>/g;
      let pm: RegExpExecArray | null;
      while ((pm = pRe.exec(spXml)) !== null) {
        const parsed = renderPptParagraph(pm[0]);
        if (!parsed.text) continue;
        if (isTitleShape && !slideTitleText) {
          slideTitleHtml = parsed.html;
          slideTitleText = parsed.text;
        } else {
          bodyHtmlParts.push(`<p>${parsed.html}</p>`);
          slideTextLines.push(parsed.text);
        }
      }
    }

    // Extract tables (<a:tbl>)
    const tblRe = /<a:tbl\b[\s\S]*?<\/a:tbl>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tblRe.exec(xml)) !== null) {
      const tblXml = tm[0];
      const rowsHtml: string[] = [];
      const trRe = /<a:tr\b[\s\S]*?<\/a:tr>/g;
      let trm: RegExpExecArray | null;
      let rowIndex = 0;
      while ((trm = trRe.exec(tblXml)) !== null) {
        const cellTag = rowIndex === 0 ? 'th' : 'td';
        const cellsHtml: string[] = [];
        const cellsText: string[] = [];
        const tcRe = /<a:tc\b[\s\S]*?<\/a:tc>/g;
        let tcm: RegExpExecArray | null;
        while ((tcm = tcRe.exec(trm[0])) !== null) {
          const ps: string[] = [];
          const pts: string[] = [];
          const pRe = /<a:p\b[\s\S]*?<\/a:p>/g;
          let pm: RegExpExecArray | null;
          while ((pm = pRe.exec(tcm[0])) !== null) {
            const parsed = renderPptParagraph(pm[0]);
            if (parsed.text) {
              ps.push(parsed.html);
              pts.push(parsed.text);
            }
          }
          cellsHtml.push(`<${cellTag}>${ps.join('<br/>')}</${cellTag}>`);
          cellsText.push(pts.join(' '));
        }
        rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
        if (cellsText.some(Boolean)) slideTextLines.push(cellsText.join('\t'));
        rowIndex++;
      }
      if (rowsHtml.length > 0) {
        bodyHtmlParts.push(`<div class="moxu-table-wrap"><table>${rowsHtml.join('')}</table></div>`);
      }
    }

    const headingHtml = slideTitleHtml ? `<h3 class="moxu-slide-title">${slideTitleHtml}</h3>` : '';
    const innerHtml =
      headingHtml || bodyHtmlParts.length > 0
        ? `${headingHtml}${bodyHtmlParts.join('\n')}`
        : '<p class="moxu-sheet-empty">（本页仅含图形或空白内容）</p>';

    htmlSlides.push(
      `<section class="moxu-slide-card"><div class="moxu-slide-badge">第 ${slideNo} 页 / 共 ${slidePaths.length} 页</div>${innerHtml}</section>`
    );

    const headerLine = slideTitleText ? `--- 第 ${slideNo} 页：${slideTitleText} ---` : `--- 第 ${slideNo} 页 ---`;
    textSlides.push([headerLine, ...slideTextLines].join('\n'));
  }

  return {
    contentText: textSlides.join('\n\n').trim(),
    renderedHtml: htmlSlides.join('\n'),
  };
}
