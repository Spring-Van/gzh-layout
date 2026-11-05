import { describe, expect, it } from 'vitest';
import {
  detectPromptDomain,
  frameworkForDomain,
  isConcreteDomain,
  resolveFramework,
} from '../../src/features/prompt-studio/services/promptDomain';
import { assessDelivery } from '../../src/features/prompt-studio/services/promptLint';
import type { PromptReview } from '../../src/features/prompt-studio/types';

const imagePrompt =
  'Midjourney 风格，一位在窗边读书的年轻人，中景构图，清晨侧逆光，浅景深，胶片色调，--ar 3:2';
const videoPrompt = '一个女孩在雨中回头，运镜：推近，首帧远景，尾帧特写，时长 5 秒，帧率 24fps';
const codePrompt = '```ts\nconst a = 1\n```\n请补全这个函数，返回类型是 string';
const personaPrompt = '你是深夜电台主播，角色设定：温柔倾听，语气要轻，第一人称';
const plainText = '把这段会议记录整理成待办清单。';

/** 六维评分，用于验证交付门禁。 */
function review(total: number): PromptReview {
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
    blockers: [],
  };
}

describe('domain 与骨架映射', () => {
  it('other 视为未判定，不当作通用文本骨架', () => {
    expect(isConcreteDomain('other')).toBe(false);
    expect(isConcreteDomain('image')).toBe(true);
    expect(isConcreteDomain(null)).toBe(false);
    expect(frameworkForDomain('other')).toBeUndefined();
    expect(frameworkForDomain(undefined)).toBeUndefined();
    expect(frameworkForDomain('image')).toBe('visual');
    expect(frameworkForDomain('data')).toBe('structured');
  });
});

describe('detectPromptDomain', () => {
  it('按强信号识别图像、视频、代码、角色对话', () => {
    expect(detectPromptDomain(imagePrompt)).toBe('image');
    expect(detectPromptDomain(videoPrompt)).toBe('video');
    expect(detectPromptDomain(codePrompt)).toBe('code');
    expect(detectPromptDomain(personaPrompt)).toBe('persona');
  });

  it('信号不足或两类打平时回 other，不猜类型', () => {
    expect(detectPromptDomain(plainText)).toBe('other');
    expect(detectPromptDomain('')).toBe('other');
    // 画面语汇与视频语汇打平：宁可不判，也不放宽检查
    expect(detectPromptDomain('构图 景深 光线 主体；运镜 转场 跟拍')).toBe('other');
  });

  it('文字分镜脚本不会被判成视频', () => {
    const script = '## 场景一\n旁白：夜色渐深。\n台词：我们该走了。\n写成分镜脚本，每段不超过 40 字。';
    expect(detectPromptDomain(script)).not.toBe('video');
  });
});

describe('resolveFramework', () => {
  it('需求报告优先，其次项目类型，最后正文推断', () => {
    expect(resolveFramework({ analyzed: 'persona', domain: 'image', content: imagePrompt })).toBe('persona');
    expect(resolveFramework({ domain: 'image', content: plainText })).toBe('visual');
    expect(resolveFramework({ domain: 'other', content: imagePrompt })).toBe('visual');
  });

  it('都判不出来时返回 undefined（契约未知）', () => {
    expect(resolveFramework({})).toBeUndefined();
    expect(resolveFramework({ domain: 'other', content: plainText })).toBeUndefined();
  });
});

describe('优化模式门禁：图像提示词不再被文本契约卡住', () => {
  it('推断出 visual 后可达可交付', () => {
    const framework = resolveFramework({ domain: 'other', content: imagePrompt });
    expect(framework).toBe('visual');
    expect(assessDelivery(review(85), imagePrompt, false, framework).grade).toBe('deliverable');
  });

  it('仍未判出类型时只停在可评审，并说明缺输出契约', () => {
    const framework = resolveFramework({ domain: 'other', content: plainText });
    expect(framework).toBeUndefined();
    const delivery = assessDelivery(review(85), plainText, false, framework);
    expect(delivery.grade).toBe('reviewable');
    expect(delivery.reasons.join()).toContain('没有明确的输出契约');
  });
});
