import { describe, expect, it } from 'vitest';
import { buildAssetMentions, reconcileAssetMentions } from '../../src/modules/comic/utils/assetMentions';
import type { LongProjectAsset, LongProjectStoryboardAssetBinding } from '../../src/modules/comic/types';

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

function binding(assetId: string, assetName: string, variantId: string): LongProjectStoryboardAssetBinding {
  return { assetId, assetName, visualVersionId: variantId, visualVersionName: variantId, matchSource: 'manual' };
}

const lin = makeAsset('a-lin', '林小雨', [['v-plain', '便装'], ['v-armor', '黑甲']]);
const room = makeAsset('a-room', '教室', [['v-dusk', '黄昏']]);
const assets = [lin, room];

describe('buildAssetMentions · 推导/导入后把状态分配到每一处', () => {
  it('只绑了一个状态时，每一处都用它', () => {
    const text = '林小雨走进教室，林小雨看着林小雨。';
    const mentions = buildAssetMentions(text, assets, [binding('a-lin', '林小雨', 'v-plain')]);
    expect(mentions.filter((m) => m.assetId === 'a-lin').map((m) => m.occurrence)).toEqual([0, 1, 2]);
    expect(mentions.every((m) => m.visualVersionId === 'v-plain')).toBe(true);
  });

  it('绑了多个状态时按出现次序轮流分配', () => {
    const text = '林小雨换了衣服，林小雨转身。';
    const mentions = buildAssetMentions(text, assets, [
      binding('a-lin', '林小雨', 'v-plain'),
      binding('a-lin', '林小雨', 'v-armor'),
    ]);
    expect(mentions.map((m) => `${m.occurrence}:${m.visualVersionId}`)).toEqual(['0:v-plain', '1:v-armor']);
  });

  it('每个资产各自计数，互不干扰', () => {
    const text = '林小雨在教室，教室很暗。';
    const mentions = buildAssetMentions(text, assets, [
      binding('a-lin', '林小雨', 'v-plain'),
      binding('a-room', '教室', 'v-dusk'),
    ]);
    expect(mentions).toEqual([
      { assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-plain' },
      { assetId: 'a-room', occurrence: 0, visualVersionId: 'v-dusk' },
      { assetId: 'a-room', occurrence: 1, visualVersionId: 'v-dusk' },
    ]);
  });

  it('没有绑定的资产不写选择；空文本返回空', () => {
    expect(buildAssetMentions('林小雨站着。', assets, [])).toEqual([]);
    expect(buildAssetMentions('   ', assets, [binding('a-lin', '林小雨', 'v-plain')])).toEqual([]);
  });

  it('只统计可视图层里的出现：台词里的同一次出现不占用 occurrence 序号', () => {
    const text = '文字元素：\n旁白框（叙事）：林小雨走了。\n画面内容：林小雨站着。';
    const mentions = buildAssetMentions(text, assets, [binding('a-lin', '林小雨', 'v-plain')]);
    expect(mentions).toEqual([{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-plain' }]);
  });

  it('文本里没出现的绑定不会生成 mention', () => {
    const mentions = buildAssetMentions('她站着。', assets, [binding('a-lin', '林小雨', 'v-plain')]);
    expect(mentions).toEqual([]);
  });
});

describe('reconcileAssetMentions · 改字后保留原有选择', () => {
  const bindings = [binding('a-lin', '林小雨', 'v-plain'), binding('a-lin', '林小雨', 'v-armor')];

  it('同一出现次序的手选状态被保留（不会因为改字就重置）', () => {
    const before = [
      { assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-armor' },
      { assetId: 'a-lin', occurrence: 1, visualVersionId: 'v-plain' },
    ];
    const text = '林小雨推门，林小雨回头。';
    expect(reconcileAssetMentions(text, assets, bindings, before)).toEqual(before);
  });

  it('新增的一处按分配规则补上，已存在的保持', () => {
    const before = [{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-armor' }];
    const text = '林小雨推门，林小雨回头，林小雨笑了。';
    const mentions = reconcileAssetMentions(text, assets, bindings, before);
    expect(mentions[0]).toEqual({ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-armor' });
    expect(mentions).toHaveLength(3);
  });

  it('原状态已不在绑定里时回落到分配（避免 tag 显示一个根本不发图的状态）', () => {
    const before = [{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-gone' }];
    const mentions = reconcileAssetMentions('林小雨站着。', assets, [binding('a-lin', '林小雨', 'v-plain')], before);
    expect(mentions).toEqual([{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-plain' }]);
  });

  it('删掉一处出现后，剩余各处按新次序重新对齐', () => {
    const before = [
      { assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-armor' },
      { assetId: 'a-lin', occurrence: 1, visualVersionId: 'v-plain' },
    ];
    // 删掉第一处：原来的第二处变成第 0 处
    const mentions = reconcileAssetMentions('林小雨回头。', assets, bindings, before);
    expect(mentions).toEqual([{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-armor' }]);
  });

  it('绑定被移除后，对应的每处选择随之消失（tag 不挂在不存在的参考图上）', () => {
    const before = [{ assetId: 'a-lin', occurrence: 0, visualVersionId: 'v-plain' }];
    expect(reconcileAssetMentions('林小雨站着。', assets, [], before)).toEqual([]);
  });

  it('空文本清空选择', () => {
    expect(reconcileAssetMentions('', assets, bindings, [{ assetId: 'a-lin', occurrence: 0 }])).toEqual([]);
  });
});
