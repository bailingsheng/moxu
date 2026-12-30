import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BrowserWindow } from 'electron';

const execFileAsync = promisify(execFile);

export interface PdfExportResult {
  engine: 'word' | 'wps' | 'excel' | 'powerpoint' | 'libreoffice' | 'chromium';
  engineLabel: string;
}

export interface PdfExportInput {
  buffer: Buffer;
  fileExt: string;
  fileName: string;
  renderedHtml?: string;
  contentText?: string;
  outputPdfPath: string;
  cssHref?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createTempStem(): string {
  return path.join(os.tmpdir(), `moxu_pdf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
}

async function runPowerShellScript(script: string, timeoutMs = 45000): Promise<void> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout: timeoutMs, windowsHide: true }
  );
}

async function convertViaWindowsWordCom(
  srcPath: string,
  dstPath: string,
  progId: 'Word.Application' | 'KWPS.Application' | 'wps.Application'
): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  // Paths are guaranteed pure ASCII temp paths (no quoting or Unicode COM issues)
  const script = `
$ErrorActionPreference = 'Stop'
$app = $null
$doc = $null
try {
  $app = New-Object -ComObject '${progId}'
  $app.Visible = $false
  try { $app.DisplayAlerts = 0 } catch {}
  $doc = $app.Documents.Open('${srcPath}', $false, $true)
  $doc.ExportAsFixedFormat('${dstPath}', 17)
} finally {
  if ($doc -ne $null) {
    try { $doc.Close($false) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) } catch {}
  }
  if ($app -ne $null) {
    try { $app.Quit($false) } catch { try { $app.Quit() } catch {} }
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch {}
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
`;
  try {
    await runPowerShellScript(script);
    return fs.existsSync(dstPath) && fs.statSync(dstPath).size > 200;
  } catch {
    return false;
  }
}

async function convertViaWindowsExcelCom(srcPath: string, dstPath: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const script = `
$ErrorActionPreference = 'Stop'
$app = $null
$wb = $null
try {
  $app = New-Object -ComObject 'Excel.Application'
  $app.Visible = $false
  try { $app.DisplayAlerts = $false } catch {}
  $wb = $app.Workbooks.Open('${srcPath}', 0, $true)
  $wb.ExportAsFixedFormat(0, '${dstPath}')
} finally {
  if ($wb -ne $null) {
    try { $wb.Close($false) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) } catch {}
  }
  if ($app -ne $null) {
    try { $app.Quit() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch {}
  }
}
`;
  try {
    await runPowerShellScript(script);
    return fs.existsSync(dstPath) && fs.statSync(dstPath).size > 200;
  } catch {
    return false;
  }
}

async function convertViaWindowsPptCom(srcPath: string, dstPath: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const script = `
$ErrorActionPreference = 'Stop'
$app = $null
$pres = $null
try {
  $app = New-Object -ComObject 'PowerPoint.Application'
  $pres = $app.Presentations.Open('${srcPath}', -1, 0, 0)
  $pres.SaveAs('${dstPath}', 32)
} finally {
  if ($pres -ne $null) {
    try { $pres.Close() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) } catch {}
  }
  if ($app -ne $null) {
    try { $app.Quit() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch {}
  }
}
`;
  try {
    await runPowerShellScript(script);
    return fs.existsSync(dstPath) && fs.statSync(dstPath).size > 200;
  } catch {
    return false;
  }
}

async function convertViaLibreOffice(srcPath: string, outDir: string, expectedPdfPath: string): Promise<boolean> {
  const candidates =
    process.platform === 'darwin'
      ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice', 'soffice']
      : process.platform === 'win32'
        ? [
            'soffice',
            'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
            'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
          ]
        : ['soffice', 'libreoffice'];

  for (const bin of candidates) {
    try {
      await execFileAsync(
        bin,
        ['--headless', '--convert-to', 'pdf', '--outdir', outDir, srcPath],
        { timeout: 45000, windowsHide: true }
      );
      if (fs.existsSync(expectedPdfPath) && fs.statSync(expectedPdfPath).size > 200) {
        return true;
      }
    } catch {
      // Try next binary candidate
    }
  }
  return false;
}

/**
 * Fallback & Markdown/text PDF exporter using Electron's built-in Chromium printToPDF engine.
 * Renders clean A4 black-on-white print typography (including KaTeX equations when HTML is provided).
 */
export async function renderHtmlToPdfViaChromium(
  bodyHtml: string,
  title: string,
  outputPdfPath: string,
  cssHref = ''
): Promise<void> {
  const linkTag = cssHref ? `<link rel="stylesheet" href="${escapeHtml(cssHref)}" />` : '';
  const htmlDoc = `<!doctype html>
<html lang="zh-CN" data-theme="light" data-style="swiss">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  ${linkTag}
  <style>
    @page { size: A4; margin: 18mm 18mm 20mm 18mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      height: auto !important;
      overflow: visible !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: "SimSun", "Songti SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif !important;
      font-size: 11.5pt !important;
      line-height: 1.75 !important;
    }
    .prose-content {
      max-width: none !important;
      color: #000000 !important;
    }
    h1, h2, h3, h4 { color: #000000 !important; page-break-after: avoid; margin: 1em 0 0.5em; }
    h1 { font-size: 17pt; }
    h2 { font-size: 14pt; }
    h3 { font-size: 12.5pt; }
    p { margin: 0 0 0.7em; color: #000000 !important; }
    pre {
      white-space: pre-wrap;
      word-break: break-word;
      font-family: "Cascadia Code", "Consolas", monospace;
      font-size: 9.5pt;
      padding: 10px 12px;
      border: 1px solid #d4d4d8;
      border-radius: 4px;
      background: #fafafa;
      color: #000000 !important;
    }
    .moxu-codeblock-head { display: none !important; }
    .moxu-codeblock { border: none !important; background: transparent !important; margin: 0 !important; }
    code { font-family: "Cascadia Code", "Consolas", monospace; font-size: 0.92em; color: #000000 !important; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 10.5pt; }
    th, td { border: 1px solid #222222; padding: 5px 8px; text-align: left; color: #000000 !important; }
    th { font-weight: 600; background: #f4f4f5; }
    img { max-width: 100%; height: auto; }
    .katex { color: #000000 !important; }
    .moxu-math-block { margin: 10px 0; text-align: center; page-break-inside: avoid; }
    .moxu-slide-card {
      border: 1px solid #d4d4d8;
      border-radius: 6px;
      padding: 14px 16px;
      margin: 0 0 14px;
      page-break-inside: avoid;
      background: #ffffff !important;
    }
    .moxu-slide-badge { font-size: 9pt; color: #52525b; margin-bottom: 6px; }
  </style>
</head>
<body><article class="prose-content">${bodyHtml}</article></body>
</html>`;

  const tmpHtml = `${createTempStem()}.html`;
  fs.writeFileSync(tmpHtml, htmlDoc, 'utf8');

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    await win.loadFile(tmpHtml);
    await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready : Promise.resolve()').catch(() => {});
    await new Promise((r) => setTimeout(r, 120));
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    fs.writeFileSync(outputPdfPath, pdfBuffer);
  } finally {
    if (!win.isDestroyed()) win.destroy();
    try {
      fs.unlinkSync(tmpHtml);
    } catch {
      // ignore
    }
  }
}

/**
 * Exports any archived document version to a printable PDF.
 * Prefers native Office engines (Microsoft Word / WPS / Excel / PowerPoint / LibreOffice)
 * for pixel-identical Office pagination, falling back cleanly to Electron Chromium printToPDF.
 */
export async function exportDocumentToPdf(input: PdfExportInput): Promise<PdfExportResult> {
  const ext = (input.fileExt || '.md').toLowerCase();

  // If the file is already a PDF, just copy it directly
  if (ext === '.pdf') {
    fs.writeFileSync(input.outputPdfPath, input.buffer);
    return { engine: 'chromium', engineLabel: '原始 PDF' };
  }

  const isWord = ext === '.docx' || ext === '.doc';
  const isExcel = ext === '.xlsx' || ext === '.xls';
  const isPpt = ext === '.pptx' || ext === '.ppt';

  if (isWord || isExcel || isPpt) {
    const stem = createTempStem();
    const tmpSrc = `${stem}${ext}`;
    const tmpDst = `${stem}.pdf`;
    fs.writeFileSync(tmpSrc, input.buffer);

    try {
      if (isWord) {
        if (await convertViaWindowsWordCom(tmpSrc, tmpDst, 'Word.Application')) {
          fs.copyFileSync(tmpDst, input.outputPdfPath);
          return { engine: 'word', engineLabel: 'Microsoft Word 原生排版' };
        }
        if (
          (await convertViaWindowsWordCom(tmpSrc, tmpDst, 'KWPS.Application')) ||
          (await convertViaWindowsWordCom(tmpSrc, tmpDst, 'wps.Application'))
        ) {
          fs.copyFileSync(tmpDst, input.outputPdfPath);
          return { engine: 'wps', engineLabel: 'WPS Office 原生排版' };
        }
      } else if (isExcel) {
        if (await convertViaWindowsExcelCom(tmpSrc, tmpDst)) {
          fs.copyFileSync(tmpDst, input.outputPdfPath);
          return { engine: 'excel', engineLabel: 'Microsoft Excel 原生排版' };
        }
      } else if (isPpt) {
        if (await convertViaWindowsPptCom(tmpSrc, tmpDst)) {
          fs.copyFileSync(tmpDst, input.outputPdfPath);
          return { engine: 'powerpoint', engineLabel: 'Microsoft PowerPoint 原生排版' };
        }
      }

      if (await convertViaLibreOffice(tmpSrc, path.dirname(tmpSrc), tmpDst)) {
        fs.copyFileSync(tmpDst, input.outputPdfPath);
        return { engine: 'libreoffice', engineLabel: 'LibreOffice 原生排版' };
      }
    } finally {
      try {
        if (fs.existsSync(tmpSrc)) fs.unlinkSync(tmpSrc);
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(tmpDst)) fs.unlinkSync(tmpDst);
      } catch {
        // ignore
      }
    }
  }

  // Fallback for Markdown, plain text, or machines without Office/LibreOffice
  const bodyHtml = input.renderedHtml
    ? input.renderedHtml
    : `<pre>${escapeHtml(input.contentText || '')}</pre>`;
  await renderHtmlToPdfViaChromium(bodyHtml, input.fileName || '墨序导出', input.outputPdfPath, input.cssHref || '');
  return { engine: 'chromium', engineLabel: '内置打印排版引擎' };
}

/**
 * Copies a local file to the OS file clipboard (CF_HDROP on Windows, POSIX file on macOS)
 * so the user can press Ctrl+V directly inside WeChat, QQ, Explorer, or email clients
 * without ever saving a copy to the Desktop.
 */
export async function copyFileToSystemClipboard(filePath: string): Promise<void> {
  if (process.platform === 'win32') {
    const script = `
$ErrorActionPreference = 'Stop'
$p = $env:MOXU_CLIP_FILE
if (-not (Test-Path -LiteralPath $p)) { throw 'File not found' }
Add-Type -AssemblyName System.Windows.Forms
$col = New-Object System.Collections.Specialized.StringCollection
[void]$col.Add($p)
[System.Windows.Forms.Clipboard]::SetFileDropList($col)
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    await execFileAsync(
      'powershell.exe',
      ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        timeout: 12000,
        windowsHide: true,
        env: { ...process.env, MOXU_CLIP_FILE: filePath },
      }
    );
    return;
  }

  if (process.platform === 'darwin') {
    await execFileAsync(
      'osascript',
      ['-e', `set the clipboard to POSIX file ${JSON.stringify(filePath)}`],
      { timeout: 10000 }
    );
    return;
  }

  throw new Error('当前系统暂不支持复制文件到剪贴板，请使用拖出或另存为');
}
