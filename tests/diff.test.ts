import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWordDiff } from '../shared/wordDiff';

test('highlights exact changed Chinese words instead of whole paragraph', () => {
  const oldText = '传统目录会迅速失控，导致版本混乱。';
  const newText = '传统文件夹会迅速失控，导致版本混乱。';
  const res = computeWordDiff(oldText, newText);

  const dels = res.chunks.filter((c) => c.type === 'del').map((c) => c.text).join('');
  const adds = res.chunks.filter((c) => c.type === 'add').map((c) => c.text).join('');
  assert.equal(dels, '目录');
  assert.equal(adds, '文件夹');
  assert.equal(res.removedChars, 2);
  assert.equal(res.addedChars, 3);
});

test('handles mixed Chinese and English word changes accurately', () => {
  const oldText = '使用 SQLite 存储本地草稿。';
  const newText = '使用本地优先 SQLite 与 MCP 存储草稿。';
  const res = computeWordDiff(oldText, newText);

  assert.ok(res.chunks.some((c) => c.type === 'equal' && c.text.includes('SQLite')));
  assert.ok(res.chunks.some((c) => c.type === 'add' && c.text.includes('MCP')));
});
