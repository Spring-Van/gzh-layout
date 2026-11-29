import { describe, expect, it } from 'vitest';
import {
  buildCastRoster,
  buildPanelCastPrompt,
  formatCastBindings,
  formatCastTargets,
  mergeCastBindings,
  normalizeEvidence,
  parsePanelCastResponse,
  toCastBindings,
} from '../../src/modules/comic/services/panelCastService';
import { RECOMMENDED_TEMPLATES, outputFormatSpec, renderPromptTemplate } from '../../src/modules/comic/services/promptTemplateRegistry';
import type { LongProjectAsset, LongProjectStoryboardAssetBinding } from '../../src/modules/comic/types';

/**
 * panel-cast：判定「这一镜画面里出现了谁、各是哪个状态」。
 * 这里锁四件事：编号名册、纯 JSON 返回的解析、四道校验关、并库时不抹掉人工绑定。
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

describe('panelCast · 拼提示词', () => {
  it('目标分镜包含本镜原文与上下文行', () => {
    const text = formatCastTargets([
      { panel: { id: 'p1', order: 3, content: '她把外套甩在椅背上。' }, before: ['门开了。'], after: ['「你来了。」'] },
    ]);
    expect(text).toBe('## 分镜 3\n本镜：她把外套甩在椅背上。\n上文：门开了。\n下文：「你来了。」');
  });

  it('四个变量都被替换，未注册占位符被清掉', () => {
    const prompt = buildPanelCastPrompt({
      templateContent: RECOMMENDED_TEMPLATES['panel-cast']!.content,
      roster,
      targets: [{ panel: { id: 'p1', order: 1, content: '林小雨站在教室门口。' } }],
      prevCastText: '',
      analysisText: '## 章节概述\n她在黄昏回到教室。',
    });
    expect(prompt).toContain('A1 林小雨（人物）');
    expect(prompt).toContain('## 分镜 1\n本镜：林小雨站在教室门口。');
    expect(prompt).toContain('（本章第一镜，无前情绑定）');
    expect(prompt).toContain('她在黄昏回到教室。');
    expect(prompt).not.toContain('{{');
  });

  it('推荐模板带 JSON 返回格式段，纯 JSON 数组、不分段、不写画面描述', () => {
    const content = RECOMMENDED_TEMPLATES['panel-cast']!.content;
    expect(content).toContain('【返回格式】');
    expect(content).toContain('"panel":3');
    expect(content).toContain('evidence');
    expect(content).not.toContain('## 分镜 3');
    expect(outputFormatSpec('panel-cast')).toContain('一个 JSON 数组');
    expect(outputFormatSpec('panel-cast')).not.toContain('## 分镜 3');
  });
});

describe('panelCast · 解析', () => {
  it('整段 JSON 数组按 panel 对位（含 ```json 围栏与前后废话）', () => {
    const result = parsePanelCastResponse([
      '好的，判定结果如下：',
      '```json',
      '[{"panel":3,"cast":[{"asset":"A1","states":["A1-2"],"evidence":"露出里面那身黑甲"}]},',
      ' {"panel":4,"cast":[]}]',
      '```',
    ].join('\n'));
    expect(result.mode).toBe('json');
    expect(result.missingOrders).toEqual([]);
    expect(result.entries).toEqual([
      { order: 3, cast: [{ asset: 'A1', states: ['A1-2'], evidence: '露出里面那身黑甲' }] },
      { order: 4, cast: [] },
    ]);
  });

  it('包一层 { panels: [...] } 也收', () => {
    const result = parsePanelCastResponse('{"panels":[{"panel":7,"cast":[{"asset":"S1","states":[],"evidence":"黄昏的教室"}]}]}');
    expect(result.mode).toBe('json');
    expect(result.entries[0].order).toBe(7);
    expect(result.entries[0].cast[0].asset).toBe('S1');
  });

  it('多个并列对象（模型没用数组）也能合并，同镜以先出现为准', () => {
    const result = parsePanelCastResponse([
      '{"panel":2,"cast":[{"asset":"A2","states":[],"evidence":"门开了"}]}',
      '{"panel":3,"cast":[]}',
      '{"panel":2,"cast":[]}',
    ].join('\n'));
    expect(result.entries.map((entry) => entry.order)).toEqual([2, 3]);
    expect(result.entries[0].cast).toHaveLength(1);
  });

  it('传 expectedOrders 时算出漏掉的镜', () => {
    const result = parsePanelCastResponse('[{"panel":2,"cast":[]}]', [1, 2, 3]);
    expect(result.entries.map((entry) => entry.order)).toEqual([2]);
    expect(result.missingOrders).toEqual([1, 3]);
  });

  it('完全不是 JSON 时返回 none，不抛异常', () => {
    const result = parsePanelCastResponse('我觉得这一镜里有林小雨。', [5]);
    expect(result.mode).toBe('none');
    expect(result.missingOrders).toEqual([5]);
    expect(parsePanelCastResponse('').entries).toEqual([]);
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

describe('panelCast · 模板变量契约', () => {
  it('模板占位符与注册变量一一对应', () => {
    const content = RECOMMENDED_TEMPLATES['panel-cast']!.content;
    for (const name of ['本章资产', '待判定分镜', '前情绑定', '原文分析']) {
      expect(content).toContain(`{{${name}}}`);
    }
    const rendered = renderPromptTemplate({ type: 'panel-cast', content: '{{未注册变量}}', values: {} });
    expect(rendered).toBe('');
  });
});
