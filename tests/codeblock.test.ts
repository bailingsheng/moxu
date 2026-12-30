import test from 'node:test';
import assert from 'node:assert/strict';
import { enhanceCodeBlocksHtml } from '../src/mathRender.js';

test('enhanceCodeBlocksHtml wraps fenced code blocks with language badge, wrap toggle, and copy button', () => {
  const input =
    '<h2>一、主开发提示词</h2>' +
    '<pre><code class="language-markdown">你是一名资深前端工程师，请完整实现《炎霜双子：元素神殿》（工程名 ember-frost-temple）。\n</code></pre>' +
    '<pre><code>plain prompt line without language tag\n</code></pre>';

  const out = enhanceCodeBlocksHtml(input);
  assert.match(out, /<div class="moxu-codeblock">/);
  assert.match(out, /<span class="moxu-codeblock-lang">markdown<\/span>/);
  assert.match(out, /data-code-action="wrap"/);
  assert.match(out, /data-code-action="copy"/);
  assert.equal((out.match(/class="moxu-codeblock"/g) || []).length, 2);
  assert.ok(out.includes('《炎霜双子：元素神殿》'));
});

test('enhanceCodeBlocksHtml leaves prose without pre tags untouched', () => {
  const html = '<p>普通段落与 <code>行内代码</code> 不应被改写。</p>';
  assert.equal(enhanceCodeBlocksHtml(html), html);
});
