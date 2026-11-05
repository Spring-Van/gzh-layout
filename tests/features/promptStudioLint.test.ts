import { describe, expect, it } from 'vitest';
import { assessDelivery, lintPrompt } from '../../src/features/prompt-studio/services/promptLint';
import type { PromptReview } from '../../src/features/prompt-studio/types';

/** 符合契约的正文，用于验证门禁不会误报。 */
const contract = `# Goal
把访谈录音整理成决策纪要。
# Done
输出 3 个决策、每项责任人和截止时间，缺失项标注待确认。
# Context & Inputs
输入为访谈转写文本；文本为空时先要求补充。
# Method
1. 提取结论与待办。
2. 合并重复项并标注冲突。
# Rules
信息不足时标注「待确认」，不得编造责任人与日期。
# Output
输出 Markdown，300 字以内，中文。
# Check
自检：每个决策都有责任人和截止时间，或明确标注待确认。`;

/** 六维评分，便于验证交付门禁。 */
function review(total: number, blockers: string[] = []): PromptReview {
  return {
    total,
    level: total >= 90 ? '优秀' : total >= 75 ? '良好' : total >= 60 ? '合格' : '待完善',
    items: [
      { label: '目标与完成', score: Math.round(total * 0.2), max: 20, comment: '' },
      { label: '输入与背景', score: Math.round(total * 0.15), max: 15, comment: '' },
      { label: '方法与流程', score: Math.round(total * 0.2), max: 20, comment: '' },
      { label: '工具与证据', score: Math.round(total * 0.1), max: 10, comment: '' },
      { label: '约束与边界', score: Math.round(total * 0.15), max: 15, comment: '' },
      { label: '输出与验证', score: Math.round(total * 0.2), max: 20, comment: '' },
    ],
    advice: '',
    issues: [],
    blockers,
  };
}

describe('prompt lint', () => {
  it('把角色设定、占位符、未闭合变量、模糊词判为阻塞项', () => {
    const issues = lintPrompt('你是一位专家，请尽量【补充内容】，可用 {{主题} 生成结果。');
    expect(issues.map(issue => issue.id)).toEqual(
      expect.arrayContaining(['role-default', 'placeholder', 'unclosed-variable', 'vague', 'missing-output']),
    );
    expect(issues.filter(issue => issue.level === 'block')).toHaveLength(4);
  });

  it('成品提示词里的变量块与节标题不算未替换占位符', () => {
    const text = [
      '【分析范围】',
      '- 只归纳原文已经明确的信息，不要推测。',
      '【章节原文】',
      '{{章节原文}}',
      '【返回格式】',
      '只输出中文 Markdown；不确定的内容单独标注【存疑】。',
    ].join('\n')
    const issues = lintPrompt(text, 'structured')
    expect(issues.some(issue => issue.id === 'placeholder')).toBe(false)
  })

  it('给人填空的描述性模板仍然判为占位符', () => {
    const issues = lintPrompt('【一句话说明要达成的最终结果】\n按这个要求输出。', 'structured')
    expect(issues.find(issue => issue.id === 'placeholder')?.level).toBe('block')
  })

  it('骨架未知时缺输出契约只提醒不阻塞（优化模式判不出类型的口径）', () => {
    const issues = lintPrompt('把这段会议记录整理成待办清单。');
    const missing = issues.find(issue => issue.id === 'missing-output');
    expect(missing?.level).toBe('warn');
    expect(missing?.hint).toContain('未识别出提示词类型');
    expect(issues.filter(issue => issue.level === 'block')).toEqual([]);
  });

  it('已知文本骨架时缺输出契约仍是阻塞项', () => {
    const issues = lintPrompt('把这段会议记录整理成待办清单。', 'structured');
    expect(issues.find(issue => issue.id === 'missing-output')?.level).toBe('block');
  });

  it('角色对话骨架允许保留角色设定', () => {
    const issues = lintPrompt('你是一位独立书店的店员，熟悉店内每一本书。', 'persona');
    expect(issues.some(issue => issue.id === 'role-default')).toBe(false);
    expect(issues.filter(issue => issue.level === 'block')).toEqual([]);
  });

  it('对合规正文只给出低优先级提醒，不产生阻塞项', () => {
    const issues = lintPrompt(contract, 'structured');
    expect(issues.filter(issue => issue.level === 'block')).toEqual([]);
    expect(issues.filter(issue => issue.level === 'warn')).toEqual([]);
  });

  it('缺少分节结构时按骨架给出提醒', () => {
    const issues = lintPrompt('完成定义：输出结果。输出格式：中文。', 'structured');
    expect(issues.some(issue => issue.id === 'missing-structure')).toBe(true);
  });

  it('画面类提示词不按文本契约报缺失输出或自检', () => {
    const visual = '画面主体：一位在窗边读书的年轻人；构图与镜头：中景，主体居左；光线：清晨侧逆光。';
    const issues = lintPrompt(visual, 'visual');
    expect(issues.filter(issue => issue.level !== 'info')).toEqual([]);
    expect(assessDelivery(review(85), visual, false, 'visual').grade).toBe('deliverable');
  });

  it('把「先确认再输出」判为阻塞项：这种提示词永远停在提问', () => {
    const blocked = `# Rules
1. 前五项待确认事项在首次输出前逐项向用户确认；任一项未确认则停止在提问，不输出本章分镜。
# Output
首次输出前五项待确认事项未全部确认时，只提问并停止，不产出分镜。
输出格式为 Markdown，长度不限，中文。`;
    const issues = lintPrompt(blocked, 'structured');
    const pending = issues.find(issue => issue.id === 'pending-confirmation');
    expect(pending?.level).toBe('block');
    expect(assessDelivery(review(92), blocked, true, 'structured').grade).toBe('draft');
  });

  it('「信息不足按兜底继续」是合法写法，不误判为先确认', () => {
    const ok = `${contract}\n信息不足时按默认取值继续，不向用户确认；无法判断的字段标注为假设。`;
    const issues = lintPrompt(ok, 'structured');
    expect(issues.some(issue => issue.id === 'pending-confirmation')).toBe(false);
  });

  it('变量块：「说明行 + 占位符」是合法写法，不按未替换占位符拦下', () => {
    const block = `${contract}
# Inputs
【章节原文】
{{章节原文}}`;
    const issues = lintPrompt(block, 'structured');
    expect(issues.some(issue => issue.id === 'placeholder')).toBe(false);
    expect(issues.some(issue => issue.id === 'bare-variable')).toBe(false);
    expect(issues.filter(issue => issue.level !== 'info')).toEqual([]);
  });

  it('行内说明与列表标签都算说明', () => {
    const inline = `${contract}\n下面这段是用户提供的章节原文：{{章节原文}}`;
    expect(lintPrompt(inline, 'structured').some(issue => issue.id === 'bare-variable')).toBe(false);
    const listed = `${contract}\n- 【章节原文】\n- {{章节原文}}`;
    expect(lintPrompt(listed, 'structured').some(issue => issue.id === 'bare-variable')).toBe(false);
  });

  it('裸变量只提醒不拦交付，且指到具体变量名', () => {
    const raw = `${contract}\n{{章节原文}}`;
    const issues = lintPrompt(raw, 'structured');
    const bare = issues.find(issue => issue.id === 'bare-variable');
    expect(bare?.level).toBe('warn');
    expect(bare?.message).toContain('{{章节原文}}');
    expect(assessDelivery(review(85), raw, false, 'structured').grade).toBe('reviewable');
  });

  it('说明行与变量之间留空行仍按没有说明处理', () => {
    const spaced = `${contract}\n【章节原文】\n\n{{章节原文}}`;
    expect(lintPrompt(spaced, 'structured').some(issue => issue.id === 'bare-variable')).toBe(true);
  });

  it('短标签视为节标题，长描述占位符仍按未替换处理', () => {
    expect(lintPrompt(contract, 'structured').some(issue => issue.id === 'placeholder')).toBe(false);
    const longPlaceholder = '# Goal\n【一句话说明最终结果，而不是要执行的动作】\n输出 300 字中文。';
    expect(lintPrompt(longPlaceholder, 'structured').some(issue => issue.id === 'placeholder')).toBe(true);
  });
});

describe('delivery gate', () => {
  it('空正文、低分或本地阻塞都只能停留在草稿', () => {
    expect(assessDelivery(null, '').grade).toBe('draft');
    expect(assessDelivery(review(55), contract).grade).toBe('draft');
    expect(assessDelivery(review(90), '请尽量【补充】内容，输出随便。').grade).toBe('draft');
  });

  it('评分 60-79 为可评审，80 以上仍需清除阻塞项与薄弱维度', () => {
    expect(assessDelivery(review(70), contract).grade).toBe('reviewable');
    expect(assessDelivery(review(85, ['缺少输出语言']), contract).grade).toBe('reviewable');
    const weak = review(85);
    weak.items[0].score = 5;
    expect(assessDelivery(weak, contract).grade).toBe('reviewable');
  });

  it('满足全部门禁才可交付，两次试跑后升级为可回归', () => {
    expect(assessDelivery(review(85), contract).grade).toBe('deliverable');
    expect(assessDelivery(review(85), contract, true).grade).toBe('regressable');
  });
});
