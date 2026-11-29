import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_MODULES,
  TEMPLATE_TYPE_META,
  templateModuleLabel,
  templateTypeGroups,
  templateTypeLabel,
  templateTypeShortLabel,
} from '../../src/modules/comic/services/templateTypeMeta';
import { LONG_STORY_TEMPLATE_TYPES } from '../../src/modules/comic/services/promptTemplateRegistry';
import type { TemplateType } from '../../src/modules/comic/types';

/**
 * 模板类型元数据是设置页三处展示的唯一事实来源。
 * 这里只锁两件事：**一个类型都不能漏**、**漫画工作台的顺序就是流水线顺序**。
 */

describe('templateTypeMeta · 完整性', () => {
  it('漫画工作台的类型集合与注册表一致（新增类型必须同时登记）', () => {
    const fromMeta = TEMPLATE_TYPE_META.filter(meta => meta.module === 'long-story').map(meta => meta.type).sort();
    const fromRegistry = [...LONG_STORY_TEMPLATE_TYPES].sort();
    expect(fromMeta).toEqual(fromRegistry);
  });

  it('每个类型都有唯一的 label / shortLabel，且分组都存在', () => {
    const types = TEMPLATE_TYPE_META.map(meta => meta.type);
    expect(new Set(types).size).toBe(types.length);

    const moduleKeys = new Set(TEMPLATE_MODULES.map(module => module.key));
    for (const meta of TEMPLATE_TYPE_META) {
      expect(meta.label.trim()).not.toBe('');
      expect(meta.shortLabel.trim()).not.toBe('');
      expect(meta.shortLabel.length).toBeLessThanOrEqual(8);
      expect(moduleKeys.has(meta.module)).toBe(true);
    }
  });

  it('分组顺序：漫画工作台 → 公用 → 单篇项目，空分组不出现', () => {
    const groups = templateTypeGroups();
    expect(groups.map(group => group.key)).toEqual(['long-story', 'shared', 'single-project']);
    expect(groups.every(group => group.items.length > 0)).toBe(true);
  });
});

describe('templateTypeMeta · 漫画工作台顺序', () => {
  it('按流水线排列：原文分析 → 漫画剧本 → 资产提取 → 资产绘画 → 分镜 → 分镜资产绑定 → 画面描述（逐镜 / 整章）', () => {
    const pipeline = TEMPLATE_TYPE_META.filter(meta => meta.module === 'long-story').map(meta => meta.type);
    expect(pipeline).toEqual([
      'analysis',
      'script',
      'extract',
      'asset-prompt',
      'storyboard',
      'panel-cast',
      'panel-prompt',
      'panel-prompt-chapter',
    ]);
  });

  it('显示名可直接用于界面，未知类型回落为原始值', () => {
    expect(templateTypeLabel('analysis')).toBe('原文分析模板');
    expect(templateTypeShortLabel('panel-prompt-chapter')).toBe('画面描述·整章');
    expect(templateModuleLabel('long-story')).toBe('漫画工作台');
    expect(templateTypeLabel('unknown' as TemplateType)).toBe('unknown');
  });
});
