import { describe, expect, it } from 'vitest';
import { annotatePromptRefs } from '../../src/modules/comic/utils/promptRefAnnotation';
import type { LongProjectAsset } from '../../src/modules/comic/types';

function makeAsset(id: string, name: string, variants: Array<[string, string]>): LongProjectAsset {
  return {
    id,
    name,
    type: 'character',
    aliases: [],
    fixedTraits: [],
    variants: variants.map(([variantId, variantName]) => ({
      id: variantId,
      name: variantName,
      referenceImageIds: [],
      sourceChapterIds: [],
    })),
    sourceChapterIds: [],
    status: 'confirmed',
    createdAt: 0,
    updatedAt: 0,
  } as unknown as LongProjectAsset;
}

const lin = makeAsset('a-lin', '林小雨', [['v-plain', '便装'], ['v-armor', '黑甲']]);
const phone = makeAsset('a-phone', '手机', [['v-on', '亮屏']]);
const assets = [lin, phone];

describe('annotatePromptRefs · 描述里标注参考图号', () => {
  it('单状态资产：每处出现都标同一个图号', () => {
    const entries = [{ index: 3, assetId: 'a-phone', variantId: 'v-on' }];
    const text = '手机亮着，屏幕上是聊天记录，她盯着手机。';
    expect(annotatePromptRefs(text, assets, undefined, entries)).toBe(
      '手机[图3]亮着，屏幕上是聊天记录，她盯着手机[图3]。',
    );
  });

  it('同一资产多个状态：按每一处选的状态分别标不同图号', () => {
    const entries = [
      { index: 1, assetId: 'a-lin', variantId: 'v-plain' },
      { index: 2, assetId: 'a-lin', variantId: 'v-armor' },
    ];
    const mentions = [
      { assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-plain' },
      { assetId: 'a-lin', occurrence: 1, visualVersionId: 'v-armor' },
    ];
    const text = '林小雨推开门，随后林小雨披上黑甲。';
    expect(annotatePromptRefs(text, assets, mentions, entries)).toBe(
      '林小雨[图1]推开门，随后林小雨[图2]披上黑甲。',
    );
  });

  it('没有 mentions 时退回到该资产唯一的图', () => {
    const entries = [{ index: 2, assetId: 'a-lin', variantId: 'v-armor' }];
    expect(annotatePromptRefs('林小雨站着。', assets, undefined, entries)).toBe('林小雨[图2]站着。');
  });

  it('该资产没有图（清单里没有条目）时不标，避免指向不存在的图', () => {
    const entries = [{ index: 1, assetId: 'a-phone', variantId: 'v-on' }];
    expect(annotatePromptRefs('林小雨看着手机。', assets, undefined, entries)).toBe('林小雨看着手机[图1]。');
  });

  it('多状态但 mentions 缺失时，不猜图号（宁可不标也不错标）', () => {
    const entries = [
      { index: 1, assetId: 'a-lin', variantId: 'v-plain' },
      { index: 2, assetId: 'a-lin', variantId: 'v-armor' },
    ];
    expect(annotatePromptRefs('林小雨站着。', assets, undefined, entries)).toBe('林小雨站着。');
  });

  it('描述里没有资产名 / 空清单 / 空文本都原样返回', () => {
    const entries = [{ index: 1, assetId: 'a-lin', variantId: 'v-plain' }];
    expect(annotatePromptRefs('雨一直下。', assets, undefined, entries)).toBe('雨一直下。');
    expect(annotatePromptRefs('林小雨站着。', assets, undefined, [])).toBe('林小雨站着。');
    expect(annotatePromptRefs('', assets, undefined, entries)).toBe('');
  });

  it('只标可视图层：台词/旁白/屏幕文字里的名字不插 [图N]', () => {
    const entries = [{ index: 2, assetId: 'a-lin', variantId: 'v-plain' }];
    const text = '第1格：\n画面内容：林小雨站在门口。\n文字元素：\n旁白框（叙事）：林小雨走了。';
    expect(annotatePromptRefs(text, assets, undefined, entries)).toBe(
      '第1格：\n画面内容：林小雨[图2]站在门口。\n文字元素：\n旁白框（叙事）：林小雨走了。',
    );
  });

  it('不改动原文字：只追加 [图N]，其余字符逐字保留', () => {
    const entries = [{ index: 1, assetId: 'a-lin', variantId: 'v-plain' }];
    const text = '第1格：\n画面内容：林小雨站在门口，手里拿着手机。';
    const output = annotatePromptRefs(text, assets, undefined, entries);
    expect(output.replace(/\[图\d+\]/g, '')).toBe(text);
  });
});
