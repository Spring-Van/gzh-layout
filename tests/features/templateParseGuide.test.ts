import { describe, expect, it } from 'vitest';
import { TEMPLATE_PARSE_GUIDES } from '../../src/modules/comic/services/templateParseGuide';
import { parseAssetExtractionResponse } from '../../src/modules/comic/services/assetExtractionService';
import { parseAssetPromptResponse, targetKey } from '../../src/modules/comic/services/assetPromptParser';
import { parseChapterPanelPrompts, parsePanelPromptOutput } from '../../src/modules/comic/services/panelPromptService';

/**
 * 设置页「解析结构」弹窗里的样例必须真的能被对应解析器回填；
 * 解析器改了口径而样例没跟上时，这里会先失败，避免用户照着过期的样例改模板。
 */
describe('templateParseGuide · 样例与解析器同源', () => {
  it('所有需要解析的环节都提供了解析结构与样例', () => {
    const parsedTypes = ['extract', 'asset-prompt', 'panel-prompt', 'panel-prompt-chapter', 'story'] as const;
    for (const type of parsedTypes) {
      expect(TEMPLATE_PARSE_GUIDES[type]?.structure).toBeTruthy();
      expect(TEMPLATE_PARSE_GUIDES[type]?.sample).toBeTruthy();
    }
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

  it('逐镜画面描述样例就是一个可解析的 JSON 对象', () => {
    const output = parsePanelPromptOutput(TEMPLATE_PARSE_GUIDES['panel-prompt']!.sample);
    expect(output.source).toBe('json');
    expect(output.body).toContain('漫画版面：3 格');
    expect(output.body).toContain('第1格：');
    expect(output.body).not.toContain('资产编号');
    expect(output.cast.map(item => item.asset)).toEqual(['A1', 'S1']);
  });

  it('整章画面描述样例按 分镜序号 对位到各镜，并各自带出出场资产', () => {
    const panels = [
      { id: 'p1', order: 1 },
      { id: 'p2', order: 2 },
    ];
    const outcome = parseChapterPanelPrompts(TEMPLATE_PARSE_GUIDES['panel-prompt-chapter']!.sample, panels);
    expect(outcome.entries).toHaveLength(2);
    expect(outcome.missingOrders).toEqual([]);
    expect(outcome.entries[1].prompt).toContain('雨幕被车灯切开');
    // JSON 外壳不进正文，编号解析出来供绑定译码
    expect(outcome.entries[0].prompt).not.toContain('分镜序号');
    expect(outcome.entries[0].cast.map(item => item.asset)).toEqual(['A1']);
    expect(outcome.entries[1].cast.map(item => item.asset)).toEqual(['A1', 'S1']);
  });
});
