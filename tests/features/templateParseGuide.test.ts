import { describe, expect, it } from 'vitest';
import { TEMPLATE_PARSE_GUIDES } from '../../src/modules/comic/services/templateParseGuide';
import { parseStoryboardResponse } from '../../src/modules/comic/services/storyboardService';
import { parseAssetExtractionResponse } from '../../src/modules/comic/services/assetExtractionService';
import { parseAssetPromptResponse, targetKey } from '../../src/modules/comic/services/assetPromptParser';
import { parseChapterPanelPrompts } from '../../src/modules/comic/services/panelPromptService';

/**
 * 设置页「解析结构」弹窗里的样例必须真的能被对应解析器回填；
 * 解析器改了口径而样例没跟上时，这里会先失败，避免用户照着过期的样例改模板。
 */
describe('templateParseGuide · 样例与解析器同源', () => {
  it('所有需要解析的环节都提供了解析结构与样例', () => {
    const parsedTypes = ['storyboard', 'extract', 'asset-prompt', 'panel-prompt-chapter', 'story'] as const;
    for (const type of parsedTypes) {
      expect(TEMPLATE_PARSE_GUIDES[type]?.structure).toBeTruthy();
      expect(TEMPLATE_PARSE_GUIDES[type]?.sample).toBeTruthy();
    }
  });

  it('分镜样例可解析出 1 页（页级协议：无格、说明书不解析）', () => {
    const panels = parseStoryboardResponse(TEMPLATE_PARSE_GUIDES.storyboard!.sample, [], 'c1', {});
    expect(panels).toHaveLength(1);
    const panel = panels[0]!;
    // 页头「·」后是页标题，不再是格数／结构名
    expect(panel.title).toBe('雨夜认尸');
    expect(panel.cells).toBeUndefined();
    expect(panel.content).toContain('停尸间');
    expect(panel.narration).toContain('雨还在下');
    expect(panel.dialogue).toContain('是这个人吗');
    // 文字按出现顺序保留：旁白 → 对白 → 心声
    expect(panel.speech?.map(item => item.kind)).toEqual(['旁白', '对白', '心声']);
    // 说明书字段不落结构化字段，也不能被当成「说话人：台词」
    expect(panel.dialogue).not.toContain('剧情目的');
    expect(panel.dialogue).not.toContain('页面容量');
    // 页级出场资产解析成绑定（样例没给资产库，名字与状态名原样保留）
    expect(panel.assetBindings.map(binding => `${binding.assetName}（${binding.visualVersionName}）`))
      .toEqual(['林小雨（黑色大衣）', '法医（白大褂）']);
    // 默认协议不再产出「格数建议」
    expect(panel.cellCountHint).toBeUndefined();
  });

  it('资产提取样例可解析出人物与场景各一个', () => {
    const candidates = parseAssetExtractionResponse(TEMPLATE_PARSE_GUIDES.extract!.sample, []);
    expect(candidates.map(candidate => candidate.name)).toEqual(['林小雨', '旧车站']);
    expect(candidates[0].states?.length).toBe(1);
    expect(candidates[0].states?.[0].description).toContain('廓形=');
  });

  it('资产绘画样例可按「资产名｜状态名」精确回填两条', () => {
    const refs = [
      { assetId: 'a1', variantId: 'v1', assetName: '林小雨', variantName: '便装·日常' },
      { assetId: 'a2', variantId: 'v2', assetName: '旧车站', variantName: '雨夜' },
    ];
    const index = new Map(refs.map(ref => [targetKey(ref.assetName, ref.variantName), ref]));
    const outcome = parseAssetPromptResponse(TEMPLATE_PARSE_GUIDES['asset-prompt']!.sample, { index, ordered: refs });
    expect(outcome.items).toHaveLength(2);
    expect(outcome.items.every(item => item.match === 'exact')).toBe(true);
  });

  it('整章画面描述样例可按「## 分镜 N」切出每镜一段，并切出各自的出场资产区块', () => {
    const panels = [
      { id: 'p1', order: 1 },
      { id: 'p2', order: 2 },
    ];
    const outcome = parseChapterPanelPrompts(TEMPLATE_PARSE_GUIDES['panel-prompt-chapter']!.sample, panels);
    expect(outcome.mode).toBe('marked');
    expect(outcome.entries).toHaveLength(2);
    expect(outcome.entries[1].prompt).toContain('雨幕被车灯切开');
    // 出场资产区块被剥离，不进正文；编号解析出来供绑定译码
    expect(outcome.entries[0].prompt).not.toContain('【出场资产】');
    expect(outcome.entries[0].cast.map(item => item.asset)).toEqual(['A1']);
    expect(outcome.entries[1].cast.map(item => item.asset)).toEqual(['A1', 'S1']);
  });
});
