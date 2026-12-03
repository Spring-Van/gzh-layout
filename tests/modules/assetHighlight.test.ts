import { describe, expect, it } from 'vitest';
import { buildHighlightCandidates, splitAssetHighlight } from '../../src/modules/comic/utils/assetHighlight';
import type { LongProjectAsset } from '../../src/modules/comic/types';

function makeAsset(overrides: Partial<LongProjectAsset> & Pick<LongProjectAsset, 'id' | 'name' | 'type'>): LongProjectAsset {
  return {
    aliases: [],
    fixedTraits: [],
    variants: [],
    sourceChapterIds: [],
    status: 'confirmed',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as LongProjectAsset;
}

const linxiaoyu = makeAsset({
  id: 'a-lin',
  name: '林小雨',
  type: 'character',
  aliases: ['小雨'],
  variants: [
    { id: 'v1', name: '便装', tags: ['卫衣', '牛仔裤'] },
    { id: 'v2', name: '黑甲', tags: ['甲片', '血污'] },
  ] as LongProjectAsset['variants'],
});

const room = makeAsset({ id: 'a-room', name: '教室', type: 'scene', aliases: [] });

const assets = [linxiaoyu, room];

describe('splitAssetHighlight · 资产名与状态名高亮', () => {
  it('资产名被识别，非资产文字原样保留', () => {
    const segments = splitAssetHighlight('林小雨推门进来。', assets);
    expect(segments.map((s) => s.text)).toEqual(['林小雨', '推门进来。']);
    expect(segments[0].hits).toEqual([{ assetId: 'a-lin', type: 'character', assetName: '林小雨' }]);
    expect(segments[1].hits).toEqual([]);
  });

  it('长名优先：不会把「林小雨」拆成别名「小雨」', () => {
    const segments = splitAssetHighlight('林小雨走了。', assets);
    expect(segments[0].text).toBe('林小雨');
    expect(segments[0].hits[0].assetName).toBe('林小雨');
  });

  it('别名单独出现时也能认出来', () => {
    const segments = splitAssetHighlight('小雨走了。', assets);
    expect(segments[0].hits[0]).toMatchObject({ assetId: 'a-lin', assetName: '林小雨' });
  });

  it('过短的名称不参与匹配（避免单字满屏着色）', () => {
    const shortAsset = makeAsset({ id: 'a-x', name: '甲', type: 'prop', aliases: [] });
    const segments = splitAssetHighlight('甲片反光。', [shortAsset]);
    expect(segments.every((s) => s.hits.length === 0)).toBe(true);
  });

  it('纯文本（无任何命中）返回一段，内容与原文一致', () => {
    const segments = splitAssetHighlight('雨一直下。', assets);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ text: '雨一直下。', hits: [] });
  });

  it('空文本 / 空资产库都能安全返回', () => {
    expect(splitAssetHighlight('', assets)).toEqual([]);
    expect(splitAssetHighlight('随便写点', [])).toEqual([{ text: '随便写点', hits: [] }]);
  });

  it('同一资产名多次出现，每处都单独高亮', () => {
    const segments = splitAssetHighlight('林小雨看着林小雨的照片。', assets);
    expect(segments.filter((s) => s.text === '林小雨')).toHaveLength(2);
  });

  it('段落拼接后与原文完全一致（切分不丢字）', () => {
    const text = '雨夜，林小雨换上黑甲，走进教室，身上还带着血污。';
    expect(splitAssetHighlight(text, assets).map((s) => s.text).join('')).toBe(text);
  });
});

describe('buildHighlightCandidates', () => {
  it('长名排在前面，且包含资产名与别名', () => {
    const candidates = buildHighlightCandidates([linxiaoyu]).map((c) => c.text);
    expect(candidates).toEqual(['林小雨', '小雨']);
  });
});
