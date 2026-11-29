import { describe, expect, it } from 'vitest'
import { backfillPanelAutoBindings, releaseMutedBindingsByEvidence, resetModelBindings } from '../../src/modules/comic/services/assetExtractionConfirm'
import type {
  LongProjectAsset,
  LongProjectAssetType,
  LongProjectAssetVariant,
  LongProjectStoryboardPanel,
} from '../../src/modules/comic/types'

/**
 * 「重新确认本章资产」要能解除**出处真区间明确声明**的静音（2026-11-26）。
 *
 * 背景（用户实报）：把出处手改成 `分镜 1、2｜…` 后重新确认，分镜 1 的「沈简 · 高中时期 · 校服」
 * 仍然没有绑定 —— 因为分镜 1 上留着一条 `mutedBindingKeys`（用户早前手动移除过），
 * 自动层出口把它滤掉了。整章重建的强操作必须按本次声明解除这些静音，否则永远加不回来。
 *
 * 但反过来不能一律清空：用户删掉的、本次出处**没有声明**的身份必须继续静音
 * （例如场景按「段」全章常驻推出来的绑定），否则就是「删了又回来」。
 */

const CHAPTER = 'c1'

function variant(id: string, name: string, evidence?: Array<{ scriptLine?: number; endLine?: number; text: string }>): LongProjectAssetVariant {
  return {
    id,
    name,
    evidence: evidence?.map((ref) => ({ ...ref, chapterId: CHAPTER })),
    referenceImageIds: [`img-${id}`],
    sourceChapterIds: [CHAPTER],
    createdAt: 1,
    updatedAt: 1,
  }
}

function asset(id: string, type: LongProjectAssetType, name: string, variants: LongProjectAssetVariant[]): LongProjectAsset {
  return {
    id,
    type,
    name,
    aliases: [],
    fixedTraits: [],
    sourceChapterIds: [CHAPTER],
    status: 'confirmed',
    variants,
    createdAt: 1,
    updatedAt: 1,
  }
}

function panel(order: number, content: string, extra?: Partial<LongProjectStoryboardPanel>): LongProjectStoryboardPanel {
  return {
    id: `p${order}`,
    order,
    content,
    scriptLine: order - 1,
    assetBindings: [],
    ...extra,
  }
}

const nested = '我从小就很笨。幼儿园组织测智商，别人都有一百二，我只有八十五。'
const kitchen = '热牛奶时，我还在想这件事。无意间碰到冒着热气的锅柄。'

function world() {
  const hero = asset('a1', 'character', '沈简', [
    // 高中：1、2 两镜（解析后是真区间 1-2），旁白原句到第 14 镜才说出口 —— 正常剧本跳跃
    variant('v1', '高中时期·校服', [{ scriptLine: 1, endLine: 2, text: nested }]),
    variant('v2', '婚后居家·家居服', [{ scriptLine: 7, endLine: 12, text: kitchen }]),
  ])
  // 场景只有 7-12 一段 → 「段」规则把它推到全章（推断，不是声明）
  const kitchenScene = asset('s1', 'scene', '池家厨房', [variant('sv1', '全章默认', [{ scriptLine: 7, endLine: 12, text: kitchen }])])
  return { hero, kitchenScene, assets: [hero, kitchenScene] }
}

describe('重新确认 · 解除出处声明的静音', () => {
  it('真区间覆盖到的镜：静音被解除，重新确认后能绑上', () => {
    const { assets } = world()
    const panels = [
      panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。', {
        mutedBindingKeys: ['a1::v1'],
      }),
      panel(2, '他长得帅，篮球打得好，品学兼优。'),
    ]
    const released = releaseMutedBindingsByEvidence(panels, assets, CHAPTER)
    expect(released[0].mutedBindingKeys).toBeUndefined()

    const after = backfillPanelAutoBindings(released, assets, CHAPTER, {},)
    expect(after[0].assetBindings.map((b) => `${b.assetName}:${b.visualVersionName}`)).toContain('沈简:高中时期·校服')
  })

  it('推断出来的身份（场景段全章常驻）继续静音 —— 用户删过的不能白回来', () => {
    const { assets } = world()
    const panels = [
      panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。'),
      panel(2, '他长得帅，篮球打得好，品学兼优。', { mutedBindingKeys: ['s1::sv1'] }),
    ]
    // 场景变体 id 与静音键对齐（真区间 7-12 不含第 2 镜，它是「段」推出来的）
    const released = releaseMutedBindingsByEvidence(panels, assets, CHAPTER)
    expect(released[1].mutedBindingKeys).toEqual(['s1::sv1'])
    const after = backfillPanelAutoBindings(released, assets, CHAPTER, {})
    expect(after[1].assetBindings.some((b) => b.assetName === '池家厨房')).toBe(false)
  })

  it('没有静音的镜保持原引用（幂等，不产生无谓写库）', () => {
    const { assets } = world()
    const panels = [panel(1, '第一行'), panel(2, '第二行')]
    const released = releaseMutedBindingsByEvidence(panels, assets, CHAPTER)
    expect(released[0]).toBe(panels[0])
    expect(released[1]).toBe(panels[1])
  })

  // 2026-11-27：口径改为「本镜被本次出处声明」就解除 —— 单点（幼儿园 14 这种）也算声明。
  // 与 `buildAppearanceSpans` 的落绑定一致：这次确认会绑上的身份，旧静音必须解除，
  // 否则又是「重新确认了还是不绑」。真正没声明的镜仍然静音（上一条用例守着）。
  it('单点声明的镜同样解除静音（重新确认按本次出处整章重建）', () => {
    const { assets } = world()
    assets[0].variants = [variant('v1', '高中时期·校服', [{ scriptLine: 1, text: nested }])]
    const panels = [panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。', { mutedBindingKeys: ['a1::v1'] })]
    const released = releaseMutedBindingsByEvidence(panels, assets, CHAPTER)
    expect(released[0].mutedBindingKeys).toBeUndefined()
  })

  it('无原句的单点声明也算（号段写法被用户删过也能恢复）', () => {
    const { assets } = world()
    assets[0].variants = [variant('v1', '高中时期·校服', [{ scriptLine: 1, text: '' }])]
    const panels = [panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。', { mutedBindingKeys: ['a1::v1'] })]
    const released = releaseMutedBindingsByEvidence(panels, assets, CHAPTER)
    expect(released[0].mutedBindingKeys).toBeUndefined()
  })
})

/**
 * 重新确认要重置「AI 判定」层（2026-11-27）。
 *
 * 用户实报：出处写 `1、2、3、15…25`（高中）、`4-13、31-49`（成年），落库完全正确，
 * 但分镜 3 绑的却是「成年·通勤日常装」。原因是分镜 3 上有一条 `matchSource: 'model'`
 * —— 早前跑过「分镜资产判定」，错判成成年；model 优先级高于 evidence/span，
 * 而确认流程只重算后面两层，旧判定永远压着新出处。
 */
describe('重新确认 · 重置 AI 判定层', () => {
  /** 高中 1-3 ／ 成年 4-5，分镜 3 被旧判定写成了成年。 */
  function judged() {
    const hero = asset('a1', 'character', '沈简', [
      variant('v-adult', '成年时期·通勤日常装', [{ scriptLine: 4, endLine: 5, text: '哪怕后来，我们一夜情后，奉子成婚。' }]),
      variant('v-high', '高中时期·夏季校园装', [{ scriptLine: 1, endLine: 3, text: '' }]),
    ])
    const panels = [
      panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。'),
      panel(2, '他长得帅，篮球打得好，品学兼优。'),
      panel(3, '唯一的缺点，就是有厌蠢症。', {
        assetBindings: [{
          assetId: 'a1', assetName: '沈简', visualVersionId: 'v-adult', visualVersionName: '成年时期·通勤日常装',
          matchSource: 'model', referenceImageIds: ['img-v-adult'],
        }],
      }),
      panel(4, '哪怕后来，我们一夜情后，奉子成婚。'),
    ]
    return { assets: [hero], panels }
  }

  it('旧判定被清掉，分镜 3 按出处绑回高中', () => {
    const { assets, panels } = judged()
    const reset = resetModelBindings(panels)
    expect(reset[2].assetBindings).toHaveLength(0)
    const after = backfillPanelAutoBindings(reset, assets, CHAPTER, {})
    expect(after[2].assetBindings.map((b) => `${b.assetName}:${b.visualVersionName}`)).toEqual(['沈简:高中时期·夏季校园装'])
  })

  it('不清就还是错的（守住根因：判定优先于出处）', () => {
    const { assets, panels } = judged()
    const after = backfillPanelAutoBindings(panels, assets, CHAPTER, {})
    expect(after[2].assetBindings.map((b) => b.visualVersionName)).toEqual(['成年时期·通勤日常装'])
  })

  it('manual 锚点不被重置', () => {
    const { panels } = judged()
    panels[2].assetBindings = [{ ...panels[2].assetBindings[0], matchSource: 'manual' }]
    const reset = resetModelBindings(panels)
    expect(reset[2].assetBindings).toHaveLength(1)
    expect(reset[2].assetBindings[0].matchSource).toBe('manual')
  })

  it('没有判定层的镜保持原引用（幂等）', () => {
    const { panels } = judged()
    const reset = resetModelBindings([panels[0], panels[1]])
    expect(reset[0]).toBe(panels[0])
    expect(reset[1]).toBe(panels[1])
  })
})
