import { describe, expect, it } from 'vitest';
import {
  buildCastRoster,
  formatCastBindings,
  formatCastTargets,
  mergeCastBindings,
  normalizeEvidence,
  parseRawCastItems,
  toCastBindings,
} from '../../src/modules/comic/services/panelCastService';
import {
  parsePanelPromptOutput,
  splitCastBlock,
} from '../../src/modules/comic/services/panelPromptService';
import type { LongProjectAsset, LongProjectStoryboardAssetBinding } from '../../src/modules/comic/types';

/**
 * 出场资产名册与绑定译码。
 *
 * 2026-11-30 起没有独立的「判定」环节：出场资产由画面描述推导同一次调用产出
 * （Markdown 正文 + `【出场资产】` JSON 区块），所以这里锁四件事：
 * 编号名册、区块切分（正文不含 JSON）、五道校验关、并库时不抹掉人工绑定。
 */

function makeAsset(overrides: Partial<LongProjectAsset> & Pick<LongProjectAsset, 'id' | 'name' | 'type'>): LongProjectAsset {
  return {
    aliases: [],
    fixedTraits: [],
    sourceChapterIds: [],
    variants: [],
    status: 'confirmed',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as LongProjectAsset;
}

const linyu = makeAsset({
  id: 'asset-lin',
  name: '林小雨',
  type: 'character',
  variants: [
    { id: 'v-plain', name: '便装', anchor: '全章默认' },
    { id: 'v-armor', name: '战斗服', anchor: '第十二话换装后' },
  ] as LongProjectAsset['variants'],
});
const classroom = makeAsset({
  id: 'asset-class',
  name: '教室',
  type: 'scene',
  variants: [{ id: 'v-dusk', name: '黄昏' }] as LongProjectAsset['variants'],
});
const phone = makeAsset({
  id: 'asset-phone',
  name: '旧手机',
  type: 'prop',
  variants: [{ id: 'v-broken', name: '碎屏' }] as LongProjectAsset['variants'],
});

const roster = buildCastRoster([linyu, classroom, phone]);

describe('panelCast · 名册', () => {
  it('按 人物→场景→道具 编号，状态编号挂在资产编号下', () => {
    expect(roster.entries.map((entry) => entry.code)).toEqual(['A1', 'S1', 'P1']);
    expect(roster.entries[0].variants.map((item) => item.code)).toEqual(['A1-1', 'A1-2']);
    expect(roster.text).toContain('- A1 林小雨（人物）｜状态：A1-1 便装（全章默认）；A1-2 战斗服（第十二话换装后）');
    expect(roster.text).toContain('- S1 教室（场景）｜状态：S1-1 黄昏');
  });

  it('没有视觉状态的资产也要在名册里出现（否则永远绑不上）', () => {
    const bare = buildCastRoster([makeAsset({ id: 'bare', name: '无状态道具', type: 'prop' })]);
    expect(bare.entries[0].variants).toEqual([]);
    expect(bare.text).toContain('（无视觉状态，只按资产绑定）');
  });
});

describe('panelCast · 判定上下文格式（手工改绑仍用）', () => {
  it('目标分镜包含本镜原文与上下文行', () => {
    const text = formatCastTargets([
      { panel: { id: 'p1', order: 3, content: '她把外套甩在椅背上。' }, before: ['门开了。'], after: ['「你来了。」'] },
    ]);
    expect(text).toBe('## 分镜 3\n本镜：她把外套甩在椅背上。\n上文：门开了。\n下文：「你来了。」');
  });
});

describe('panelCast · 出场资产区块', () => {
  it('正文与区块被切开，正文里不残留 JSON', () => {
    const raw = [
      '漫画版面：2 格 · 上下双格。',
      '第1格：',
      '画面内容：林小雨站在教室门口。',
      '',
      '【出场资产】',
      '```json',
      '[{"asset":"A1","states":["A1-1"]},{"asset":"S1","states":["S1-1"]}]',
      '```',
    ].join('\n');
    const output = parsePanelPromptOutput(raw);
    expect(output.hasCastBlock).toBe(true);
    expect(output.body).toContain('漫画版面：2 格');
    expect(output.body).not.toContain('出场资产');
    expect(output.body).not.toContain('```');
    expect(output.cast).toEqual([
      { asset: 'A1', states: ['A1-1'], evidence: '' },
      { asset: 'S1', states: ['S1-1'], evidence: '' },
    ]);
  });

  it('没有区块时整段都是正文，不抛异常', () => {
    const output = parsePanelPromptOutput('漫画版面：1 格 · 整页单格。');
    expect(output.hasCastBlock).toBe(false);
    expect(output.cast).toEqual([]);
    expect(output.body).toBe('漫画版面：1 格 · 整页单格。');
    expect(splitCastBlock('').body).toBe('');
  });

  it('兼容 ## 出场资产 / 出场资产： 等写法', () => {
    const marked = parsePanelPromptOutput('正文\n\n## 出场资产\n[{"asset":"A1","states":[]}]');
    expect(marked.hasCastBlock).toBe(true);
    expect(marked.body).toBe('正文');
    expect(marked.cast[0].asset).toBe('A1');
    const colon = parsePanelPromptOutput('正文\n出场资产：[{"asset":"P1","states":["P1-1"]}]');
    expect(colon.hasCastBlock).toBe(true);
    expect(colon.cast[0].asset).toBe('P1');
  });

  it('模型把 states 写成字符串、asset 写成 code 也能收', () => {
    expect(parseRawCastItems('[{"code":"A1","state":"A1-2","evidence":"黑甲"}]')).toEqual([
      { asset: 'A1', states: ['A1-2'], evidence: '黑甲' },
    ]);
    expect(parseRawCastItems('{"panels":[{"panel":7,"cast":[{"asset":"S1","states":[]}]}]}')).toEqual([
      { asset: 'S1', states: [], evidence: '' },
    ]);
  });

  it('同一「资产::状态」重复声明只保留一条', () => {
    expect(parseRawCastItems('[{"asset":"A1","states":["A1-1"]},{"asset":"A1","states":["A1-1"]}]')).toHaveLength(1);
  });

  it('完全不是 JSON 时返回空数组，不抛异常', () => {
    expect(parseRawCastItems('我觉得这一镜里有林小雨。')).toEqual([]);
    expect(parseRawCastItems('')).toEqual([]);
  });
});

describe('panelCast · 校验与译码', () => {
  const windowText = '她把外套甩在椅背上，露出里面那身黑甲。教室的窗是黄昏色。';

  it('名册外的编号直接丢弃', () => {
    const { bindings, issues } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A9', states: [], evidence: '她把外套甩在椅背上' }],
      roster,
      windowText,
    });
    expect(bindings).toEqual([]);
    expect(issues).toEqual([{ order: 3, code: 'A9', reason: 'unknown-asset' }]);
  });

  it('evidence 对不上（幻觉）整条丢弃', () => {
    const { bindings, issues } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A1', states: ['A1-2'], evidence: '她穿着红色长裙站在雨里' }],
      roster,
      windowText,
    });
    expect(bindings).toEqual([]);
    expect(issues[0].reason).toBe('evidence-missing');
  });

  it('requireEvidence: false 时按编号落地，不再因依据抄错丢绑定', () => {
    const { bindings } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A1', states: ['A1-2'], evidence: '抄错的一句' }],
      roster,
      windowText,
      requireEvidence: false,
    });
    expect(bindings).toHaveLength(1);
    expect(bindings[0].visualVersionId).toBe('v-armor');
  });

  it('evidence 标点/引号/空白差异不算不一致', () => {
    expect(normalizeEvidence('她把外套甩在椅背上，露出黑甲。')).toBe('她把外套甩在椅背上露出黑甲');
    const { bindings } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A1', states: ['A1-2'], evidence: '“她把外套甩在椅背上，露出里面那身黑甲”' }],
      roster,
      windowText,
    });
    expect(bindings).toHaveLength(1);
    expect(bindings[0].visualVersionId).toBe('v-armor');
    expect(bindings[0].matchSource).toBe('model');
  });

  it('同一镜两个状态 → 两条绑定', () => {
    const { bindings } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A1', states: ['A1-1', 'A1-2'], evidence: '她把外套甩在椅背上' }],
      roster,
      windowText,
    });
    expect(bindings.map((binding) => binding.visualVersionId)).toEqual(['v-plain', 'v-armor']);
  });

  it('状态为空 → 沿用上一镜状态；没有前情 → 回落章节默认', () => {
    const prev: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
    ];
    const inherited = toCastBindings({ order: 4, cast: [{ asset: 'A1', states: [], evidence: '她把外套甩在椅背上' }], roster, windowText, prevBindings: prev });
    expect(inherited.bindings[0].visualVersionId).toBe('v-armor');

    const fallback = toCastBindings({
      order: 4,
      cast: [{ asset: 'A1', states: [], evidence: '她把外套甩在椅背上' }],
      roster,
      windowText,
      fallbackVariant: (asset) => asset.variants[0],
    });
    expect(fallback.bindings[0].visualVersionId).toBe('v-plain');
  });

  it('状态超过 3 个按顺序截断并记 issue', () => {
    const many = makeAsset({
      id: 'asset-many',
      name: '魔石碑',
      type: 'prop',
      variants: ['一段', '三段', '五段', '七段'].map((name, index) => ({ id: `v-${index}`, name })) as LongProjectAsset['variants'],
    });
    const { bindings, issues } = toCastBindings({
      order: 1,
      cast: [{ asset: 'P1', states: ['P1-1', 'P1-2', 'P1-3', 'P1-4'], evidence: '魔石碑亮起' }],
      roster: buildCastRoster([many]),
      windowText: '魔石碑亮起，一段接一段。',
    });
    expect(bindings).toHaveLength(3);
    expect(issues.some((issue) => issue.reason === 'too-many-states')).toBe(true);
  });

  it('状态编号不认识时丢掉该状态、不丢整条', () => {
    const { bindings, issues } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A1', states: ['A1-9'], evidence: '她把外套甩在椅背上' }],
      roster,
      windowText,
      fallbackVariant: () => undefined,
    });
    expect(issues.some((issue) => issue.reason === 'unknown-state')).toBe(true);
    expect(bindings[0].visualVersionId).toBeUndefined();
  });
});

describe('panelCast · 并库', () => {
  it('只替换 model 绑定，manual 留在前面不动', () => {
    const existing: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-class', assetName: '教室', visualVersionId: 'v-dusk', visualVersionName: '黄昏', matchSource: 'manual' },
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-plain', visualVersionName: '便装', matchSource: 'model' },
    ];
    const cast: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
    ];
    const merged = mergeCastBindings(existing, cast);
    expect(merged.map((binding) => `${binding.assetName}:${binding.visualVersionName}:${binding.matchSource}`)).toEqual([
      '教室:黄昏:manual',
      '林小雨:战斗服:model',
    ]);
  });

  it('人工已绑同一状态时不重复添加', () => {
    const existing: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'manual' },
    ];
    const cast: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
    ];
    expect(mergeCastBindings(existing, cast)).toHaveLength(1);
  });

  it('前情绑定文本用「资产名（状态名）·、分隔」', () => {
    expect(formatCastBindings([
      { assetId: 'a', assetName: '林小雨', visualVersionId: 'v', visualVersionName: '便装', matchSource: 'model' },
      { assetId: 'b', assetName: '教室', matchSource: 'model' },
    ])).toBe('林小雨（便装）、教室');
  });
});
