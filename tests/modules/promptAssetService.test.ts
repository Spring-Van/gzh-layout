import { describe, expect, it } from 'vitest'
import {
  auditPanelAssetBindings,
  buildAssetNameIndex,
  cellScanText,
  formatPanelBindingAuditIssues,
  syncPanelsAutoBindings,
} from '../../src/modules/comic/services/promptAssetService'
import type { LongProjectAsset, LongProjectStoryboardPanel } from '../../src/modules/comic/types'

const assets = [
  {
    id: 'a1', type: 'character', name: '林小雨', aliases: ['小雨'], variants: [
      { id: 'v1', name: '便装', referenceImageIds: ['casual'] },
      { id: 'v2', name: '战斗服', tags: ['作战姿态'], referenceImageIds: ['battle'] },
    ],
  },
  {
    id: 'a2', type: 'scene', name: '训练场', aliases: [], variants: [
      { id: 'v3', name: '白天', referenceImageIds: ['field'] },
    ],
  },
] as unknown as LongProjectAsset[]

const fallback = (asset: LongProjectAsset) => asset.variants[0]

describe('promptAssetService · 逐格自动绑定', () => {
  it('人物字段、动作字段和画面字段中的资产都会绑定到当前格', () => {
    expect(cellScanText({ content: '', cast: '林小雨', action: '林小雨推门', expression: '紧张', } as any)).toContain('林小雨')
    const panel = {
      id: 'p1', order: 1, content: '一页', assetBindings: [], cells: [
        { content: '铁门被推开', cast: '林小雨', action: '林小雨推门', assetBindings: [] },
        { content: '训练场中央', assetBindings: [] },
      ],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings).toMatchObject([
      { assetId: 'a1', visualVersionId: 'v1', matchSource: 'auto-text' },
    ])
    expect(synced.cells?.[1].assetBindings).toMatchObject([
      { assetId: 'a2', visualVersionId: 'v3', matchSource: 'auto-text' },
    ])
    expect(synced.assetBindings.map((binding) => binding.assetId)).toEqual(['a1', 'a2'])
  })

  it('对白只提到资产时不视为画面出场，避免发送画外角色参考图', () => {
    const panel = {
      id: 'p1', order: 1, content: '一页', assetBindings: [], cells: [
        { content: '空荡的走廊', cast: '', speaker: '路人', dialogue: '林小雨已经离开训练场了', assetBindings: [] },
      ],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings).toEqual([])
    expect(synced.assetBindings).toEqual([])
  })

  it('同一资产在后一格出现时沿用前一格自动状态，并且页级汇总取最后一格', () => {
    const panel = {
      id: 'p1', order: 1, content: '换装', assetBindings: [], cells: [
        { content: '林小雨穿便装', assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'model' }] },
        { content: '林小雨继续前进', assetBindings: [] },
      ],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[1].assetBindings?.[0]).toMatchObject({ assetId: 'a1', visualVersionId: 'v1' })
    expect(synced.assetBindings[0]).toMatchObject({ assetId: 'a1', visualVersionId: 'v1' })
  })

  it('格内明确出现视觉状态名时优先切换状态，不盲目沿用上一状态', () => {
    const panel = {
      id: 'p1', order: 1, content: '换装', assetBindings: [], cells: [
        { content: '林小雨穿便装', assetBindings: [] },
        { content: '林小雨换上战斗服', assetBindings: [] },
      ],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings?.[0]).toMatchObject({ visualVersionId: 'v1' })
    expect(synced.cells?.[1].assetBindings?.[0]).toMatchObject({ visualVersionId: 'v2', visualVersionName: '战斗服' })
    // 多状态语义：格级声明的两个状态在页级各留一条（不再折叠成「镜末状态」一条）
    expect(synced.assetBindings.map((item) => item.visualVersionId)).toEqual(['v1', 'v2'])
  })

  it('审计能指出文本出现但格级没有绑定的资产', () => {
    const panel = {
      id: 'p1', order: 1, content: '一页', assetBindings: [], cells: [
        { content: '林小雨站在训练场', assetBindings: [] },
      ],
    } as unknown as LongProjectStoryboardPanel
    const issues = auditPanelAssetBindings(panel, buildAssetNameIndex(assets))
    expect(issues.map((issue) => [issue.cellIndex, issue.asset?.id])).toEqual([[0, 'a1'], [0, 'a2']])
    expect(formatPanelBindingAuditIssues(issues)).toEqual(['林小雨（未绑定）', '训练场（未绑定）'])
  })

  it('审计摘要会合并同一资产的重复问题并保留原因', () => {
    expect(formatPanelBindingAuditIssues([
      { cellIndex: 0, label: '测验魔石碑', reason: 'missing-variant' },
      { cellIndex: 1, label: '测验魔石碑', reason: 'missing-variant' },
      { cellIndex: 1, label: '旧资产', reason: 'unmatched-asset' },
    ])).toEqual(['测验魔石碑（未确定视觉状态）', '旧资产（资产未匹配）'])
  })

  it('重名别名不静默绑定到第一个资产，审计要求人工确认', () => {
    const ambiguousAssets = [
      ...assets,
      { id: 'a3', type: 'character', name: '周小雨', aliases: ['小雨'], variants: [{ id: 'v4', name: '常态', referenceImageIds: [] }] } as unknown as LongProjectAsset,
    ]
    const panel = {
      id: 'p1', order: 1, content: '一页', assetBindings: [], cells: [{ content: '小雨推门进来', assetBindings: [] }],
    } as unknown as LongProjectStoryboardPanel
    const index = buildAssetNameIndex(ambiguousAssets)
    const [synced] = syncPanelsAutoBindings([panel], index, fallback)
    expect(synced.cells?.[0].assetBindings).toEqual([])
    expect(auditPanelAssetBindings(synced, index)).toMatchObject([
      { cellIndex: 0, reason: 'ambiguous-name' },
    ])
  })

  it('文字明确写出新状态时覆盖手动状态，并清除旧状态的手选参考图', () => {
    const panel = {
      id: 'p1', order: 1, content: '换装',
      assetBindings: [{
        assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', visualVersionName: '战斗服',
        matchSource: 'manual', referenceImageIds: ['battle'], selectedImageIds: ['battle'],
      }],
      cells: [{
        content: '林小雨穿便装站着',
        assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'auto-text' }],
      }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings?.[0]).toMatchObject({ visualVersionId: 'v1', matchSource: 'auto-text' })
    expect(synced.assetBindings[0]).toMatchObject({ visualVersionId: 'v1', matchSource: 'auto-text' })
    expect(synced.assetBindings[0].selectedImageIds).toBeUndefined()
  })

  it('manual 是用户锚点：名字从画面描述里消失也不自动删除（auto-text 才会被清）', () => {
    const panel = {
      id: 'p1', order: 1, content: '空房间', imagePrompt: '画面内容：空房间内没有人物',
      assetBindings: [{
        assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', visualVersionName: '战斗服',
        matchSource: 'manual', referenceImageIds: ['battle'], selectedImageIds: ['battle'],
      }],
      cells: [{
        content: '空房间',
        assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', visualVersionName: '战斗服', matchSource: 'manual' }],
      }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings?.map((item) => [item.assetId, item.matchSource])).toEqual([['a1', 'manual']])
    expect(synced.assetBindings.map((item) => [item.assetId, item.matchSource])).toEqual([['a1', 'manual']])
  })

  it('auto-text 绑定在名字从画面描述里消失时仍会被移除', () => {
    const panel = {
      id: 'p1', order: 1, content: '空房间', imagePrompt: '画面内容：空房间内没有人物',
      assetBindings: [{
        assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', visualVersionName: '战斗服',
        matchSource: 'auto-text', referenceImageIds: ['battle'],
      }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings).toEqual([])
  })

  it('已有 AI 判定（model）的资产：扫描不再给同一资产追加 auto-text 状态', () => {
    // cells 已退役（分镜 = 剧本行），实际走的就是这条页级路径：判定说「便装」，
    // 画面描述里出现「战斗服」时不能又生成一条 auto-text，否则参考图会变成两张。
    const panel = {
      id: 'p1', order: 1, content: '她把外套甩在椅背上',
      imagePrompt: '林小雨穿战斗服站在门口',
      assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'model' }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings.map((item) => [item.visualVersionId, item.matchSource]))
      .toEqual([['v1', 'model']])
  })

  it('同一资产在格内容与画面描述写出不同状态时保留两个状态来源', () => {
    const panel = {
      id: 'p1', order: 1, content: '换装', imagePrompt: '林小雨穿战斗服冲出门',
      assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'model' }],
      cells: [{
        content: '林小雨穿便装站在门边',
        assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'model' }],
      }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.cells?.[0].assetBindings?.[0]).toMatchObject({ visualVersionId: 'v1' })
    // 格级已声明 便装(model)，画面描述又提到 战斗服 → 页级两条并存（多状态）
    expect(synced.assetBindings.map((item) => [item.visualVersionId, item.matchSource]))
      .toEqual([['v1', 'model'], ['v2', 'auto-text']])
  })

  it('画面描述写视觉状态标签时与手选状态并存（manual 是锚点，不被自动覆盖）', () => {
    const panel = {
      id: 'p1', order: 1, content: '', imagePrompt: '林小雨进入作战姿态',
      assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'manual' }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings.map((item) => [item.visualVersionId, item.matchSource]))
      .toEqual([['v1', 'manual'], ['v2', 'auto-text']])
  })

  it('手动移除过的「资产::状态」不会被自动绑定重新加回来', () => {
    const panel = {
      id: 'p1', order: 1, content: '林小雨走进训练场', imagePrompt: '画面内容：林小雨走进训练场',
      assetBindings: [],
      // 本镜资产弹层里移除过「林小雨 · 便装」
      mutedBindingKeys: ['a1::v1'],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings.map((item) => item.assetId)).toEqual(['a2'])
  })

  it('静音只作用于被移除的那一个状态，同资产其它状态照常自动绑定', () => {
    const panel = {
      id: 'p1', order: 1, content: '林小雨换上战斗服', imagePrompt: '画面内容：林小雨换上战斗服',
      assetBindings: [],
      mutedBindingKeys: ['a1::v1'],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings.map((item) => [item.assetId, item.visualVersionId]))
      .toEqual([['a1', 'v2']])
  })

  it('没有画面描述就不绑定：剧本原文里「提到」的名字不等于画面出场', () => {
    const panel = {
      id: 'p1', order: 1, content: '林小雨站在训练场中央',
      assetBindings: [],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings).toEqual([])
  })

  it('model（画面描述产出的出场资产）不被名字清理误删：描述只用代词时绑定仍在', () => {
    const panel = {
      id: 'p1', order: 1, content: '她把外套甩在椅背上',
      imagePrompt: '画面内容：她站在门口，衣角被风吹起。',
      assetBindings: [{ assetId: 'a1', assetName: '林小雨', visualVersionId: 'v1', visualVersionName: '便装', matchSource: 'model' }],
    } as unknown as LongProjectStoryboardPanel
    const [synced] = syncPanelsAutoBindings([panel], buildAssetNameIndex(assets), fallback)
    expect(synced.assetBindings.map((item) => [item.assetId, item.matchSource])).toEqual([['a1', 'model']])
  })
})
