import { describe, expect, it } from 'vitest';
import {
  highlightCodeBlock,
  highlightJson,
  highlightPlainProtocol,
  looksLikeJson,
} from '../../src/modules/comic/utils/codeHighlight';

/** 文本节点里的引号经 escapeHtml 后是 &quot;，断言时按转义后的形态写。 */
const Q = '&quot;';

describe('codeHighlight · JSON 上色', () => {
  it('键 / 字符串 / 数字 / 字面量 / 结构符号各归各类', () => {
    const html = highlightJson('{"名称": "林小雨", "数量": 3, "启用": true, "别名": null}');
    expect(html).toContain('<span class="tok-punct">{</span>');
    expect(html).toContain(`<span class="tok-key">${Q}名称${Q}</span>`);
    expect(html).toContain(`<span class="tok-string">${Q}林小雨${Q}</span>`);
    expect(html).toContain('<span class="tok-number">3</span>');
    expect(html).toContain('<span class="tok-literal">true</span>');
    expect(html).toContain('<span class="tok-literal">null</span>');
  });

  it('冒号后的字符串算值、冒号前的算键（不能被引号顺序骗到）', () => {
    const html = highlightJson('{"a": {"b": "c"}}');
    // 两个键都在冒号前
    expect(html.match(/tok-key/g)).toHaveLength(2);
    expect(html).toContain(`<span class="tok-string">${Q}c${Q}</span>`);
  });

  it('容忍非严格骨架：占位值、中文键、省略号都能上色且原样保留', () => {
    const source = '{\n  "服装": { "廓形": "H直筒", "……": "14 键齐全" }\n}';
    const html = highlightJson(source);
    expect(html).toContain(`${Q}……${Q}`);
    expect(html).toContain(`${Q}14 键齐全${Q}`);
    // 换行与缩进不能被吃掉（可读性的来源）
    expect(html).toContain('\n  ');
  });

  it('转义 HTML：内容里的标签与引号不会穿透成真标签', () => {
    const html = highlightJson('{"注入": "<script>alert(1)</script>", "引号": "a\\"b"}');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    // 转义后的引号在字符串 token 里保持完整
    expect(html).toContain('tok-string');
  });

  it('负数与小数归为数字', () => {
    const html = highlightJson('{"a": -1.5, "b": 0.25}');
    expect(html).toContain('<span class="tok-number">-1.5</span>');
    expect(html).toContain('<span class="tok-number">0.25</span>');
  });

  it('键名里的转义引号不会把 token 切断', () => {
    const html = highlightJson('{"a\\"b": "v"}');
    // 键与值各自完整成 token：键里出现的是转义后的 &quot;，中间那条反斜杠仍在
    expect(html).toContain(`tok-key">${Q}a\\${Q}b${Q}</span>`);
    expect(html).toContain(`tok-string">${Q}v${Q}</span>`);
  });
});

describe('codeHighlight · 入口分派与纯文本骨架', () => {
  it('looksLikeJson 按首个非空白字符判断', () => {
    expect(looksLikeJson('  {"a": 1}')).toBe(true);
    expect(looksLikeJson('\n[1, 2]')).toBe(true);
    expect(looksLikeJson('## 资产名｜状态名')).toBe(false);
    expect(looksLikeJson('')).toBe(false);
  });

  it('纯文本骨架：标题行上色，正文不上色', () => {
    const html = highlightPlainProtocol('## 资产名｜状态名\n正文一行');
    expect(html).toContain('<span class="tok-heading">## 资产名｜状态名</span>');
    expect(html).toContain('正文一行');
    expect(html).not.toContain('tok-key');
  });

  it('highlightCodeBlock 按内容自动分派', () => {
    expect(highlightCodeBlock('{"a": 1}')).toContain('tok-key');
    expect(highlightCodeBlock('## 标题')).toContain('tok-heading');
    expect(highlightCodeBlock('')).toBe('');
  });

  it('纯文本骨架同样转义 HTML', () => {
    const html = highlightPlainProtocol('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});