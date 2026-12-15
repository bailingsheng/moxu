import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const MCP_ENTRY = path.resolve(process.cwd(), 'dist-electron', 'mcp-server.cjs');

test('MCP stdio server saves drafts, versions, files, searches, and emits sync signal', async () => {
  assert.ok(fs.existsSync(MCP_ENTRY), 'dist-electron/mcp-server.cjs must be built before running MCP test');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftdesk-mcp-test-'));
  const sampleFile = path.join(tmpDir, '实验方案_修订版2.md');
  fs.writeFileSync(sampleFile, '# 实验方案\n这是通过 MCP save_file 直接输出的文档内容。', 'utf8');

  const child = spawn(process.execPath, [MCP_ENTRY, '--data-dir', tmpDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map<number, (val: unknown) => void>();
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  });

  let seq = 1;
  const rpc = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = seq++;
      const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg as Record<string, unknown>);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const init = await rpc('initialize', { protocolVersion: '2025-03-26' });
    assert.equal((init.result as { serverInfo: { name: string } }).serverInfo.name, 'draftdesk-workbench');

    const toolsRes = await rpc('tools/list');
    const toolNames = ((toolsRes.result as { tools: { name: string }[] }).tools).map((t) => t.name);
    assert.ok(toolNames.includes('save_draft'));
    assert.ok(toolNames.includes('save_file'));

    // 1. Save draft v1
    const d1Res = await rpc('tools/call', {
      name: 'save_draft',
      arguments: {
        title: 'AI直出测试文档',
        content: '# 第一版\n由 Antigravity 直出生成',
        ai_model: 'Antigravity',
        note: '初稿直出',
      },
    });
    const d1 = JSON.parse(((d1Res.result as { content: { text: string }[] }).content[0]).text);
    assert.equal(d1.action, 'document_created');
    assert.equal(d1.version_label, 'v1');

    // 2. Save draft v2 under same title -> auto version increment!
    const d2Res = await rpc('tools/call', {
      name: 'save_draft',
      arguments: {
        title: 'AI直出测试文档',
        content: '# 第二版\n新增详细章节',
        ai_model: 'Claude',
        note: '二稿扩写',
      },
    });
    const d2 = JSON.parse(((d2Res.result as { content: { text: string }[] }).content[0]).text);
    assert.equal(d2.action, 'version_added');
    assert.equal(d2.document_id, d1.document_id);
    assert.equal(d2.version_label, 'v2');

    // 3. Archive a local file directly via save_file
    const f1Res = await rpc('tools/call', {
      name: 'save_file',
      arguments: {
        file_path: sampleFile,
        ai_model: 'Antigravity',
      },
    });
    const f1 = JSON.parse(((f1Res.result as { content: { text: string }[] }).content[0]).text);
    assert.equal(f1.title, '实验方案');
    assert.equal(f1.version_label, 'v1');

    // 4. Verify real-time sync signal was written
    const sigPath = path.join(tmpDir, '.sync-signal');
    assert.ok(fs.existsSync(sigPath));
    const sig = JSON.parse(fs.readFileSync(sigPath, 'utf8'));
    assert.equal(sig.source, 'ai-mcp');

    // 5. Search historical content
    const searchRes = await rpc('tools/call', {
      name: 'search_drafts',
      arguments: { q: '新增详细章节' },
    });
    const search = JSON.parse(((searchRes.result as { content: { text: string }[] }).content[0]).text);
    assert.equal(search.total, 1);
    assert.equal(search.results[0].version_label, 'v2');
  } finally {
    child.stdin.end();
    child.kill();
    rl.close();
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
