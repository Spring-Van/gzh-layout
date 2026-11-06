import { describe, expect, it } from 'vitest';
import {
  mergeTemplateVariables,
  parseTemplate,
  renderTemplate,
} from '../../src/features/prompt-studio/services/promptTemplate';

describe('模板变量位置的本地检查（VariableDialog 用）', () => {
  it('占位符独占一行时不报位置问题', () => {
    const { variables, issues } = parseTemplate('【章节原文】\n{{章节原文}}\n正文里写「章节原文」。');
    expect(variables.map(item => item.name)).toEqual(['章节原文']);
    expect(issues.some(issue => issue.id === 'inline')).toBe(false);
    expect(issues.some(issue => issue.id === 'repeated')).toBe(false);
  });

  it('占位符嵌在句子里给出提醒', () => {
    const { issues } = parseTemplate('若{{章节原文}}长度为0，则终止。');
    const found = issues.find(issue => issue.id === 'inline');
    expect(found?.level).toBe('warn');
    expect(found?.message).toContain('{{章节原文}}');
  });

  it('同一变量重复占位只给提示，不拦填写', () => {
    const { variables, issues } = parseTemplate('{{素材}}\n正文\n{{素材}}');
    expect(variables[0]).toEqual({ name: '素材', count: 2 });
    expect(issues.find(issue => issue.id === 'repeated')?.level).toBe('info');
  });

  it('填过的变量会被替换，没填的保持占位符', () => {
    expect(renderTemplate('{{a}} 和 {{b}}', { a: '甲' })).toBe('甲 和 {{b}}');
  });
});

describe('多份模板的变量并集（版本对比）', () => {
  it('同名变量只出现一次，但记下出现在两份里', () => {
    const merged = mergeTemplateVariables([
      '【章节】\n{{章节原文}}\n按规则处理',
      '【原文】\n{{章节原文}}\n输出分镜',
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toEqual({ name: '章节原文', count: 2, sources: [0, 1] });
  });

  it('各自独有的变量分开记来源', () => {
    const merged = mergeTemplateVariables(['{{a}}\n{{b}}', '{{b}}']);
    expect(merged.map(item => [item.name, item.count, item.sources])).toEqual([
      ['a', 1, [0]],
      ['b', 2, [0, 1]],
    ]);
  });

  it('并集按首次出现排序，不因第二份的书写顺序打乱', () => {
    const merged = mergeTemplateVariables(['{{b}}', '{{a}}\n{{b}}']);
    expect(merged.map(item => item.name)).toEqual(['b', 'a']);
  });

  it('一份值可以分别渲染进两份正文', () => {
    const values = { 章节原文: '第一章内容' };
    expect(renderTemplate('经过：\n{{章节原文}}', values)).toBe('经过：\n第一章内容');
    expect(renderTemplate('原文：\n{{章节原文}}', values)).toBe('原文：\n第一章内容');
  });
});
