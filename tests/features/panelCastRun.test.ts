import { describe, expect, it } from 'vitest';
import { buildCastRoster, buildCastTargets } from '../../src/modules/comic/services/panelCastService';
import {
  DEFAULT_CAST_BATCH_SIZE,
  usePanelCastRun,
  type PanelCastPatch,
} from '../../src/modules/comic/composables/usePanelCastRun';
import type {
  LongProjectAsset,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
  ModelConfig,
} from '../../src/modules/comic/types';

/**
 * usePanelCastRun：绑定判定的**执行层**。
 * 校验规则本身在 panelCast.test.ts，这里只锁四件事：分批、写库粒度、状态延续、失败/取消不吞不炸。
 */

const model = { id: 'llm-mock', name: 'Mock' } as ModelConfig;

function makePanel(order: number, content: string, assetBindings?: LongProjectStoryboardAssetBinding[]): LongProjectStoryboardPanel {
  return { id: `p-${order}`, order, content, assetBindings: assetBindings ?? [] } as LongProjectStoryboardPanel;
}

const linyu = {
  id: 'asset-lin',
  name: '林小雨',
  type: 'character',
  aliases: [],
  fixedTraits: [],
  sourceChapterIds: [],
  status: 'confirmed',
  createdAt: 0,
  updatedAt: 0,
  variants: [
    { id: 'v-plain', name: '便装', anchor: '全章默认' },
    { id: 'v-armor', name: '战斗服', anchor: '第十二话换装后' },
  ],
} as unknown as LongProjectAsset;
const roster = buildCastRoster([linyu]);

/** 从输入提示词里抓本批镜号（输入段仍是 `## 分镜 N`），据此造返回值。 */
function ordersIn(prompt: string): number[] {
  return [...prompt.matchAll(/## 分镜 (\d+)/g)].map((match) => Number(match[1]));
}

describe('panelCast · 判定上下文', () => {
  it('窗口是前 5 行 / 后 2 行，边界镜不越界', () => {
    const panels = Array.from({ length: 10 }, (_, index) => makePanel(index + 1, `第${index + 1}行`));
    const targets = buildCastTargets(panels);
    expect(targets[0].before).toEqual([]);
    expect(targets[0].after).toEqual(['第2行', '第3行']);
    expect(targets[7].before).toEqual(['第3行', '第4行', '第5行', '第6行', '第7行']);
    expect(targets[7].after).toEqual(['第9行', '第10行']);
    expect(targets[9].after).toEqual([]);
  });
});

describe('panelCast · 批量执行', () => {
  it(`按 ${DEFAULT_CAST_BATCH_SIZE} 镜一批调用，写库也是逐批`, async () => {
    const panels = Array.from({ length: 20 }, (_, index) => makePanel(index + 1, `她把外套甩在椅背上（第${index + 1}行）`));
    const batches: PanelCastPatch[] = [];
    const prompts: number[][] = [];
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (patches) => { batches.push(...patches); },
      request: async (prompt) => {
        const orders = ordersIn(prompt);
        prompts.push(orders);
        return JSON.stringify(orders.map((order) => ({ panel: order, cast: [] })));
      },
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels });
    expect(prompts).toEqual([
      Array.from({ length: 15 }, (_, index) => index + 1),
      [16, 17, 18, 19, 20],
    ]);
    expect(batches.map((patch) => patch.panelId)).toHaveLength(20);
    expect(result).toMatchObject({ total: 20, done: 20, failed: 0 });
    expect(run.done.value).toBe(20);
    expect(run.busy.value).toBe(false);
  });

  it('只补空镜：有绑定的镜不进请求，全是空镜的章才全跑', async () => {
    const bound: LongProjectStoryboardAssetBinding = {
      assetId: 'asset-lin', assetName: '林小雨', visualVersionId: 'v-plain', visualVersionName: '便装', matchSource: 'evidence',
    };
    const panels = [
      makePanel(1, '她把外套甩在椅背上', [bound]),
      makePanel(2, '她转身走进雨里'),
      makePanel(3, '教室里只剩她一个人'),
    ];
    const prompts: number[][] = [];
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async () => {},
      request: async (prompt) => {
        const orders = ordersIn(prompt);
        prompts.push(orders);
        return JSON.stringify(orders.map((order) => ({ panel: order, cast: [] })));
      },
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels, onlyUnbound: true });
    expect(prompts).toEqual([[2, 3]]);
    expect(result).toMatchObject({ total: 2, done: 2, failed: 0 });
  });

  it('单镜入口只判这一镜，但上下文仍按全章切', async () => {
    const panels = Array.from({ length: 6 }, (_, index) => makePanel(index + 1, `第${index + 1}行`));
    let received = '';
    const patches: PanelCastPatch[] = [];
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { patches.push(...items); },
      request: async (prompt) => {
        received = prompt;
        return JSON.stringify([{ panel: 4, cast: [] }]);
      },
    });
    const result = await run.run({
      model,
      templateContent: '{{待判定分镜}}',
      panels,
      panelId: 'p-4',
    });
    expect(ordersIn(received)).toEqual([4]);
    expect(received).toContain('上文：第1行 ／ 第2行 ／ 第3行');
    expect(received).toContain('下文：第5行 ／ 第6行');
    expect(patches).toEqual([{ panelId: 'p-4', cast: [] }]);
    expect(result).toMatchObject({ total: 1, done: 1, failed: 0 });
  });

  it('states 为空时沿用上一镜的状态（跨批也成立）', async () => {
    const panels = [
      makePanel(1, '她把外套甩在椅背上，露出里面那身黑甲'),
      makePanel(2, '她没有回头，只是把手套紧了紧'),
    ];
    const batches: PanelCastPatch[] = [];
    let call = 0;
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { batches.push(...items); },
      request: async (prompt) => {
        call += 1;
        const orders = ordersIn(prompt);
        // 第一镜明确写状态，第二镜 states 留空 → 应由程序延续
        return JSON.stringify(orders.map((order) => ({
          panel: order,
          cast: order === 1
            ? [{ asset: 'A1', states: ['A1-2'], evidence: '露出里面那身黑甲' }]
            : [{ asset: 'A1', states: [], evidence: '把手套紧了紧' }],
        })));
      },
    });
    await run.run({ model, templateContent: '{{待判定分镜}}', panels, batchSize: 1 });
    expect(call).toBe(2);
    expect(batches[0].cast[0].visualVersionId).toBe('v-armor');
    expect(batches[1].cast[0].visualVersionId).toBe('v-armor');
  });
});

describe('panelCast · 失败与取消', () => {
  it('模型漏写某镜：计失败、不产生该镜 patch（原绑定不动）', async () => {
    const panels = [makePanel(1, '甲'), makePanel(2, '乙')];
    const patches: PanelCastPatch[] = [];
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { patches.push(...items); },
      request: async () => JSON.stringify([{ panel: 1, cast: [] }]),
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels });
    expect(result).toMatchObject({ total: 2, done: 1, failed: 1 });
    expect(patches.map((patch) => patch.panelId)).toEqual(['p-1']);
  });

  it('某批请求报错：只失败这一批，后续批次继续', async () => {
    const panels = Array.from({ length: 4 }, (_, index) => makePanel(index + 1, `第${index + 1}行`));
    const patches: PanelCastPatch[] = [];
    let call = 0;
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { patches.push(...items); },
      request: async (prompt) => {
        call += 1;
        if (call === 1) throw new Error('网络错误');
        return JSON.stringify(ordersIn(prompt).map((order) => ({ panel: order, cast: [] })));
      },
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels, batchSize: 2 });
    expect(call).toBe(2);
    expect(result).toMatchObject({ total: 4, done: 2, failed: 2 });
    expect(patches.map((patch) => patch.panelId)).toEqual(['p-3', 'p-4']);
  });

  it('取消后不再发新请求（正在跑的这批跑完）', async () => {
    const panels = Array.from({ length: 9 }, (_, index) => makePanel(index + 1, `第${index + 1}行`));
    let call = 0;
    const patches: PanelCastPatch[] = [];
    let runRef: ReturnType<typeof usePanelCastRun> | null = null;
    runRef = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { patches.push(...items); },
      request: async (prompt) => {
        call += 1;
        runRef?.cancel();
        return JSON.stringify(ordersIn(prompt).map((order) => ({ panel: order, cast: [] })));
      },
    });
    const result = await runRef.run({ model, templateContent: '{{待判定分镜}}', panels, batchSize: 3 });
    expect(call).toBe(1);
    expect(result).toMatchObject({ total: 9, done: 3, failed: 0 });
    expect(patches).toHaveLength(3);
  });

  it('名册为空：一次请求都不发，全部计失败', async () => {
    const run = usePanelCastRun({
      resolveRoster: () => buildCastRoster([]),
      resolveFallbackVariant: () => undefined,
      applyCast: async () => { throw new Error('不该写库'); },
      request: async () => { throw new Error('不该调用模型'); },
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels: [makePanel(1, '甲')] });
    expect(result).toMatchObject({ total: 1, done: 0, failed: 1 });
  });
});

describe('panelCast · 校验丢弃透传', () => {
  it('名册外编号进 issues，不写进绑定', async () => {
    const panels = [makePanel(1, '她把外套甩在椅背上，露出里面那身黑甲')];
    const patches: PanelCastPatch[] = [];
    const run = usePanelCastRun({
      resolveRoster: () => roster,
      resolveFallbackVariant: () => undefined,
      applyCast: async (items) => { patches.push(...items); },
      request: async () => JSON.stringify([
        { panel: 1, cast: [{ asset: 'A9', states: [], evidence: '露出里面那身黑甲' }] },
      ]),
    });
    const result = await run.run({ model, templateContent: '{{待判定分镜}}', panels });
    expect(patches[0].cast).toEqual([]);
    expect(result.issues.map((issue) => issue.reason)).toEqual(['unknown-asset']);
  });
});
