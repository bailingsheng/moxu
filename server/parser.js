import crypto from 'node:crypto';
import path from 'node:path';
import mammoth from 'mammoth';

export const TEXT_EXTS = new Set([
  '.md', '.markdown', '.txt', '.json', '.js', '.mjs', '.cjs',
  '.ts', '.tsx', '.jsx', '.py', '.css', '.scss', '.html', '.htm',
  '.xml', '.yaml', '.yml', '.toml', '.ini', '.env', '.tex',
  '.csv', '.tsv', '.sql', '.sh', '.ps1', '.bat', '.log', '.rst', '.org'
]);

export const IMAGE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'
]);

export const SUPPORTED_WATCH_EXTS = new Set([
  ...TEXT_EXTS,
  ...IMAGE_EXTS,
  '.docx',
  '.pdf'
]);

export function guessMimeType(ext) {
  const e = (ext || '').toLowerCase();
  const map = {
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

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function decodeUploadedFilename(originalName) {
  if (!originalName) return '未命名草稿.md';
  // Multer sometimes decodes UTF-8 filenames as latin1
  try {
    const converted = Buffer.from(originalName, 'latin1').toString('utf8');
    // Heuristic: if converted contains valid CJK or non-garbled chars and original looks mojibake
    if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(converted) && !/[\u4e00-\u9fff]/.test(originalName)) {
      return converted;
    }
  } catch {
    // ignore
  }
  return originalName;
}

export async function parseFileBuffer(buffer, fileName) {
  const ext = path.extname(fileName || '').toLowerCase() || '.md';
  const mimeType = guessMimeType(ext);
  const hash = sha256(buffer);
  const size = buffer.length;

  if (ext === '.docx') {
    let contentText = '';
    let renderedHtml = '';
    try {
      const [htmlRes, textRes] = await Promise.all([
        mammoth.convertToHtml({ buffer }),
        mammoth.extractRawText({ buffer }),
      ]);
      renderedHtml = htmlRes.value || '';
      contentText = (textRes.value || '').trim();
    } catch (err) {
      contentText = `[Word 文档解析提示: ${err.message}]`;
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

  // Default to UTF-8 text if known text ext or looks mostly UTF-8 text
  const isKnownText = TEXT_EXTS.has(ext);
  if (isKnownText || isLikelyText(buffer)) {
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

function isLikelyText(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 2048));
  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false;
    if (b < 7 || (b > 14 && b < 32)) suspicious++;
  }
  return sample.length === 0 || suspicious / sample.length < 0.05;
}
