import { describe, expect, it } from 'vitest';
import {
  buildChapterPanelPromptPrompt,
  buildPanelPromptPrompt,
} from '../../src/modules/comic/services/panelPromptService';
import { RECOMMENDED_TEMPLATES } from '../../src/modules/comic/services/promptTemplateRegistry';

const panel = {
  id: 'p1',
  order: 1,
  scriptLine: 0,
  content: '她把外套甩在椅背上，露出里面那身黑甲。',
  assetBindings: [],
} as never;

/**
 * 契约：**代码只做变量替换，不追加任何返回格式。**
 *
 * 返回格式由模板自己定义（画面描述两份模板都写在「十四、最终输出格式」里）。
 * 曾经在渲染结果末尾无条件追加一段硬编码协议，那段与模板里的协议互相否定，
 * 模型随机挑一套执行 —— 表现就是「改了模板像没生效」。
 */
describe('画面描述提示词 · 代码不追加协议', () => {
  it('逐镜：模板没写返回格式，代码也不补', () => {
    const out = buildPanelPromptPrompt({
      templateContent: '请写这一镜的画面描述。\n\n{{当前分镜}}',
      panel,
      chapterOutline: '',
      prevEntries: [],
    });
    expect(out.startsWith('请写这一镜的画面描述。')).toBe(true);
    expect(out).not.toContain('【输出格式');
    expect(out).not.toContain('JSON');
  });

  it('整章：渲染结果就是模板本身（含变量替换）', () => {
    const out = buildChapterPanelPromptPrompt({
      templateContent: '{{全章分镜}}',
      panels: [panel],
    });
    expect(out).toBe('分镜1：她把外套甩在椅背上，露出里面那身黑甲。');
  });

  it('推荐模板：返回格式只出现在正文十四节，末尾没有追加段', () => {
    for (const type of ['panel-prompt', 'panel-prompt-chapter'] as const) {
      const out =
        type === 'panel-prompt'
          ? buildPanelPromptPrompt({
              templateContent: RECOMMENDED_TEMPLATES[type]!.content,
              panel,
              chapterOutline: '',
              prevEntries: [],
            })
          : buildChapterPanelPromptPrompt({
              templateContent: RECOMMENDED_TEMPLATES[type]!.content,
              panels: [panel],
            });

      // 模板自带的十四节在
      expect(out, type).toContain('十四、输出格式（唯一有效协议）');
      // 只有一套协议：没有第二份「输出格式」标题
      expect(out.match(/输出格式（唯一有效协议）/g), type).toHaveLength(1);
      expect(out, type).not.toContain('【输出格式（程序解析');
      // 也不该出现「本协议优先于上文」这种互相否定的说法
      expect(out, type).not.toContain('本协议优先于上文');
    }
  });

  it('旧模板也不再兜底（用户要求：只信任模板）', () => {
    const out = buildPanelPromptPrompt({
      templateContent: '输出一句话即可。{{当前分镜}}',
      panel,
      chapterOutline: '',
      prevEntries: [],
    });
    // 没有任何 JSON / 代码块要求被代码补进来
    expect(out).not.toContain('JSON');
    expect(out).not.toContain('```');
  });
});
