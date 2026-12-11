import { describe, expect, it } from 'vitest';
import {
  buildCastRoster,
  formatCastBindings,
  castBindingsFor,
  normalizeEvidence,
  parseRawCastItems,
  toCastBindings,
} from '../../src/modules/comic/services/panelCastService';
import {
  parsePanelPromptOutput,
} from '../../src/modules/comic/services/panelPromptService';
import type { LongProjectAsset, LongProjectStoryboardAssetBinding } from '../../src/modules/comic/types';

/**
 * 出场资产名册与绑定译码。
 *
 * 2026-11-30 起没有独立的「判定」环节：出场资产由画面描述推导同一次调用产出
 * （一个 JSON 对象：`分镜序号` / `画面描述` / `出场资产`），所以这里锁四件事：
 * 编号名册、JSON 解析（正文与 JSON 不互相污染）、五道校验关、并库时不抹掉人工绑定。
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

describe('panelCast · JSON 协议输出', () => {
  it('画面描述按行拼回正文，出场资产解析成编号条目', () => {
    const raw = JSON.stringify({
      分镜序号: 2,
      画面描述: ['漫画版面：2 格 · 上下双格。', '第1格：', '画面内容：林小雨站在教室门口。'],
      出场资产: [
        { 资产编号: 'A1', 状态编号: ['A1-1'], 原文依据: '林小雨站在教室门口' },
        { 资产编号: 'S1', 状态编号: [] },
      ],
    });
    const output = parsePanelPromptOutput(raw);
    expect(output.source).toBe('json');
    expect(output.body).toBe('漫画版面：2 格 · 上下双格。\n第1格：\n画面内容：林小雨站在教室门口。');
    expect(output.body).not.toContain('资产编号');
    expect(output.cast).toEqual([
      { asset: 'A1', name: '', states: ['A1-1'], evidence: '林小雨站在教室门口' },
      { asset: 'S1', name: '', states: [], evidence: '' },
    ]);
  });

  it('容许 ```json 围栏、前后解释文字与真实的换行；整章数组也取第一条', () => {
    const raw = [
      '好的，以下是结果：',
      '```json',
      '{',
      '  "分镜序号": 3,',
      '  "画面描述": "漫画版面：1 格 · 整页单格。',
      '第1格：',
      '画面内容：空镜。",',
      '  "出场资产": []',
      '}',
      '```',
    ].join('\n');
    const output = parsePanelPromptOutput(raw);
    expect(output.source).toBe('json');
    expect(output.body).toContain('第1格：\n画面内容：空镜。');
    expect(output.cast).toEqual([]);
  });

  it('围栏只是外层包装：带围栏 / 不带围栏 / 夹解释文字，解析结果完全一致', () => {
    // 模板现在要求模型把 JSON 放进 ```json 代码块（方便用户复制），
    // 但解析**不依赖**围栏存在：模型不听话、直接吐裸 JSON 时照样要能解析。
    const payload = JSON.stringify({
      分镜序号: 2,
      画面描述: ['漫画版面：2 格 · 上下双格。', '第1格：', '画面内容：林小雨站在门口。'],
      出场资产: [{ 资产编号: 'A1', 状态编号: ['A1-1'], 原文依据: '林小雨站在门口' }],
    });
    const bare = parsePanelPromptOutput(payload);
    const fenced = parsePanelPromptOutput('```json\n' + payload + '\n```');
    const noisy = parsePanelPromptOutput('好的，结果如下：\n```json\n' + payload + '\n```\n如需调整请告知');

    for (const output of [fenced, noisy]) {
      expect(output.source).toBe('json');
      expect(output.body).toBe(bare.body);
      expect(output.cast).toEqual(bare.cast);
    }
  });

  it('没有 JSON 时整段都是正文，绑定退回名称扫描', () => {
    const output = parsePanelPromptOutput('漫画版面：1 格 · 整页单格。');
    expect(output.source).toBe('text');
    expect(output.cast).toEqual([]);
    expect(output.body).toBe('漫画版面：1 格 · 整页单格。');
    expect(parsePanelPromptOutput('').body).toBe('');
  });

  it('模型把 状态编号 写成字符串、用英文键也能收', () => {
    expect(parseRawCastItems('[{"code":"A1","state":"A1-2","evidence":"黑甲"}]')).toEqual([
      { asset: 'A1', name: '', states: ['A1-2'], evidence: '黑甲' },
    ]);
    expect(parseRawCastItems('{"分镜":[{"分镜序号":7,"出场资产":[{"资产编号":"S1","状态编号":[]}]}]}')).toEqual([
      { asset: 'S1', name: '', states: [], evidence: '' },
    ]);
  });

  // 2026-12-11：`原文依据` 从协议下线（不校验、不落库），改成写「资产名」——
  // 编号是索引键、容易错一位，名字是语义键，可以交叉校验 / 兜底绑定。
  it('资产名照抄名册：解析后有 name 字段，编号与名字都对', () => {
    const items = parseRawCastItems('[{"资产编号":"A1","资产名":"林小雨","状态编号":[]}]');
    expect(items).toEqual([{ asset: 'A1', name: '林小雨', states: [], evidence: '' }]);
  });

  it('同一「资产::状态」重复声明只保留一条', () => {
    expect(parseRawCastItems('[{"资产编号":"A1","状态编号":["A1-1"]},{"资产编号":"A1","状态编号":["A1-1"]}]')).toHaveLength(1);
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

  // —— 资产名（2026-12-11 替代「原文依据」）：**纯展示字段，绑定只认编号** ——

  it('资产名与编号不一致时仍按编号绑定（名字只是给人看的）', () => {
    const twoChars = buildCastRoster([
      linyu,
      makeAsset({ id: 'asset-chen', name: '陈默', type: 'character', variants: [{ id: 'v-chen', name: '校服' }] as LongProjectAsset['variants'] }),
    ]);
    const { bindings, issues } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A2', name: '林小雨', states: ['A2-1'] }],
      roster: twoChars,
      windowText,
      requireEvidence: false,
    });
    // A2 = 陈默：名字写错了也不改判，编号说了算
    expect(bindings).toHaveLength(1);
    expect(bindings[0].assetId).toBe('asset-chen');
    expect(bindings[0].visualVersionId).toBe('v-chen');
    expect(issues).toEqual([]);
  });

  it('编号不在名册时即使名字对也丢弃（不按名字兜底）', () => {
    const { bindings, issues } = toCastBindings({
      order: 3,
      cast: [{ asset: 'A9', name: '教室', states: [] }],
      roster,
      windowText,
      requireEvidence: false,
    });
    expect(bindings).toEqual([]);
    expect(issues).toEqual([{ order: 3, code: 'A9', reason: 'unknown-asset' }]);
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

describe('panelCast · 落库口径：以本次为准', () => {
  it('画面描述给出的出场资产直接落成绑定，不保留旧的手工绑定', () => {
    const existing: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-class', assetName: '教室', visualVersionId: 'v-dusk', visualVersionName: '黄昏', matchSource: 'manual' },
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-plain', visualVersionName: '便装', matchSource: 'manual' },
    ];
    const cast: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
    ];
    const next = castBindingsFor(cast);
    // 旧绑定（含 manual）全部被覆盖：描述里只出现了林小雨的战斗服
    expect(next.map((binding) => `${binding.assetName}:${binding.visualVersionName}:${binding.matchSource}`)).toEqual([
      '林小雨:战斗服:model',
    ]);
    // 入参不被改写
    expect(existing).toHaveLength(2);
  });

  it('同一资产重复出现在 cast 里也不会翻倍', () => {
    const cast: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
    ];
    expect(castBindingsFor(cast)).toHaveLength(1);
  });

  it('用户移除过的身份不会因为重新推导描述而复活（静音在落库口同样生效）', () => {
    const cast: LongProjectStoryboardAssetBinding[] = [
      { assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-armor', visualVersionName: '战斗服', matchSource: 'model' },
      { assetId: 'asset-class', assetName: '教室', visualVersionId: 'v-dusk', visualVersionName: '黄昏', matchSource: 'model' },
    ];
    const next = castBindingsFor(cast, ['asset-lin::v-armor']);
    expect(next.map((binding) => binding.assetId)).toEqual(['asset-class']);
    // 静音的是「资产::状态」，同资产别状态不受影响
    expect(castBindingsFor(cast, ['asset-lin::v-plain'])).toHaveLength(2);
  });

  it('前情绑定文本用「资产名（状态名）·、分隔」', () => {
    expect(formatCastBindings([
      { assetId: 'a', assetName: '林小雨', visualVersionId: 'v', visualVersionName: '便装', matchSource: 'model' },
      { assetId: 'b', assetName: '教室', matchSource: 'model' },
    ])).toBe('林小雨（便装）、教室');
  });
});
