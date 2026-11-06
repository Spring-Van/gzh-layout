import { describe, expect, it } from 'vitest';
import { detectPromptDomain } from '../../src/features/prompt-studio/services/promptDomain';

const imagePrompt =
  'Midjourney 风格，一位在窗边读书的年轻人，中景构图，清晨侧逆光，浅景深，胶片色调，--ar 3:2';
const videoPrompt = '一个女孩在雨中回头，运镜：推近，首帧远景，尾帧特写，时长 5 秒，帧率 24fps';
const codePrompt = '```ts\nconst a = 1\n```\n请补全这个函数，返回类型是 string';
const personaPrompt = '你是深夜电台主播，角色设定：温柔倾听，语气要轻，第一人称';
const plainText = '把这段会议记录整理成待办清单。';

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
