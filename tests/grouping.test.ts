import test from 'node:test';
import assert from 'node:assert/strict';
import { groupFilesIntoDocuments, normalizeFileNameForGrouping } from '../shared/grouping';

test('normalizes Chinese messy draft & final suffixes into a single base title', () => {
  const samples = [
    '年度研究综述报告_初稿.docx',
    '年度研究综述报告_排版修订版123.docx',
    '年度研究综述报告_最终提交版.docx',
    '年度研究综述报告_最终提交版456.docx',
    '年度研究综述报告_精简版.111docx.docx',
    '年度研究综述报告_降AIGC版.docx',
    '年度研究综述报告_低AI终版.docx',
  ];

  const bases = samples.map((s) => normalizeFileNameForGrouping(s).baseTitle);
  for (const b of bases) {
    assert.equal(b, '年度研究综述报告');
  }
});

test('normalizes English AI model and version suffixes cleanly', () => {
  assert.equal(normalizeFileNameForGrouping('Q4_Roadmap_v1.md').baseTitle, 'Q4_Roadmap');
  assert.equal(normalizeFileNameForGrouping('Q4_Roadmap_v2.1_final.md').baseTitle, 'Q4_Roadmap');
  assert.equal(normalizeFileNameForGrouping('Q4_Roadmap_claude (2).md').baseTitle, 'Q4_Roadmap');
});

test('groups scattered files chronologically from oldest to newest', () => {
  const files = [
    { name: '项目方案_最终版.md', lastModified: 3000 },
    { name: '项目方案_初稿.md', lastModified: 1000 },
    { name: '项目方案_Claude修订版.md', lastModified: 2000 },
    { name: '会议纪要_v1.md', lastModified: 1500 },
  ];

  const groups = groupFilesIntoDocuments(files);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].title, '项目方案');
  assert.deepEqual(
    groups[0].items.map((i) => i.name),
    ['项目方案_初稿.md', '项目方案_Claude修订版.md', '项目方案_最终版.md']
  );
  assert.equal(groups[1].title, '会议纪要');
});
