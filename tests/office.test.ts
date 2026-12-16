import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import katex from 'katex';
import { ommlToLatex, replaceOmmlInWordXml } from '../shared/ommlToLatex.js';
import { parseDocxBuffer, parsePptxBuffer, parseXlsxBuffer } from '../shared/officeParser.js';

test('ommlToLatex converts fractions, subscripts, superscripts, radicals, nary, delimiters, and Greek letters into valid KaTeX', () => {
  const fracOmml = `
    <m:oMathPara>
      <m:oMath>
        <m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>ITC</m:t></m:r>
        <m:r><m:t>=</m:t></m:r>
        <m:f>
          <m:num><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>ΔR</m:t></m:r></m:num>
          <m:den><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>ΔT</m:t></m:r></m:den>
        </m:f>
        <m:r><m:t>=</m:t></m:r>
        <m:sSub>
          <m:e><m:r><m:t>α</m:t></m:r></m:e>
          <m:sub><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>f</m:t></m:r></m:sub>
        </m:sSub>
        <m:r><m:t>+</m:t></m:r>
        <m:sSub>
          <m:e><m:r><m:t>α</m:t></m:r></m:e>
          <m:sub><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>m</m:t></m:r></m:sub>
        </m:sSub>
      </m:oMath>
    </m:oMathPara>`;

  const latex = ommlToLatex(fracOmml);
  assert.ok(latex.includes('\\frac{'));
  assert.ok(latex.includes('\\Delta'));
  assert.ok(latex.includes('\\mathrm{ITC}'));
  assert.ok(latex.includes('\\alpha'));
  // Must compile strictly in KaTeX with zero errors
  const rendered = katex.renderToString(latex, { displayMode: true, throwOnError: true });
  assert.ok(rendered.includes('katex'));

  const advancedOmml = `
    <m:oMath>
      <m:nary>
        <m:naryPr><m:chr m:val="∫"/></m:naryPr>
        <m:sub><m:r><m:t>0</m:t></m:r></m:sub>
        <m:sup><m:r><m:t>∞</m:t></m:r></m:sup>
        <m:e>
          <m:rad>
            <m:e><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup><m:r><m:t>+1</m:t></m:r></m:e>
          </m:rad>
          <m:d>
            <m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr>
            <m:e><m:sPre><m:sub><m:r><m:t>5</m:t></m:r></m:sub><m:sup><m:r><m:t>10</m:t></m:r></m:sup><m:e><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>B</m:t></m:r></m:e></m:sPre></m:e>
          </m:d>
        </m:e>
      </m:nary>
    </m:oMath>`;

  const advLatex = ommlToLatex(advancedOmml);
  assert.ok(advLatex.includes('\\int_{0}^{\\infty}'));
  assert.ok(advLatex.includes('\\sqrt{'));
  assert.ok(advLatex.includes('\\left('));
  const advRendered = katex.renderToString(advLatex, { displayMode: true, throwOnError: true });
  assert.ok(advRendered.includes('katex'));
});

test('parseDocxBuffer preserves Word OMML display & inline equations in renderedHtml and contentText', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
       <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
       <Default Extension="xml" ContentType="application/xml"/>
       <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
     </Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
     <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
       <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
     </Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                 xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
       <w:body>
         <w:p>
           <w:r><w:t>内联公式测试：</w:t></w:r>
           <m:oMath><m:r><m:t>k</m:t></m:r><m:r><m:t>=</m:t></m:r><m:r><m:t>1</m:t></m:r></m:oMath>
         </w:p>
         <w:p>
           <m:oMathPara>
             <m:oMath>
               <m:r><m:t>ρ</m:t></m:r>
               <m:r><m:t>=</m:t></m:r>
               <m:f>
                 <m:num><m:r><m:t>k-1</m:t></m:r></m:num>
                 <m:den><m:r><m:t>k</m:t></m:r></m:den>
               </m:f>
             </m:oMath>
           </m:oMathPara>
         </w:p>
       </w:body>
     </w:document>`
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const parsed = await parseDocxBuffer(buf);

  assert.ok(parsed.renderedHtml.includes('class="moxu-math-inline"'));
  assert.ok(parsed.renderedHtml.includes('class="moxu-math-block"'));
  assert.ok(parsed.renderedHtml.includes('\\frac{k-1}{k}'));
  assert.ok(parsed.contentText.includes('内联公式测试'));
  assert.ok(parsed.contentText.includes('$$'));
  assert.ok(parsed.contentText.includes('\\frac{k-1}{k}'));
});

test('replaceOmmlInWordXml handles unprefixed <oMath> tags safely', () => {
  const xml = '<w:p><oMath><f><num><r><t>a</t></r></num><den><r><t>b</t></r></den></f></oMath></w:p>';
  const { xml: out, formulas } = replaceOmmlInWordXml(xml);
  assert.equal(formulas.length, 1);
  assert.equal(formulas[0].latex, '\\frac{a}{b}');
  assert.ok(out.includes(formulas[0].token));
});

test('parseXlsxBuffer extracts sheet names, shared strings, and HTML table', async () => {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
       <sheets><sheet name="实验数据" sheetId="1" r:id="rId1"/></sheets>
     </workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
       <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
     </Relationships>`
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<sst><si><t>温度(℃)</t></si><si><t>反应性(pcm)</t></si></sst>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet><sheetData>
       <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
       <row r="2"><c r="A2"><v>290</v></c><c r="B2"><v>-15.2</v></c></row>
     </sheetData></worksheet>`
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const parsed = await parseXlsxBuffer(buf);

  assert.ok(parsed.renderedHtml.includes('实验数据'));
  assert.ok(parsed.renderedHtml.includes('<th>温度(℃)</th>'));
  assert.ok(parsed.renderedHtml.includes('<td>-15.2</td>'));
  assert.ok(parsed.contentText.includes('290\t-15.2'));
});

test('parsePptxBuffer extracts slide cards, titles, bullets, and embedded math', async () => {
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
       <p:cSld><p:spTree>
         <p:sp>
           <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
           <p:txBody><a:p><a:r><a:t>慢化剂温度系数汇报</a:t></a:r></a:p></p:txBody>
         </p:sp>
         <p:sp>
           <p:nvSpPr><p:nvPr/></p:nvSpPr>
           <p:txBody>
             <a:p>
               <a:r><a:t>定义式：</a:t></a:r>
               <m:oMath><m:f><m:num><m:r><m:t>Δρ</m:t></m:r></m:num><m:den><m:r><m:t>ΔT</m:t></m:r></m:den></m:f></m:oMath>
             </a:p>
           </p:txBody>
         </p:sp>
       </p:spTree></p:cSld>
     </p:sld>`
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const parsed = await parsePptxBuffer(buf);

  assert.ok(parsed.renderedHtml.includes('moxu-slide-card'));
  assert.ok(parsed.renderedHtml.includes('慢化剂温度系数汇报'));
  assert.ok(parsed.renderedHtml.includes('moxu-math-inline'));
  assert.ok(parsed.renderedHtml.includes('\\frac{\\Delta \\rho}{\\Delta T}'));
  assert.ok(parsed.contentText.includes('慢化剂温度系数汇报'));
});
