import test from 'node:test';
import assert from 'node:assert/strict';
import type { VersionItem } from '../shared/types';
import { computeVersionGraphLayout } from '../shared/graphLayout';

function makeVer(partial: Partial<VersionItem> & { id: string; version_number: number; version_label: string }): VersionItem {
  return {
    document_id: 'doc_1',
    parent_version_id: null,
    ai_model: 'Claude',
    prompt: '',
    note: '',
    content_text: '',
    rendered_html: '',
    file_name: `${partial.version_label}.md`,
    file_ext: '.md',
    mime_type: 'text/markdown',
    file_size: 100,
    blob_hash: partial.id,
    is_binary: 0,
    created_at: `2026-12-16T0${partial.version_number}:00:00.000Z`,
    ...partial,
  };
}

test('ai-lanes layout places versions horizontally by depth and vertically by AI swimlane with zero overlap', () => {
  const versions: VersionItem[] = [
    makeVer({ id: 'v1', version_number: 1, version_label: 'v1', ai_model: 'ChatGPT' }),
    makeVer({ id: 'v2', version_number: 2, version_label: 'v2', parent_version_id: 'v1', ai_model: 'Claude' }),
    makeVer({ id: 'v2b', version_number: 3, version_label: 'v2.1', parent_version_id: 'v2', ai_model: 'Gemini' }),
    makeVer({ id: 'v3', version_number: 4, version_label: 'v3', parent_version_id: 'v2', ai_model: 'Claude' }),
  ];

  const layout = computeVersionGraphLayout(versions, 'ai-lanes');
  assert.equal(layout.lanes.length, 3);
  assert.deepEqual(
    layout.lanes.map((l) => l.label),
    ['ChatGPT', 'Claude', 'Gemini']
  );
  assert.equal(layout.edges.length, 3);

  const byId = new Map(layout.nodes.map((n) => [n.version.id, n]));
  assert.equal(byId.get('v1')!.col, 0);
  assert.equal(byId.get('v2')!.col, 1);
  assert.equal(byId.get('v2b')!.col, 2);
  assert.equal(byId.get('v3')!.col, 2);
  // v2b (Gemini) and v3 (Claude) are in different vertical lanes
  assert.notEqual(byId.get('v2b')!.y, byId.get('v3')!.y);
});

test('branch-tree layout keeps main trunk on row 0 and steps side branches cleanly below', () => {
  const versions: VersionItem[] = [
    makeVer({ id: 'v1', version_number: 1, version_label: 'v1' }),
    makeVer({ id: 'v2', version_number: 2, version_label: 'v2', parent_version_id: 'v1' }),
    makeVer({ id: 'v2b', version_number: 3, version_label: 'v2.1', parent_version_id: 'v2' }),
    makeVer({ id: 'v3', version_number: 4, version_label: 'v3', parent_version_id: 'v2' }),
  ];

  const layout = computeVersionGraphLayout(versions, 'branch-tree');
  const byId = new Map(layout.nodes.map((n) => [n.version.id, n]));
  assert.equal(byId.get('v1')!.row, 0);
  assert.equal(byId.get('v2')!.row, 0);
  assert.equal(byId.get('v3')!.row, 0);
  assert.equal(byId.get('v2b')!.row, 1);
});
