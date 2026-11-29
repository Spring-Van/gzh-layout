import { describe, expect, it } from 'vitest'
import {
  SPAN_TAIL_LINES,
  buildAppearanceSpans,
  buildEvidenceRoster,
  findPanelsWithoutAssets,
  findPanelsWithoutScene,
} from '../../src/modules/comic/services/panelEvidenceService'
import { buildAssetNameIndex, syncPanelsAutoBindings } from '../../src/modules/comic/services/promptAssetService'
import type {
  LongProjectAsset,
  LongProjectAssetType,
  LongProjectAssetVariant,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '../../src/modules/comic/types'

/**
 * 「出处 → 每一镜该有哪些资产」的守卫（2026-11-26 区间版）。
 *
 * 提取给的出处首选**区间**（`分镜 3-11`），点只作锚点。这里锁七条：
 * ① 区间直接落绑定：区间内的镜不要求逐镜提到资产名；
 * ② 场景走段（区间起点即切换点，首镜早于切换点时向前补，单场景全章常驻）；
 * ③ 人物/道具**整章连续**：首末状态之间不断，状态由覆盖行 / 最近切换点决定；
 * ④ 同一镜头两个状态区间重叠 → 两条绑定（多状态合法）；
 * ⑤ 换装后又换回来 → 状态时间线自然分回；
 * ⑥ 只有点、没有区间时仍能按锚点 + 尾窗兜底；
 * ⑦ 合进绑定后 manual 不被覆盖、evidence 比 span 强、旧 span 会被清掉。
 */

const CHAPTER = 'c1'

interface EvidenceFixture {
  scriptLine?: number
  endLine?: number
  text: string
}

function variant(id: string, name: string, evidence?: EvidenceFixture[]): LongProjectAssetVariant {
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

function panel(order: number, content: string, scriptLine = order - 1): Pick<LongProjectStoryboardPanel, 'id' | 'order' | 'content' | 'scriptLine'> {
  return { id: `p${order}`, order, content, scriptLine }
}

const rosterOf = (assets: LongProjectAsset[]) => buildEvidenceRoster(assets, CHAPTER)

function spanOf(panels: ReturnType<typeof panel>[], assets: LongProjectAsset[], panelId: string): LongProjectStoryboardAssetBinding[] {
  const map = buildAppearanceSpans({ panels, roster: rosterOf(assets) })
  return map.get(panelId) ?? []
}

const variantIdsOf = (bindings: LongProjectStoryboardAssetBinding[]) =>
  bindings.map((binding) => `${binding.assetId}:${binding.visualVersionName}`).sort()

// 2026-11-27：场景从「段 / 最近锚点」改成**声明即清单**。
// 上一版落在声明外就取最近锚点，等于把声明之外的分镜全部填满：
// 真实数据里「高中教室」只写了 `15-17、21、24-25`，结果 15~26 全挂上它
// （18-20、22-23、26 都是推断出来的），池家写 `5-6、8-12、32-34`，分镜 1~4、35、36 也被填上。
// 用户写的是「哪几镜在用这个场景」，不是「从哪一镜开始进入」：声明外就是不绑。
describe('出场区间 · 场景＝声明清单', () => {
  it('声明之外的分镜不绑（不再用最近锚点向前/向后补）', () => {
    const panels = [
      panel(1, '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。'),
      panel(2, '他长得帅，篮球打得好，品学兼优。'),
      panel(3, '放学后，教室里只剩下我一个人。'),
    ]
    const classroom = asset('s1', 'scene', '教室', [
      variant('sv1', '全章默认', [{ scriptLine: 3, text: '教室里只剩下我一个人' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [classroom], 'p1'))).toEqual([])
    expect(variantIdsOf(spanOf(panels, [classroom], 'p2'))).toEqual([])
    expect(variantIdsOf(spanOf(panels, [classroom], 'p3'))).toEqual(['s1:全章默认'])
  })

  it('两个场景互不侵占：只绑各自声明的那几镜', () => {
    const panels = [panel(1, '街上落着冷雨。'), panel(2, '她推门进站。'), panel(3, '车厢里挤得转不过身。'), panel(4, '她靠在门边。')]
    const assets = [
      asset('s1', 'scene', '街道', [variant('sv1', '夜雨', [{ scriptLine: 1, text: '街上落着冷雨' }])]),
      asset('s2', 'scene', '地铁', [variant('sv2', '晚高峰', [{ scriptLine: 3, text: '车厢里挤得转不过身' }])]),
    ]
    expect(variantIdsOf(spanOf(panels, assets, 'p1'))).toEqual(['s1:夜雨'])
    // 第 2 镜两个场景都没声明 → 不绑（旧行为归「上一个切换点」的街道）
    expect(variantIdsOf(spanOf(panels, assets, 'p2'))).toEqual([])
    expect(variantIdsOf(spanOf(panels, assets, 'p3'))).toEqual(['s2:晚高峰'])
    // 第 4 镜没声明 → 不绑（旧行为按最近锚点归地铁）
    expect(variantIdsOf(spanOf(panels, assets, 'p4'))).toEqual([])
  })

  it('本节只声明了一镜时也只绑那一镜（不再全章常驻）', () => {
    const panels = [panel(1, '她低头看手机。'), panel(2, '他把杯子推过来。'), panel(3, '两人都没说话。')]
    const classroom = asset('s1', 'scene', '教室', [variant('sv1', '全章默认', [{ scriptLine: 3, text: '两人都没说话' }])])
    for (const id of ['p1', 'p2']) {
      expect(variantIdsOf(spanOf(panels, [classroom], id))).toEqual([])
    }
    expect(variantIdsOf(spanOf(panels, [classroom], 'p3'))).toEqual(['s1:全章默认'])
  })

  // 用户真实数据：高中教室 15-17、21、24-25，20 分钟后的 18-20 / 22-23 全被最近锚点填上
  it('用户真实数据：15-17、21、24-25 只绑这 6 镜，18-20、22-23、26 不绑', () => {
    const panels = Array.from({ length: 49 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const assets = [
      asset('s1', 'scene', '高中教室', [
        variant('sv1', '全章默认', [
          { scriptLine: 15, endLine: 17, text: '' },
          { scriptLine: 21, text: '' },
          { scriptLine: 24, endLine: 25, text: '' },
        ]),
      ]),
      asset('s2', 'scene', '大学校园林荫道路', [variant('sv2', '全章默认', [{ scriptLine: 27, endLine: 30, text: '' }])]),
      asset('s3', 'scene', '池家餐厨', [variant('sv3', '全章默认', [{ scriptLine: 5, endLine: 6, text: '' }, { scriptLine: 32, endLine: 34, text: '' }])]),
    ]
    for (const order of [15, 16, 17, 21, 24, 25]) {
      expect(variantIdsOf(spanOf(panels, assets, `p${order}`))).toEqual(['s1:全章默认'])
    }
    // 声明之间的空缺（真实数据里就是这几镜被误绑）
    for (const order of [18, 19, 20, 22, 23, 26]) {
      expect(variantIdsOf(spanOf(panels, assets, `p${order}`))).toEqual([])
    }
    // 别的场景不受影响
    expect(variantIdsOf(spanOf(panels, assets, 'p28'))).toEqual(['s2:全章默认'])
    expect(variantIdsOf(spanOf(panels, assets, 'p33'))).toEqual(['s3:全章默认'])
  })
})

describe('出场区间 · 区间出处优先', () => {
  it('区间内的镜不要求提到资产名，直接落绑定', () => {
    const panels = Array.from({ length: 12 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '战斗服', [{ scriptLine: 3, endLine: 9, text: '第3行的内容' }]),
    ])
    for (const order of [3, 5, 8, 9]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual(['a1:战斗服'])
    }
    expect(variantIdsOf(spanOf(panels, [hero], 'p2'))).toEqual([])
  })

  it('两个状态的区间首尾相接 → 按区间切状态（中间不留空）', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '便装', [{ scriptLine: 1, endLine: 10, text: '第1行的内容' }]),
      variant('v2', '战斗服', [{ scriptLine: 11, endLine: 20, text: '第11行的内容' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p5'))).toEqual(['a1:便装'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p10'))).toEqual(['a1:便装'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p11'))).toEqual(['a1:战斗服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p18'))).toEqual(['a1:战斗服'])
  })

  it('区间重叠 = 同一镜里两个状态都在（多状态合法）', () => {
    const panels = Array.from({ length: 10 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '便装', [{ scriptLine: 1, endLine: 6, text: '第1行的内容' }]),
      variant('v2', '战斗服', [{ scriptLine: 5, endLine: 10, text: '第5行的内容' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p5'))).toEqual(['a1:便装', 'a1:战斗服'])
  })

  it('场景区间：起点即切换点，区间之间不重叠', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const assets = [
      asset('s1', 'scene', '教室', [variant('sv1', '白天', [{ scriptLine: 1, endLine: 10, text: '第1行的内容' }])]),
      asset('s2', 'scene', '天台', [variant('sv2', '傍晚', [{ scriptLine: 11, endLine: 20, text: '第11行的内容' }])]),
    ]
    expect(variantIdsOf(spanOf(panels, assets, 'p1'))).toEqual(['s1:白天'])
    expect(variantIdsOf(spanOf(panels, assets, 'p10'))).toEqual(['s1:白天'])
    expect(variantIdsOf(spanOf(panels, assets, 'p11'))).toEqual(['s2:傍晚'])
  })

  // 2026-11-27：模型常把同一场景写成几段（真实数据里池家是 5、6、8-12、32-34）。
  // 每一段都要生效，但**段与段之间不再归上一段**（声明是清单，不是「从这开始一直有效」）。
  it('场景声明分成多段时，每一段都生效且只绑声明内', () => {
    const panels = Array.from({ length: 40 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const assets = [
      asset('s1', 'scene', '池家', [
        variant('sv1', '全章默认', [
          { scriptLine: 5, endLine: 6, text: '' },
          { scriptLine: 8, endLine: 12, text: '' },
          { scriptLine: 32, endLine: 34, text: '' },
        ]),
      ]),
      asset('s2', 'scene', '高中教室', [variant('sv2', '全章默认', [{ scriptLine: 15, endLine: 25, text: '' }])]),
      asset('s3', 'scene', '会议室', [variant('sv3', '全章默认', [{ scriptLine: 38, endLine: 40, text: '' }])]),
    ]
    // 每一段都命中自己声明的区间
    expect(variantIdsOf(spanOf(panels, assets, 'p9'))).toEqual(['s1:全章默认'])
    expect(variantIdsOf(spanOf(panels, assets, 'p33'))).toEqual(['s1:全章默认'])
    expect(variantIdsOf(spanOf(panels, assets, 'p20'))).toEqual(['s2:全章默认'])
    expect(variantIdsOf(spanOf(panels, assets, 'p40'))).toEqual(['s3:全章默认'])
    // 缺口（7、13/14、27-31、35-37）谁也不绑
    for (const order of [7, 13, 14, 27, 31, 35, 37]) {
      expect(variantIdsOf(spanOf(panels, assets, `p${order}`))).toEqual([])
    }
  })
})

describe('出场区间 · 只有号段的声明（无原句）', () => {
  const panels = Array.from({ length: 50 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))

  it('区间声明没有原句照样落绑定（用户真实数据：1-3、15-25）', () => {
    const hero = asset('a1', 'character', '沈简', [
      variant('v1', '高中时期·校服', [
        { scriptLine: 1, endLine: 3, text: '' },
        { scriptLine: 15, endLine: 25, text: '' },
      ]),
    ])
    for (const order of [1, 2, 3, 15, 20, 25]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual(['a1:高中时期·校服'])
    }
    // 声明之外（4~14、26~50）不绑
    for (const order of [4, 14, 26]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual([])
    }
  })

  it('单点没有原句也能绑那一镜（幼儿园 14 这种）', () => {
    const hero = asset('a1', 'character', '沈简', [
      variant('v1', '高中时期·校服', [{ scriptLine: 1, endLine: 3, text: '' }]),
      variant('v2', '幼儿园时期·童装', [{ scriptLine: 14, text: '' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p14'))).toEqual(['a1:幼儿园时期·童装'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p1'))).toEqual(['a1:高中时期·校服'])
  })

  // 2026-11-27：人物原来只有「真区间」才进 declared，单点声明（池夫人 [32]）仍会被名字扫描
  // 在第 10 镜「池夫人闺蜜的女儿」、第 31 镜「池夫人的理想儿媳」补一条 auto-text ——
  // 台词提到名字不等于人物出场，用户看到的就是「跟出处对不上」。
  it('人物只有单点声明时，声明外台词提到名字也不补绑', () => {
    const panels = [
      panel(1, '池夫人的理想儿媳是唐捉月。'),
      panel(2, '池夫人把检查报告摔在桌上。'),
      panel(3, '池年脸色铁青。'),
    ]
    const madam = asset('a3', 'character', '池夫人', [
      variant('v1', '正式家居装', [{ scriptLine: 2, text: '' }]),
    ])
    const next = syncPanelsAutoBindings(
      panels.map((item) => ({ ...item, assetBindings: [] })) as unknown as LongProjectStoryboardPanel[],
      buildAssetNameIndex([madam]),
      () => undefined,
      { evidenceRoster: rosterOf([madam]) },
    )
    // 第 1 镜只是台词提及 → 不绑
    expect(next[0].assetBindings.some((binding) => binding.assetId === 'a3')).toBe(false)
    expect(next[1].assetBindings.some((binding) => binding.assetId === 'a3')).toBe(true)
  })
})

describe('出场区间 · 人物／道具整章连续', () => {
  it('用户例子：分镜 2 用代词「他」，靠尾窗接住', () => {
    const panels = [panel(1, '我悄悄找了一个暗恋对象。'), panel(2, '他长得帅，篮球打得好。'), panel(3, '放学铃响了。')]
    const crush = asset('a2', 'character', '暗恋对象', [
      variant('v1', '校服', [{ scriptLine: 2, text: '他长得帅，篮球打得好' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [crush], 'p1'))).toEqual([])
    expect(variantIdsOf(spanOf(panels, [crush], 'p2'))).toEqual(['a2:校服'])
    expect(variantIdsOf(spanOf(panels, [crush], 'p3'))).toEqual(['a2:校服'])
  })

  it('原句落在两段区间之外（旁白到第 14 镜才说出口）：仍按声明的 1、2 + 20~40 绑', () => {
    const panels = Array.from({ length: 50 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    panels[13] = panel(14, '我从小就很笨。幼儿园组织测智商，别人都有一百二，我只有八十五。')
    const hero = asset('a1', 'character', '沈简', [
      variant('v1', '高中时期·校服', [
        { scriptLine: 1, endLine: 2, text: '我从小就很笨。幼儿园组织测智商，别人都有一百二，我只有八十五。' },
        { scriptLine: 20, endLine: 40, text: '我从小就很笨。幼儿园组织测智商，别人都有一百二，我只有八十五。' },
      ]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p1'))).toEqual(['a1:高中时期·校服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p2'))).toEqual(['a1:高中时期·校服'])
    // 3~19 不在声明里；第 14 镜虽然逐字含这句原句，也不该冒出声明之外的绑定
    for (const order of [3, 13, 14, 19]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual([])
    }
    expect(variantIdsOf(spanOf(panels, [hero], 'p20'))).toEqual(['a1:高中时期·校服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p40'))).toEqual(['a1:高中时期·校服'])
  })

  it('声明模式下不加尾窗：区间结束后的紧邻镜不绑（尾窗只服务单点）', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const girl = asset('a2', 'character', '沈简', [
      variant('v1', '家居服', [{ scriptLine: 7, endLine: 12, text: '第7行的内容' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [girl], 'p12'))).toEqual(['a2:家居服'])
    for (const order of [6, 13, 14]) expect(variantIdsOf(spanOf(panels, [girl], `p${order}`))).toEqual([])
  })

  it('用户手写不连续出处（1、2 + 20~40）：只绑声明的镜，中间空缺不补', () => {
    const panels = Array.from({ length: 40 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '我', [
      variant('v1', '常服', [
        { scriptLine: 1, endLine: 2, text: '第1行的内容' },
        { scriptLine: 20, endLine: 40, text: '第20行的内容' },
      ]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p1'))).toEqual(['a1:常服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p2'))).toEqual(['a1:常服'])
    // 3~19 没被声明 → 不在场（旧行为会按首末连续全绑上）
    for (const order of [3, 10, 19]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual([])
    }
    expect(variantIdsOf(spanOf(panels, [hero], 'p20'))).toEqual(['a1:常服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p40'))).toEqual(['a1:常服'])
  })

  it(`只有点时：首末锚点 + 尾窗 ${SPAN_TAIL_LINES} 镜，中间不断`, () => {
    const panels = Array.from({ length: 8 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const extra = asset('a9', 'character', '路人', [variant('v9', '常服', [{ scriptLine: 1, text: '第1行的内容' }])])
    expect(variantIdsOf(spanOf(panels, [extra], 'p3'))).toEqual(['a9:常服'])
    expect(variantIdsOf(spanOf(panels, [extra], 'p4'))).toEqual([])
  })

  it('首末锚点之间不再按间隔断段（中间几十镜照样在场）', () => {
    const panels = Array.from({ length: 24 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '主角', [
      variant('v1', '便装', [{ scriptLine: 1, text: '第1行的内容' }]),
      variant('v2', '战斗服', [{ scriptLine: 20, text: '第20行的内容' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p2'))).toEqual(['a1:便装'])
    // 4~19 行没有锚点，也仍是「便装」而不是空绑定（旧行为在这里断段）
    expect(variantIdsOf(spanOf(panels, [hero], 'p10'))).toEqual(['a1:便装'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p21'))).toEqual(['a1:战斗服'])
  })

  it('同一状态多条点只是多次证明，不会把中间切空', () => {
    const panels = Array.from({ length: 22 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '战斗服', [
        { scriptLine: 12, text: '第12行的内容' },
        { scriptLine: 18, text: '第18行的内容' },
      ]),
    ])
    for (const order of [12, 14, 17, 18]) {
      expect(variantIdsOf(spanOf(panels, [hero], `p${order}`))).toEqual(['a1:战斗服'])
    }
  })

  it('换装后又换回来：状态按切换点时间线分回', () => {
    const panels = Array.from({ length: 24 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '便装', [
        { scriptLine: 1, text: '第1行的内容' },
        { scriptLine: 20, text: '第20行的内容' },
      ]),
      variant('v2', '战斗服', [{ scriptLine: 12, text: '第12行的内容' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p11'))).toEqual(['a1:便装'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p15'))).toEqual(['a1:战斗服'])
    expect(variantIdsOf(spanOf(panels, [hero], 'p21'))).toEqual(['a1:便装'])
  })

  it('同一镜两个状态都有锚点 → 两条绑定（多状态）', () => {
    const panels = [panel(1, '她一把扯开外套，露出里面的战斗服。')]
    const hero = asset('a1', 'character', '林小雨', [
      variant('v1', '便装', [{ scriptLine: 1, text: '她一把扯开外套' }]),
      variant('v2', '战斗服', [{ scriptLine: 1, text: '露出里面的战斗服' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p1'))).toEqual(['a1:便装', 'a1:战斗服'])
  })

  it('没有出处的资产不进区间（保持名字扫描 / 状态延续兜底）', () => {
    const panels = [panel(1, '教室很安静。')]
    const noEvidence = asset('s1', 'scene', '教室', [variant('sv1', '全章默认')])
    expect(buildAppearanceSpans({ panels, roster: rosterOf([noEvidence]) }).size).toBe(0)
  })
})

describe('出场区间 · 道具不延续', () => {
  // 2026-11-27：道具按首末连续会变成「整章都在画面里」——真实数据里「写满上司名字的纸条」
  // 只出现 7、13、37、44 四镜，整章连续后连 20~30 的回忆镜都挂着一张纸条。
  it('只有单点出处的道具只在自己那几镜在场', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const note = asset('p1', 'prop', '纸条', [
      variant('pv1', '全章默认', [
        { scriptLine: 7, text: '' },
        { scriptLine: 13, text: '' },
      ]),
    ])
    expect(variantIdsOf(spanOf(panels, [note], 'p7'))).toEqual(['p1:全章默认'])
    expect(variantIdsOf(spanOf(panels, [note], 'p13'))).toEqual(['p1:全章默认'])
    // 中间与尾窗都不延续（道具没有「代词延续」这回事，误绑是纯污染）
    for (const order of [8, 10, 14, 15, 19]) {
      expect(variantIdsOf(spanOf(panels, [note], `p${order}`))).toEqual([])
    }
  })

  it('道具声明成区间时照区间绑', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const note = asset('p1', 'prop', '纸条', [
      variant('pv1', '全章默认', [{ scriptLine: 5, endLine: 9, text: '' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [note], 'p6'))).toEqual(['p1:全章默认'])
    expect(variantIdsOf(spanOf(panels, [note], 'p10'))).toEqual([])
  })

  // 2026-11-27：道具原来只有「真区间」才进 declared，单点声明（纸条 7、13、37、44）仍会被名字扫描
  // 在第 10 镜补一条 auto-text —— 声明外冒出纸条等于画面多一张无关物件。
  it('道具只有单点声明时，声明外的名字命中也不补绑', () => {
    const panels = Array.from({ length: 20 }, (_, index) =>
      panel(index + 1, index === 9 ? '她把写满上司名字的纸条藏起来。' : `第${index + 1}行的内容`))
    const note = asset('p1', 'prop', '纸条', [
      variant('pv1', '全章默认', [{ scriptLine: 7, text: '' }, { scriptLine: 13, text: '' }]),
    ])
    const next = syncPanelsAutoBindings(
      panels.map((item) => ({ ...item, assetBindings: [] })) as unknown as LongProjectStoryboardPanel[],
      buildAssetNameIndex([note]),
      () => undefined,
      { evidenceRoster: rosterOf([note]) },
    )
    expect(next[6].assetBindings.map((binding) => binding.assetId)).toEqual(['p1'])
    // 第 10 镜台词里明确提到纸条，但出处没声明这一镜 → 不绑
    expect(next[9].assetBindings.some((binding) => binding.assetId === 'p1')).toBe(false)
  })

  it('人物仍然是「只有点时首末之间连续」（道具的收紧不影响人物）', () => {
    const panels = Array.from({ length: 20 }, (_, index) => panel(index + 1, `第${index + 1}行的内容`))
    const hero = asset('a1', 'character', '沈简', [
      variant('v1', '常服', [{ scriptLine: 1, text: '' }, { scriptLine: 12, text: '' }]),
    ])
    expect(variantIdsOf(spanOf(panels, [hero], 'p6'))).toEqual(['a1:常服'])
  })
})

describe('漏镜检测', () => {
  it('没有任何绑定的分镜按 order 报出来，有绑定的不报', () => {
    const panels = [
      { order: 1, assetBindings: [{ assetId: 'a1', assetName: '林小雨' }] },
      { order: 5, assetBindings: [] },
      { order: 3, assetBindings: [{ assetName: '只有名字也算绑上' }] },
    ] as unknown as LongProjectStoryboardPanel[]
    expect(findPanelsWithoutAssets(panels)).toEqual([5])
  })

  // 场景自 2026-11-27 起「声明即清单」，缺口不会被推断填掉，所以必须能报出来
  it('没有场景参考图的分镜按 order 报出来（只有人物也算缺场景）', () => {
    const assets = [
      { id: 's1', name: '高中教室', type: 'scene' as const },
      { id: 'a1', name: '沈简', type: 'character' as const },
    ]
    const panels = [
      { order: 1, assetBindings: [{ assetId: 's1', assetName: '高中教室' }] },
      { order: 2, assetBindings: [{ assetId: 'a1', assetName: '沈简' }] },
      { order: 3, assetBindings: [{ assetName: '高中教室' }] },
      { order: 4, assetBindings: [] },
    ] as unknown as LongProjectStoryboardPanel[]
    expect(findPanelsWithoutScene(panels, assets)).toEqual([2, 4])
  })
})

describe('区间合进绑定', () => {
  function fullPanel(
    order: number,
    content: string,
    assetBindings: LongProjectStoryboardAssetBinding[] = [],
    scriptLine = order - 1,
  ): LongProjectStoryboardPanel {
    return { ...panel(order, content, scriptLine), assetBindings } as LongProjectStoryboardPanel
  }

  const sync = (panels: LongProjectStoryboardPanel[], assets: LongProjectAsset[]) =>
    syncPanelsAutoBindings(panels, buildAssetNameIndex(assets), () => undefined, { evidenceRoster: rosterOf(assets) })

  const hero = asset('a1', 'character', '林小雨', [
    variant('v1', '战斗服', [{ scriptLine: 1, text: '她披着黑甲走进来' }]),
  ])
  const classroom = asset('s1', 'scene', '教室', [
    // 场景声明成区间才能覆盖「画面里没写场景名」的镜；只写单点就只绑那一镜（声明即清单）
    variant('sv1', '全章默认', [{ scriptLine: 1, endLine: 3, text: '' }]),
  ])
  const script = ['她披着黑甲走进来。', '雨水顺着甲片往下淌。', '教室里只有她一个人。', '她坐下，没有说话。']

  it('场景与人物都写成 span 绑定，覆盖无名字的镜', () => {
    const panels = script.map((line, index) => fullPanel(index + 1, line))
    const [first, second, , fourth] = sync(panels, [hero, classroom])
    // 第 1 镜同时是场景声明行（号段声明，无原句 → evidence）与人物原句命中
    expect(first.assetBindings.map((binding) => `${binding.assetName}:${binding.matchSource}`).sort())
      .toEqual(['教室:evidence', '林小雨:evidence'])
    // 第 2 镜画面里没写场景名也没写资产名，靠声明的区间落 span
    expect(second.assetBindings.map((binding) => `${binding.assetName}:${binding.matchSource}`).sort())
      .toEqual(['教室:span', '林小雨:span'])
    // 第 4 镜不在场景声明里 → 不再由最近锚点补绑（人物靠尾窗延续，与场景无关）
    expect((fourth.assetBindings ?? []).some((binding) => binding.assetId === 's1')).toBe(false)
  })

  // 场景只写单点（真实数据：办公区 7、13、38、40）时，名字扫描也不许在声明外补绑。
  // 否则「声明即清单」只在有真区间时才成立，单点场景照样会被扫描/延续带偏。
  it('场景只有单点声明时，声明外的名字命中也不补绑', () => {
    const panels = [
      fullPanel(1, '殷氏集团开放式办公区里，她偷偷写纸条。'),
      fullPanel(2, '殷氏集团开放式办公区里，她偷偷写纸条。'),
      fullPanel(3, '她抬头看了一眼。'),
    ]
    const office = asset('s2', 'scene', '殷氏集团开放式办公区', [
      variant('sv2', '全章默认', [{ scriptLine: 1, text: '' }]),
    ])
    const [first, second, third] = sync(panels, [office])
    expect(first.assetBindings.some((binding) => binding.assetId === 's2')).toBe(true)
    expect(second.assetBindings.some((binding) => binding.assetId === 's2')).toBe(false)
    expect(third.assetBindings.some((binding) => binding.assetId === 's2')).toBe(false)
  })

  it('manual 绑定不被区间覆盖', () => {    const manual: LongProjectStoryboardAssetBinding = {
      assetId: 'a1', assetName: '林小雨', visualVersionId: 'v9', visualVersionName: '便装', matchSource: 'manual',
    }
    const panels = [fullPanel(1, script[0], [manual])]
    const [first] = sync(panels, [hero])
    const bindings = first.assetBindings.filter((binding) => binding.assetId === 'a1')
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toMatchObject({ matchSource: 'manual', visualVersionName: '便装' })
  })

  it('无状态的 model 绑定只算「在场」：状态由出处补上，来源仍是 model', () => {
    const stateless: LongProjectStoryboardAssetBinding = { assetId: 'a1', assetName: '林小雨', matchSource: 'model' }
    const panels = [fullPanel(1, script[0], [stateless])]
    const [first] = sync(panels, [hero])
    const bindings = first.assetBindings.filter((binding) => binding.assetId === 'a1')
    // 不能因为「有一条不写状态的判定」就永远拿不到参考图
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toMatchObject({ matchSource: 'model', visualVersionId: 'v1', visualVersionName: '战斗服' })
  })

  it('同状态已由出处点命中时保留 evidence 来源（span 不降级它）', () => {
    const panels = [fullPanel(1, script[0])]
    const [first] = sync(panels, [hero])
    expect(first.assetBindings.find((binding) => binding.assetId === 'a1')?.matchSource).toBe('evidence')
  })

  it('文本改掉之后旧 span 被清掉（不留过期绑定）', () => {
    const panels = [
      fullPanel(1, '她披着黑甲走进来。'),
      fullPanel(2, '她推门离开，走进雨里。'),
    ]
    const [first, second] = sync(panels, [hero, classroom])
    expect(second.assetBindings.some((binding) => binding.matchSource === 'span')).toBe(true)
    // 把第 2 镜挪到与出处无关的第 10 行（模拟剧本重排，超出尾窗）
    const shifted = sync([first, fullPanel(2, '街角的路灯忽明忽暗。', second.assetBindings, 9)], [hero, classroom])
    expect(shifted[1].assetBindings.some((binding) => binding.assetName === '林小雨')).toBe(false)
  })
})

/**
 * 声明覆盖的两条边界（2026-11-27 用户实报：分镜 3 出处写的是高中，绑的却是成年）。
 *
 * ① 区间定状态后，同镜残留的 `auto-text` 另一个状态必须清掉 —— 否则一镜挂两套衣服；
 * ② 「照声明覆盖」的资产在声明区间**之外**不算出场：台词里提到名字（「当然是池年了！」）
 *    不代表人在画面里，名字扫描不许拿章节默认状态补绑。
 */
describe('声明边界 · 区间优先于扫描', () => {
  const hero = asset('a1', 'character', '沈简', [
    variant('v-adult', '成年·通勤装', [{ scriptLine: 4, endLine: 6, text: '' }]),
    variant('v-high', '高中·校园装', [{ scriptLine: 1, endLine: 3, text: '' }]),
  ])
  const rows = [
    '我很笨。为了哄自己上学，我悄悄找了一个暗恋对象。',
    '他长得帅，篮球打得好，品学兼优。',
    '唯一的缺点，就是有厌蠢症。',
    '哪怕后来，我们一夜情后，奉子成婚。',
    '池年依旧冷冷地训斥我。',
    '我沉默地低着头。',
    '写满上司名字的纸条不见了。',
    '街角的路灯忽明忽暗。',
    '当然是沈简了！年级第一，长得还那么帅。',
  ]
  const row = (order: number, content: string, assetBindings: LongProjectStoryboardAssetBinding[] = []): LongProjectStoryboardPanel => ({
    id: `p${order}`, order, content, scriptLine: order - 1, assetBindings,
  })
  const sync = (panels: LongProjectStoryboardPanel[]) =>
    syncPanelsAutoBindings(panels, buildAssetNameIndex([hero]), () => undefined, { evidenceRoster: rosterOf([hero]) })
  const statesOf = (bindings: LongProjectStoryboardAssetBinding[]) =>
    bindings.filter((binding) => binding.assetId === 'a1').map((binding) => binding.visualVersionName)

  it('区间定的是高中，同镜残留的成年 auto-text 被清掉（不一镜两套衣服）', () => {
    const stale: LongProjectStoryboardAssetBinding = {
      assetId: 'a1', assetName: '沈简', visualVersionId: 'v-adult', visualVersionName: '成年·通勤装', matchSource: 'auto-text',
    }
    const [third] = sync([row(1, rows[0]), row(2, rows[1]), row(3, rows[2], [stale]), row(4, rows[3])])
    expect(statesOf(third.assetBindings)).toEqual(['高中·校园装'])
  })

  it('声明区间之外的台词提及不补绑（人物并没有出场）', () => {
    const panels = rows.map((line, index) => row(index + 1, line))
    const result = sync(panels)
    // 第 9 镜只提到名字，不在任何区间内 → 一条都不绑
    expect(statesOf(result[8].assetBindings)).toEqual([])
    // 区间内的镜照旧绑
    expect(statesOf(result[0].assetBindings)).toEqual(['高中·校园装'])
    expect(statesOf(result[4].assetBindings)).toEqual(['成年·通勤装'])
  })

  it('区间外已经挂错的存量 auto-text 也被清掉', () => {
    const stale: LongProjectStoryboardAssetBinding = {
      assetId: 'a1', assetName: '沈简', visualVersionId: 'v-adult', visualVersionName: '成年·通勤装', matchSource: 'auto-text',
    }
    const panels = rows.map((line, index) => (index === 8 ? row(9, line, [stale]) : row(index + 1, line)))
    expect(statesOf(sync(panels)[8].assetBindings)).toEqual([])
  })
})
