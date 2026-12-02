import { describe, expect, it } from 'vitest';
import { TEMPLATE_PARSE_GUIDES, templateParseGuide } from '../../src/modules/comic/services/templateParseGuide';
import { highlightCodeBlock, looksLikeJson } from '../../src/modules/comic/utils/codeHighlight';
import type { TemplateType } from '../../src/modules/comic/types';

/**
 * 指引样例 ⇒ 高亮的联动回归：设置页弹窗直接渲染 `highlightCodeBlock(structure/sample)`，
 * 若某个环节的样例从 JSON 改成纯文本（或反之），这里能立刻发现「没有 token」的退化。
 */
describe('解析指引的高亮产物', () => {
  const entries = Object.entries(TEMPLATE_PARSE_GUIDES) as Array<[TemplateType, NonNullable<ReturnType<typeof templateParseGuide>>]>;

  it('每个环节的 structure 与 sample 都能产出高亮 token', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const [type, guide] of entries) {
      for (const [label, source] of [['structure', guide.structure], ['sample', guide.sample]] as const) {
        expect(source.trim(), `${type}.${label} 为空`).not.toBe('');
        const html = highlightCodeBlock(source);
        expect(html, `${type}.${label} 没有产出任何 token`).toMatch(/tok-(key|heading)/);
      }
    }
  });

  it('JSON 类指引的键上色、值不会漏进 plain 文本里', () => {
    const jsonTypes = entries.filter(([, guide]) => looksLikeJson(guide.structure));
    expect(jsonTypes.length).toBeGreaterThan(0);
    for (const [type, guide] of jsonTypes) {
      const html = highlightCodeBlock(guide.sample);
      expect(html, `${type} 样例缺 key token`).toContain('tok-key');
      expect(html, `${type} 样例缺字符串 token`).toContain('tok-string');
    }
  });

  it('资产绘画提示词的骨架是纯文本协议：只上标题色', () => {
    const guide = templateParseGuide('asset-prompt')!;
    expect(looksLikeJson(guide.structure)).toBe(false);
    const html = highlightCodeBlock(guide.structure);
    expect(html).toContain('tok-heading');
    expect(html).not.toContain('tok-key');
  });
});