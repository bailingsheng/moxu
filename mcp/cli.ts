import fs from 'node:fs';
import path from 'node:path';
import { WorkbenchDatabase } from '../electron/database.js';
import { parseFileBuffer } from '../electron/parser.js';
import { normalizeFileNameForGrouping } from '../shared/grouping.js';

/**
 * Lightweight CLI for pushing local AI outputs directly into Moxu (墨序).
 *
 * Usage:
 *   node dist-electron/cli.cjs push <filePath> [--title "标题"] [--model "Gemini"] [--note "说明"] [--category "AI直出"] [--remove-source]
 */

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur.startsWith('--')) {
      const key = cur.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(cur);
    }
  }
  return { positional, flags };
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];
  if (cmd !== 'push' || !positional[1]) {
    console.log(
      'Usage: node dist-electron/cli.cjs push <filePath> [--title "Title"] [--model "Antigravity"] [--note "Note"] [--category "AI直出"] [--data-dir <dir>] [--remove-source]'
    );
    process.exit(cmd ? 1 : 0);
  }

  const envDir = process.env.MOXU_DATA_DIR || process.env.DRAFTDESK_DATA_DIR;
  const dataDir =
    typeof flags['data-dir'] === 'string'
      ? path.resolve(flags['data-dir'])
      : envDir
        ? path.resolve(envDir)
        : path.resolve(__dirname, '..', 'data');

  const filePath = path.resolve(positional[1]);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const store = new WorkbenchDatabase(dataDir);
  try {
    const buffer = fs.readFileSync(filePath);
    const fileName = path.basename(filePath);
    const parsed = await parseFileBuffer(buffer, fileName);
    const norm = normalizeFileNameForGrouping(fileName);
    const title = (typeof flags.title === 'string' && flags.title.trim()) || norm.baseTitle || fileName;
    const aiModel = (typeof flags.model === 'string' && flags.model.trim()) || 'AI直出';
    const note =
      (typeof flags.note === 'string' && flags.note.trim()) ||
      (norm.noteHint ? `${aiModel} 输出 · ${norm.noteHint}` : `由 ${aiModel} 输出保存`);
    const category = (typeof flags.category === 'string' && flags.category.trim()) || 'AI直出';

    const existing = store.findDocumentByTitle(title);
    if (existing) {
      const ver = store.addVersionToDocument({
        documentId: existing.id,
        aiModel,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
        setAsCurrent: true,
      });
      store.touchSyncSignal({
        type: 'version_created',
        documentId: existing.id,
        versionId: ver.id,
        title,
        versionLabel: ver.version_label,
        source: 'ai-cli',
      });
      console.log(JSON.stringify({ action: 'version_added', document_id: existing.id, version_id: ver.id, version_label: ver.version_label, title }));
    } else {
      const { docId, verId } = store.createDocumentWithVersion({
        title,
        category,
        status: 'draft',
        aiModel,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
      });
      store.touchSyncSignal({
        type: 'document_created',
        documentId: docId,
        versionId: verId,
        title,
        versionLabel: 'v1',
        source: 'ai-cli',
      });
      console.log(JSON.stringify({ action: 'document_created', document_id: docId, version_id: verId, version_label: 'v1', title }));
    }

    if (flags['remove-source'] === true) {
      fs.unlinkSync(filePath);
    }
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
