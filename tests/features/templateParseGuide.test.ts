import { describe, expect, it } from 'vitest';
import { TEMPLATE_PARSE_GUIDES } from '../../src/modules/comic/services/templateParseGuide';
import { parseStoryboardResponse } from '../../src/modules/comic/services/storyboardService';
import { parseAssetExtractionResponse } from '../../src/modules/comic/services/assetExtractionService';
import { parseAssetPromptResponse, targetKey } from '../../src/modules/comic/services/assetPromptParser';

/**
 * 设置页「解析结构」弹窗里的样例必须真的能被对应解析器回填；
 * 解析器改了口径而样例没跟上时，这里会先失败，避免用户照着过期的样例改模板。
 */
describe('templateParseGuide · 样例与解析器同源', () => {
  it('分镜样例可解析出 1 页 2 格', () => {
    const panels = parseStoryboardResponse(TEMPLATE_PARSE_GUIDES.storyboard!.sample, [], 'c1', {});
    expect(panels).toHaveLength(1);
    expect(panels[0].cells?.length).toBe(2);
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
});
