import { describe, expect, it } from 'vitest'
import { buildAssetGlossaryText, buildChapterPanelPromptPrompt, buildPanelPromptPrompt, DEFAULT_ASSET_ROSTER_NOTES } from '../../src/modules/comic/services/panelPromptService'
import { buildAssetNameIndex, buildPanelBindingScanText, syncPanelsAutoBindings } from '../../src/modules/comic/services/promptAssetService'
import type { LongProjectAsset, LongProjectAssetType, LongProjectAssetVariant, LongProjectStoryboardPanel } from '../../src/modules/comic/types'

/**
 * 「剧本 → 资产 → 画面描述 → 绑定」的**词汇对齐**守卫（2026-11-29）。
 *
 * 断链的根因是两个 LLM 环节没有共享词汇：资产侧叫「殷总」、描述侧写「上司」；
 * 资产侧叫「池家住宅开放式餐厨起居区」、描述侧写「厨房」—— 生成完按名字绑定 0 命中。
 * 这里锁三件事：
 * ① 名册把规范名 + 别名交给描述环节，模型写出来的就是库里的名字；
 * ② 描述是**在场**的唯一事实来源（没描述 = 不绑定；有描述只扫描述）；
 * ③ 描述里的「文字元素」（台词/旁白）不参与扫描 —— 台词提到谁不等于谁出场。
 */

const CHAPTER = 'c1'
const TYPE_LABEL: Record<LongProjectAssetType, string> = { character: '人物', scene: '场景', prop: '道具' }

function variant(id: string, name: string): LongProjectAssetVariant {
  return {
    id,
    name,
    referenceImageIds: [],
    sourceChapterIds: [CHAPTER],
    createdAt: 1,
    updatedAt: 1,
  }
}

function asset(id: string, type: LongProjectAssetType, name: string, variants: LongProjectAssetVariant[], aliases: string[] = []): LongProjectAsset {
  return {
    id,
    type,
    name,
    aliases,
    fixedTraits: [],
    sourceChapterIds: [CHAPTER],
    status: 'confirmed',
    variants,
    createdAt: 1,
    updatedAt: 1,
  }
}

function panel(order: number, content: string, imagePrompt = ''): LongProjectStoryboardPanel {
  return {
    id: `p${order}`,
    order,
    content,
    scriptLine: order - 1,
    imagePrompt,
    assetBindings: [],
  }
}

const assetNames = (asset: LongProjectAsset) => TYPE_LABEL[asset.type]

describe('资产名册（描述环节的共享词汇）', () => {
  const boss = asset('a1', 'character', '殷总', [variant('v1', '成年·西装装')], ['上司', '周总'])
  const kitchen = asset('a2', 'scene', '厨房', [variant('v2', '全章默认')])
  const note = asset('a3', 'prop', '纸条', [variant('v3', '全章默认')])

  it('按人物／场景／道具分组，规范名在前、别名在括号里', () => {
    const text = buildAssetGlossaryText([boss, kitchen, note])
    expect(text).toContain('人物：殷总（别名：上司／周总）')
    expect(text).toContain('场景：厨房')
    expect(text).toContain('道具：纸条')
    expect(text).toContain('一律写规范名')
  })

  it('名册是命名映射不是白名单：名册外的次要对象照常画，只是不起专名', () => {
    const text = buildAssetGlossaryText([boss])
    // 不能只说「只用名册里的」，否则模型会把只出现一次的路人/临时场景整个省掉
    expect(text).toContain('照常按画面需要画')
    expect(text).toContain('不给姓名、不起专名、不写成资产名')
    // 剧本里有名字、有台词、承担剧情动作的，仍然要写，不许因为不在名册就删
    expect(text).toContain('不要省略')
  })

  it('名册列全库：不再按本章已有绑定过滤（否则首次推导永远绑不上新资产）', () => {
    const used = { ...panel(1, '正文'), assetBindings: [{ assetId: 'a1', assetName: '殷总', visualVersionId: 'v1', visualVersionName: '成年·西装装', matchSource: 'manual' as const }] }
    const text = buildAssetGlossaryText([boss, kitchen, note], { focusPanel: used })
    expect(text).toContain('殷总')
    // 之前只列「本章用到」的资产，结果没绑过的厨房/纸条被挡在名册外，模型永远写不出来
    expect(text).toContain('厨房')
    expect(text).toContain('纸条')
  })

  it('没有资产时给出「按剧本称呼写」的说明，而不是空段', () => {
    expect(buildAssetGlossaryText([])).toContain('尚未建立资产')
  })

  it('逐镜名册标出这一镜的视觉状态（描述层不能自己猜年龄与服装）', () => {
    const twoStates = asset('a1', 'character', '殷总', [variant('v1', '成年·西装装'), variant('v2', '高中·校服装')], ['上司'])
    const bound = {
      ...panel(1, '殷总站在校门口'),
      assetBindings: [{ assetId: 'a1', assetName: '殷总', visualVersionId: 'v2', visualVersionName: '高中·校服装', matchSource: 'evidence' as const }],
    }
    const text = buildAssetGlossaryText([twoStates], { focusPanel: bound })
    expect(text).toContain('殷总〔本镜：高中·校服装〕')
    expect(text).toContain('按那个状态的外观画')
    // 整章版拿不到「本镜」概念，不能出现这个标注
    const chapter = buildChapterPanelPromptPrompt({ templateContent: '{{资产名册}}', panels: [bound], assets: [twoStates] })
    expect(chapter).not.toContain('〔本镜：')
  })

  it('两份描述模板都把名册渲染进提示词（变量不同源就会再次断链）', () => {
    const template = '【资产名册】\n{{资产名册}}\n【分镜】\n{{全章分镜}}'
    const chapter = buildChapterPanelPromptPrompt({ templateContent: template, panels: [panel(1, '殷总走进厨房')], assets: [boss, kitchen] })
    expect(chapter).toContain('殷总（别名：上司／周总）')
    expect(chapter).toContain('厨房')
    expect(chapter).toContain('分镜1：殷总走进厨房')

    const single = buildPanelPromptPrompt({
      templateContent: '【资产名册】\n{{资产名册}}\n【当前分镜】\n{{当前分镜}}',
      panel: panel(1, '殷总走进厨房'),
      chapterOutline: '',
      prevEntries: [],
      assets: [boss, kitchen],
    })
    expect(single).toContain('殷总（别名：上司／周总）')
  })

  it('说明段是纯文本：默认文案不含占位符，「按本镜状态画」由代码在名册有〔本镜：…〕标注时自动前置', () => {
    expect(DEFAULT_ASSET_ROSTER_NOTES).not.toContain('{{')
    expect(DEFAULT_ASSET_ROSTER_NOTES).toContain('只能使用方括号编号')
    const bound = {
      ...panel(1, '殷总站在校门口'),
      assetBindings: [{ assetId: 'a1', assetName: '殷总', visualVersionId: 'v1', visualVersionName: '成年·西装装', matchSource: 'evidence' as const }],
    }
    const single = buildAssetGlossaryText([boss], { focusPanel: bound, includeCodes: true })
    expect(single).toContain('带〔本镜：状态名〕的资产')
    expect(single).toContain('只能使用方括号编号')
    // 自动句紧挨着名册正文，在说明段之前
    expect(single.indexOf('带〔本镜：状态名〕的资产')).toBeLessThan(single.indexOf('名册内出现的资产'))
    // 本镜还没有任何已定状态时，这行不该硬塞（没有〔本镜：…〕标注就别解释它）
    expect(buildAssetGlossaryText([boss], { includeCodes: true })).not.toContain('带〔本镜：状态名〕的资产')
    // 整章没有「本镜」概念：自动句不出现，说明段照常
    const chapter = buildChapterPanelPromptPrompt({ templateContent: '{{资产名册}}', panels: [bound], assets: [boss] })
    expect(chapter).not.toContain('带〔本镜：状态名〕的资产')
    expect(chapter).toContain('只能使用方括号编号')
  })

  it('项目级说明段整段替换默认，写啥显示啥（不解析占位符、不补默认句）', () => {
    const bound = {
      ...panel(1, '殷总站在校门口'),
      assetBindings: [{ assetId: 'a1', assetName: '殷总', visualVersionId: 'v1', visualVersionName: '成年·西装装', matchSource: 'evidence' as const }],
    }
    const notes = '资产名册只用来对名字。\n画面上不要出现任何文字标注。'
    const text = buildAssetGlossaryText([boss], { focusPanel: bound, includeCodes: true, notes })
    expect(text).toContain('资产名册只用来对名字。')
    expect(text).toContain('画面上不要出现任何文字标注。')
    // 「按本镜状态画」是代码按条件自动加的，与用户文案无关，仍然在
    expect(text).toContain('带〔本镜：状态名〕的资产')
    // 用户没写的默认句不会偷偷补回来
    expect(text).not.toContain('名册内出现的资产')
    expect(text).not.toContain('名册外的次要对象')
    // 用户文案里就算写了双大括号也原样输出，不当占位符解析
    const literal = buildAssetGlossaryText([boss], { includeCodes: true, notes: '保留 {{本镜}} 字面' })
    expect(literal).toContain('保留 {{本镜}} 字面')
    expect(literal).not.toContain('带〔本镜：状态名〕的资产')
  })
})

describe('绑定只认画面描述', () => {
  const boss = asset('a1', 'character', '殷总', [variant('v1', '成年·西装装')], ['上司'])
  const kitchen = asset('a2', 'scene', '厨房', [variant('v2', '全章默认')])

  const setup = (panels: LongProjectStoryboardPanel[]) => syncPanelsAutoBindings(
    panels,
    buildAssetNameIndex([boss, kitchen]),
    (item) => item.variants[0],
  )

  it('描述里写了就绑上（描述是画面真相）', () => {
    const prompt = [
      '## 分镜 3',
      '漫画版面：三格悬浮散格',
      '第1格：',
      '景别与镜头：中景',
      '画面内容：池年站在厨房台面前，手里攥着纸条。',
      '表现元素：网点',
      '文字元素：对白：「殷总来了」',
    ].join('\n')
    const [, , p3] = setup([
      panel(1, '殷总坐在办公室'),
      panel(2, '殷总抬头'),
      panel(3, '池年走进来', prompt),
      panel(4, '池年抬头'),
    ])
    expect(p3.assetBindings.map((binding) => binding.assetId).sort()).toEqual(['a2'])
  })

  it('描述的文字元素里提到名字不算出场（台词/旁白不产生绑定）', () => {
    const prompt = [
      '## 分镜 5',
      '第1格：',
      '画面内容：空荡的走廊，灯管闪了两下。',
      '文字元素：旁白：「殷总已经走了三天。」',
    ].join('\n')
    const [, , , , p5] = setup([
      panel(1, '殷总坐在办公室'),
      panel(2, '殷总抬头'),
      panel(3, '池年走进来'),
      panel(4, '池年抬头'),
      panel(5, '走廊空了', prompt),
    ])
    expect(p5.assetBindings.map((binding) => binding.assetId)).not.toContain('a1')
  })

  it('没有描述 = 不绑定（剧本台词里提到的名字不进绑定）', () => {
    const [, , , p4] = setup([
      panel(1, '殷总坐在办公室'),
      panel(2, '殷总抬头'),
      panel(3, '池年走进来'),
      panel(4, '池年后来说殷总那天没来'),
    ])
    expect(p4.assetBindings).toEqual([])
  })

  it('扫描文本只取「画面内容」字段（不含字段名，也没有描述就是空串）', () => {
    expect(buildPanelBindingScanText(panel(1, '剧本原文', '画面内容：厨房\n文字元素：殷总'))).toBe('厨房')
    expect(buildPanelBindingScanText(panel(1, '剧本原文'))).toBe('')
  })

  it('画面内容里的转述句不算出场（屏幕 / 消息 / 回复 / 发给）', () => {
    const prompt = [
      '第1格：',
      '画面内容：宁溪低头看手机，屏幕上显示发给殷总的回复。',
      '文字元素：无',
    ].join('\n')
    const [p] = setup([panel(1, '宁溪发消息', prompt)])
    expect(p.assetBindings).toEqual([])
  })

  it('“把照片发给某人”里的收件人不算画面出场', () => {
    const prompt = '第1格：\n画面内容：她把厨房照片发给殷总，屏幕显示缩略图。'
    const [p] = setup([panel(1, '发照片', prompt)])
    expect(p.assetBindings.map((binding) => binding.assetId)).not.toContain('a1')
  })

  it('照片 / 视频里能看到形象的人仍算出场（与模板的出场资产口径一致）', () => {
    const prompt = '第1格：\n画面内容：手机屏幕上的一张照片清晰显示殷总，背景是厨房。'
    const [p] = setup([panel(1, '看照片', prompt)])
    expect(p.assetBindings.map((binding) => binding.assetId).sort()).toEqual(['a1', 'a2'])
  })

  it('出现“手机”本身不算转述：人物拿着手机操作仍是出场', () => {
    const prompt = '第1格：\n画面内容：殷总拿出手机操作转账，厨房里灯还亮着。'
    const [p] = setup([panel(1, '转账', prompt)])
    expect(p.assetBindings.map((binding) => binding.assetId).sort()).toEqual(['a1', 'a2'])
  })

  it('没有「画面内容」字段时退回可视图层，不整镜失扫', () => {
    const prompt = '第1格：\n景别与镜头：中景\n殷总站在厨房门口。'
    const [p] = setup([panel(1, '厨房门口', prompt)])
    expect(p.assetBindings.map((binding) => binding.assetId).sort()).toEqual(['a1', 'a2'])
  })

  it('类型标签齐全（人物／场景／道具三分组）', () => {
    expect(assetNames(asset('x', 'prop', '纸条', []))).toBe('道具')
  })
})
