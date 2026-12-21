import crypto from 'node:crypto';
import path from 'node:path';
import { parseDocxBuffer, parsePptxBuffer, parseXlsxBuffer } from '../shared/officeParser.js';

export const TEXT_EXTS = new Set([
  '.md', '.markdown', '.txt', '.json', '.js', '.mjs', '.cjs',
  '.ts', '.tsx', '.jsx', '.py', '.css', '.scss', '.html', '.htm',
  '.xml', '.yaml', '.yml', '.toml', '.ini', '.env', '.tex',
  '.csv', '.tsv', '.sql', '.sh', '.ps1', '.bat', '.log', '.rst', '.org',
]);

export const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp',
]);

export const OFFICE_EXTS = new Set(['.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt']);

export const SUPPORTED_WATCH_EXTS = new Set([
  ...TEXT_EXTS,
  ...IMAGE_EXTS,
  ...OFFICE_EXTS,
  '.pdf',
]);

export interface ParsedFileResult {
  contentText: string;
  renderedHtml: string;
  fileExt: string;
  mimeType: string;
  fileSize: number;
  blobHash: string;
  isBinary: number;
}

export function guessMimeType(ext: string): string {
  const e = (ext || '').toLowerCase();
  const map: Record<string, string> = {
    '.md': 'text/markdown; charset=utf-8',
    '.markdown': 'text/markdown; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.ts': 'text/typescript; charset=utf-8',
    '.py': 'text/x-python; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.doc': 'application/msword',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.bmp': 'image/bmp',
  };
  return map[e] || (TEXT_EXTS.has(e) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
}

export function sha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function decodeUploadedFilename(originalName: string | null | undefined): string {
  if (!originalName) return '未命名草稿.md';
  // Multer sometimes decodes UTF-8 filenames as latin1
  try {
    const converted = Buffer.from(originalName, 'latin1').toString('utf8');
    if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(converted) && !/[\u4e00-\u9fff]/.test(originalName)) {
      return converted;
    }
  } catch {
    // ignore
  }
  return originalName;
}

function isLikelyText(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 2048));
  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false;
    if (b < 7 || (b > 14 && b < 32)) suspicious++;
  }
  return sample.length === 0 || suspicious / sample.length < 0.05;
}

export async function parseFileBuffer(buffer: Buffer, fileName: string): Promise<ParsedFileResult> {
  const ext = path.extname(fileName || '').toLowerCase() || '.md';
  const mimeType = guessMimeType(ext);
  const hash = sha256(buffer);
  const size = buffer.length;

  if (ext === '.docx') {
    let contentText = '';
    let renderedHtml = '';
    try {
      const parsed = await parseDocxBuffer(buffer);
      renderedHtml = parsed.renderedHtml;
      contentText = parsed.contentText;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      contentText = `[Word 文档解析提示: ${msg}]`;
    }
    return {
      contentText,
      renderedHtml,
      fileExt: ext,
      mimeType,
      fileSize: size,
      blobHash: hash,
      isBinary: 1,
    };
  }

  if (ext === '.xlsx') {
    let contentText = '';
    let renderedHtml = '';
    try {
      const parsed = await parseXlsxBuffer(buffer);
      renderedHtml = parsed.renderedHtml;
      contentText = parsed.contentText;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      contentText = `[Excel 表格解析提示: ${msg}]`;
    }
    return {
      contentText,
      renderedHtml,
      fileExt: ext,
      mimeType,
      fileSize: size,
      blobHash: hash,
      isBinary: 1,
    };
  }

  if (ext === '.pptx') {
    let contentText = '';
    let renderedHtml = '';
    try {
      const parsed = await parsePptxBuffer(buffer);
      renderedHtml = parsed.renderedHtml;
      contentText = parsed.contentText;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      contentText = `[PPT 演示文稿解析提示: ${msg}]`;
    }
    return {
      contentText,
      renderedHtml,
      fileExt: ext,
      mimeType,
      fileSize: size,
      blobHash: hash,
      isBinary: 1,
    };
  }

  if (ext === '.pdf' || IMAGE_EXTS.has(ext)) {
    return {
      contentText: '',
      renderedHtml: '',
      fileExt: ext,
      mimeType,
      fileSize: size,
      blobHash: hash,
      isBinary: 1,
    };
  }

  if (TEXT_EXTS.has(ext) || isLikelyText(buffer)) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    return {
      contentText: text,
      renderedHtml: '',
      fileExt: ext,
      mimeType,
      fileSize: size,
      blobHash: hash,
      isBinary: 0,
    };
  }

  return {
    contentText: '',
    renderedHtml: '',
    fileExt: ext,
    mimeType,
    fileSize: size,
    blobHash: hash,
    isBinary: 1,
  };
}
