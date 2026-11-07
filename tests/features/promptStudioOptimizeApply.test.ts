import { describe, expect, it } from 'vitest';
import { applyOptimizeChanges } from '../../src/features/prompt-studio/services/promptStudioService';

const BASE = `# Goal
写一份周报

# Output
不超过 300 字
`;

describe('优化结果落地：patch 与 rebuild', () => {
  it('patch：只替换能精确匹配的片段，未匹配的保留原文', () => {
    const result = applyOptimizeChanges(BASE, {
      mode: 'patch',
      rebuild: null,
      changes: [
        { segment: 'Output', before: '不超过 300 字', after: '正文不超过 300 字；超出先删例子', reason: '加可判定约束' },
        { segment: 'Rules', before: '不存在的片段', after: 'X', reason: '匹配不到' },
      ],
    });
    expect(result.rebuilt).toBe(false);
    expect(result.applied).toBe(1);
    expect(result.content).toContain('正文不超过 300 字；超出先删例子');
    expect(result.content).not.toContain('X');
  });

  it('rebuild：整篇替换，忽略片段改动', () => {
    const result = applyOptimizeChanges(BASE, {
      mode: 'rebuild',
      rebuild: '# Goal\n产出周报\n',
      changes: [{ segment: 'Goal', before: '写一份周报', after: '产出周报', reason: '细化' }],
    });
    expect(result.rebuilt).toBe(true);
    expect(result.applied).toBe(1);
    expect(result.content).toBe('# Goal\n产出周报');
  });

  it('mode 缺失的旧快照按 patch 处理，不会误清正文', () => {
    const result = applyOptimizeChanges(BASE, {
      changes: [{ segment: 'Goal', before: '写一份周报', after: '产出周报', reason: '细化' }],
    });
    expect(result.rebuilt).toBe(false);
    expect(result.content).toContain('产出周报');
    expect(result.content).toContain('# Output');
  });

  it('rebuild 但正文为空时退回 patch，不产生空结果', () => {
    const result = applyOptimizeChanges(BASE, {
      mode: 'rebuild',
      rebuild: '   ',
      changes: [{ segment: 'Goal', before: '写一份周报', after: '产出周报', reason: '细化' }],
    });
    expect(result.rebuilt).toBe(false);
    expect(result.content).toContain('产出周报');
  });
});
