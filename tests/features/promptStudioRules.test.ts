import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GENERATE_RULE,
  buildGenerateSystemPrompt,
  FRAMEWORK_SEGMENTS,
  GUIDANCE_SYSTEM_PROMPT,
  RULES_VERSION,
  SYSTEM_PROMPT,
} from '../../src/features/prompt-studio/rules';

describe('规则骨架：异常处理段', () => {
  it('文本契约骨架注入 Exceptions 段，且模板占位符已被替换干净', () => {
    const prompt = buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, 'structured');
    expect(prompt).toContain('# Exceptions');
    expect(prompt).toContain('# Rules');
    expect(prompt).not.toContain('{{TEMPLATE}}');
  });

  it('generic 骨架同样带异常段', () => {
    expect(buildGenerateSystemPrompt(DEFAULT_GENERATE_RULE, 'generic')).toContain('# Exceptions');
  });

  it('段落清单与模板保持一致：有 Exceptions 的骨架两侧都有', () => {
    expect(FRAMEWORK_SEGMENTS.structured).toContain('Exceptions');
    expect(FRAMEWORK_SEGMENTS.generic).toContain('Exceptions');
    // 画面类不做异常段，本就不该出现
    expect(FRAMEWORK_SEGMENTS.visual).not.toContain('Exceptions');
  });

  it('生成规则把异常段写成硬要求，不允许省略或塞进别的段', () => {
    expect(DEFAULT_GENERATE_RULE).toContain('Exceptions 段不可省略');
    expect(DEFAULT_GENERATE_RULE).toContain('不得为了填满结构而虚构');
  });

  it('系统规则含五原则与「自检不等于客观正确」', () => {
    expect(SYSTEM_PROMPT).toContain('五条设计原则');
    expect(SYSTEM_PROMPT).toContain('自检不等于客观正确');
  });

  it('规则版本已升到 11', () => {
    expect(RULES_VERSION).toBe(11);
  });
});

describe('引导对话：分组提问', () => {
  it('提问计划按三组推进，不再要求一轮只问一个槽位', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('第一组 · 要什么');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('第二组 · 怎么做');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('第三组 · 交付边界');
    expect(GUIDANCE_SYSTEM_PROMPT).not.toContain('每轮只聚焦一个槽位');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('一次提 1-3 个同组问题');
  });

  it('组内越界用判定问句挡，而不是列举范围', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('这个问题不被回答，会影响本组要定的那件事吗');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('留到那一组再问');
  });

  it('一个编号只允许一个问号，禁止在编号内追加条件追问', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('一个编号内只允许一个问号');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('另起一个编号');
  });

  it('部分回答强制「已确认 / 还缺」对账，并给判定边界避免死抠', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('「已确认：」');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('「还缺：」');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('答案必须直接回应了那个问题才算已确认');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('不对请纠正');
  });

  it('不把内部分组名说给用户听', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('不要向用户说出分组名称');
  });

  it('分组后仍保留 8 轮上限与 READY 收尾', () => {
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('安全上限为 8 轮');
    expect(GUIDANCE_SYSTEM_PROMPT).toContain('[[READY]]');
  });
});
