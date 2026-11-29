import { describe, expect, it } from 'vitest'
import {
  parseCandidateContent,
  parseEvidenceLineSpecs,
  parseEvidenceValue,
  serializeCandidateContent,
  serializeEvidenceValue,
} from '../../src/modules/comic/services/assetExtractionService'
import {
  MIN_EVIDENCE_LENGTH,
  applyChapterEvidence,
  buildEvidenceRoster,
  matchEvidenceBindings,
  normalizeEvidenceText,
  resolveEvidenceRefs,
} from '../../src/modules/comic/services/panelEvidenceService'
import { readScriptLines } from '../../src/modules/comic/services/storyboardSync'
import { syncPanelsAutoBindings } from '../../src/modules/comic/services/promptAssetService'
import type {
  LongProjectAsset,
  LongProjectAssetVariant,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '../../src/modules/comic/types'

/**
 * 「提取出处 → 分镜绑定」这条默认链路的守卫。
 *
 * 锁四件事：① 出处字段能被解析/序列化（含原文自带分号）；② 行号数错能按原句纠正、原句造假会作废；
 * ③ 对位只认剧本那一行、同一镜多状态各出一条；④ 合并进绑定时出处压过扫描，manual/model 压过出处。
 */

const CHAPTER = 'c1'
/** 剧本：一行一个画面（与「剧本一行 = 分镜一页」一致）。 */
const SCRIPT = [
  '雨夜，巷口只有一盏路灯。',
  '她把外套甩在椅背上。',
  '露出里面那身黑甲，雨水顺着甲片往下淌。',
  '她转身走进雨里。',
].join('\n')

function makeVariant(id: string, name: string, evidence?: { scriptLine?: number; text: string }[]): LongProjectAssetVariant {
  return {
    id,
    name,
    evidence: evidence?.map((ref) => ({ ...ref, chapterId: CHAPTER })),
    referenceImageIds: [],
    sourceChapterIds: [CHAPTER],
    createdAt: 1,
    updatedAt: 1,
  }
}

function makeAsset(): LongProjectAsset {
  return {
    id: 'a1',
    type: 'character',
    name: '林小雨',
    aliases: [],
    fixedTraits: [],
    sourceChapterIds: [CHAPTER],
    status: 'confirmed',
    variants: [
      makeVariant('v1', '便装', [{ scriptLine: 2, text: '她把外套甩在椅背上' }]),
      makeVariant('v2', '战斗服', [{ scriptLine: 3, text: '露出里面那身黑甲' }]),
    ],
    createdAt: 1,
    updatedAt: 1,
  }
}

function makePanel(content: string, scriptLine: number, assetBindings: LongProjectStoryboardAssetBinding[] = []): LongProjectStoryboardPanel {
  return { id: `p${scriptLine}`, order: scriptLine + 1, content, scriptLine, assetBindings } as LongProjectStoryboardPanel
}

const rosterOf = (asset: LongProjectAsset) => buildEvidenceRoster([asset], CHAPTER)

describe('出处字段解析', () => {
  it('按「分镜 N｜原句」拆成多条，行号是 1 基', () => {
    expect(parseEvidenceValue('分镜 12｜她把外套甩在椅背上；分镜 18｜甲片上的血已经干了')).toEqual([
      { scriptLine: 12, text: '她把外套甩在椅背上' },
      { scriptLine: 18, text: '甲片上的血已经干了' },
    ])
  })

  it('没写行号时整段当原句', () => {
    expect(parseEvidenceValue('她把外套甩在椅背上')).toEqual([{ text: '她把外套甩在椅背上' }])
  })

  it('原句自带分号时不会被切碎（后段不以「分镜」开头就并回上一条）', () => {
    const parsed = parseEvidenceValue('分镜 4｜她说；然后转身走了；分镜 9｜雨停了')
    expect(parsed).toEqual([
      { scriptLine: 4, text: '她说；然后转身走了' },
      { scriptLine: 9, text: '雨停了' },
    ])
  })

  it('区间出处「分镜 3-11」→ scriptLine + endLine（- 与 ～ 都认）', () => {
    expect(parseEvidenceValue('分镜 3-11｜她把外套甩在椅背上；分镜 12～20｜甲片上的血已经干了')).toEqual([
      { scriptLine: 3, endLine: 11, text: '她把外套甩在椅背上' },
      { scriptLine: 12, endLine: 20, text: '甲片上的血已经干了' },
    ])
  })

  it('反向区间「分镜 18-12」按大小纠正过来', () => {
    expect(parseEvidenceValue('分镜 18-12｜甲片上的血已经干了')).toEqual([
      { scriptLine: 12, endLine: 18, text: '甲片上的血已经干了' },
    ])
  })

  it('逐镜列举「3、4、5、6」合并成一个区间', () => {
    expect(parseEvidenceValue('分镜 3、4、5、6｜她把外套甩在椅背上')).toEqual([
      { scriptLine: 3, endLine: 6, text: '她把外套甩在椅背上' },
    ])
  })

  it('跳跃列举「3、4、7」保留两段（中间那镜确实不在场）', () => {
    expect(parseEvidenceValue('分镜 3、4、7｜她把外套甩在椅背上')).toEqual([
      { scriptLine: 3, endLine: 4, text: '她把外套甩在椅背上' },
      { scriptLine: 7, text: '她把外套甩在椅背上' },
    ])
  })

  it('号段支持混写：区间 + 单点', () => {
    expect(parseEvidenceLineSpecs('3、4、5-7、9')).toEqual([{ start: 3, end: 7 }, { start: 9, end: 9 }])
    expect(parseEvidenceLineSpecs('3 到 6 镜')).toEqual([{ start: 3, end: 6 }])
  })

  it('原句被顺手抄上剧本行号前缀时剥掉（行号是提示词坐标，不属于原文）', () => {
    // 模型复制「12｜正文」整行进原句：落库必须是纯正文，否则归一后带竖线，全章匹配不上
    expect(parseEvidenceValue('分镜 12｜12｜她把外套甩在椅背上')).toEqual([
      { scriptLine: 12, text: '她把外套甩在椅背上' },
    ])
    // 连「分镜」都不写、只抄整行的情况同样剥
    expect(parseEvidenceValue('12｜她把外套甩在椅背上')).toEqual([{ text: '她把外套甩在椅背上' }])
    // 写了「第 12 行」时行号本身是有效声明，保留行号、只剥正文里的重复前缀
    expect(parseEvidenceValue('第 12 行｜她把外套甩在椅背上')).toEqual([
      { scriptLine: 12, text: '她把外套甩在椅背上' },
    ])
  })

  it('归一化时也剥行号前缀（外部导入绕过解析层时的兜底）', () => {
    expect(normalizeEvidenceText('12｜她把外套 甩在椅背上，')).toBe(normalizeEvidenceText('她把外套甩在椅背上'))
    // 正文自己以数字开头时不能误剥
    expect(normalizeEvidenceText('2020年的冬天')).toBe('2020年的冬天')
  })

  it('点不写 endLine，序列化输出区间', () => {
    const refs = [{ scriptLine: 3, text: '甲片上的血已经干了' }, { scriptLine: 12, endLine: 20, text: '她没回头' }]
    expect(serializeEvidenceValue(refs)).toBe('分镜 3｜甲片上的血已经干了；分镜 12-20｜她没回头')
    expect(parseEvidenceValue(serializeEvidenceValue(refs))).toEqual(refs)
  })

  it('序列化与解析互逆', () => {
    const refs = [{ scriptLine: 3, text: '甲片上的血已经干了' }, { text: '她没回头' }]
    expect(parseEvidenceValue(serializeEvidenceValue(refs))).toEqual(refs)
  })

  // 2026-11-27：模型/用户常只写号段、漏了「｜原句」。早前整串被当成原句文本 → 没有行号 →
  // 归一化时又被当碎片丢掉 → 资产信息里明明写着出处，分镜一个资产都绑不上。
  it('只有号段、没有原句也是合法出处（落成无原句的区间声明）', () => {
    expect(parseEvidenceValue('分镜1、2、3、15、16、17、18、19、20、21、22、23、24、25')).toEqual([
      { scriptLine: 1, endLine: 3, text: '' },
      { scriptLine: 15, endLine: 25, text: '' },
    ])
    expect(parseEvidenceValue('分镜 14')).toEqual([{ scriptLine: 14, text: '' }])
    expect(parseEvidenceValue('分镜 1-3、15-25')).toEqual([
      { scriptLine: 1, endLine: 3, text: '' },
      { scriptLine: 15, endLine: 25, text: '' },
    ])
    // 仍然优先当「原句」处理：正文不是纯号段就照旧
    expect(parseEvidenceValue('她把外套甩在椅背上')).toEqual([{ text: '她把外套甩在椅背上' }])
  })

  it('无原句的出处也能序列化回号段（编辑正文往返不丢）', () => {
    const refs = [
      { scriptLine: 1, endLine: 3, text: '' },
      { scriptLine: 15, endLine: 25, text: '' },
      { scriptLine: 40, text: '她把外套甩在椅背上' },
    ]
    expect(serializeEvidenceValue(refs)).toBe('分镜 1-3；分镜 15-25；分镜 40｜她把外套甩在椅背上')
    expect(parseEvidenceValue(serializeEvidenceValue(refs))).toEqual(refs)
  })

  it('存量数据里「号段被当成原句」的条目：校验时就地还原成声明', () => {
    const fifty = readScriptLines(Array.from({ length: 50 }, (_, index) => `第${index + 1}行的内容`).join('\n'))
    const result = resolveEvidenceRefs([{ text: '分镜1、2、3、15、16、17、18、19、20、21、22、23、24、25' }], fifty, CHAPTER)
    expect(result.refs.map((ref) => [ref.scriptLine, ref.endLine ?? null])).toEqual([[1, 3], [15, 25]])
    expect(result.refs.every((ref) => ref.text === '')).toBe(true)
    expect(result.dropped).toBe(0)
  })
})

describe('出处校验：行号可纠正，原句不可造假', () => {
  const lines = readScriptLines(SCRIPT)

  it('行号对且该行真的含原句 → 原样保留', () => {
    const result = resolveEvidenceRefs([{ scriptLine: 2, text: '她把外套甩在椅背上' }], lines, CHAPTER)
    expect(result.refs[0].scriptLine).toBe(2)
    expect(result.dropped).toBe(0)
    expect(result.corrected).toBe(0)
  })

  it('模型数错行号 → 按原句纠正到真正那一行', () => {
    const result = resolveEvidenceRefs([{ scriptLine: 4, text: '她把外套甩在椅背上' }], lines, CHAPTER)
    expect(result.refs[0].scriptLine).toBe(2)
    expect(result.corrected).toBe(1)
    expect(result.dropped).toBe(0)
  })

  it('原句在剧本里根本找不到 → 作废并计数（宁可没绑定也不绑错）', () => {
    const result = resolveEvidenceRefs([{ scriptLine: 2, text: '她穿着一身金色龙袍' }], lines, CHAPTER)
    expect(result.refs).toEqual([])
    expect(result.dropped).toBe(1)
  })

  it('过短的片段直接丢弃（短到到处都能命中，等于没校验）', () => {
    const short = '甲'.repeat(MIN_EVIDENCE_LENGTH - 1)
    expect(resolveEvidenceRefs([{ text: short }], lines, CHAPTER).refs).toEqual([])
  })

  it('剧本把这句切成两行时，两行都算它的出处（后半句那一镜也要绑）', () => {
    const split = readScriptLines(['她把外套甩在椅背上，', '露出里面那身黑甲。'].join('\n'))
    const result = resolveEvidenceRefs([{ text: '她把外套甩在椅背上，露出里面那身黑甲' }], split, CHAPTER)
    expect(result.refs.map((ref) => ref.scriptLine)).toEqual([1, 2])
  })

  it('校验时补上章 id，跨章复用时不会串味', () => {
    const result = resolveEvidenceRefs([{ text: '她把外套甩在椅背上' }], lines, CHAPTER)
    expect(result.refs[0].chapterId).toBe(CHAPTER)
  })

  it('区间是范围声明：原句在第 2 行也不把区间起点挪走', () => {
    const long = readScriptLines([
      '雨夜，巷口只有一盏路灯。',
      '她把外套甩在椅背上。',
      '露出里面那身黑甲。',
      '她转身走进雨里。',
      '雨更大了。',
      '路灯闪了两下。',
      '她拐进侧巷。',
      '远处有人在喊。',
      '声音被雨声盖住。',
      '她没有停下。',
    ].join('\n'))
    // 用户声明「4-8 这段用这个状态」，抄的是第 2 行的原句作证据：
    // 区间讲的是覆盖范围，不是行号指针，不能因为原句在第 2 行就把 4-8 改成 2-6
    const result = resolveEvidenceRefs([{ scriptLine: 4, endLine: 8, text: '她把外套甩在椅背上' }], long, CHAPTER)
    expect(result.refs[0]).toMatchObject({ scriptLine: 4, endLine: 8 })
    expect(result.corrected).toBe(0)
  })

  it('区间终点超出剧本行数时夹到最后一镜', () => {
    const result = resolveEvidenceRefs([{ scriptLine: 1, endLine: 999, text: '她把外套甩在椅背上' }], lines, CHAPTER)
    expect(result.refs[0].endLine).toBe(lines.length)
  })

  it('逐镜列举合并出的多段区间：一律按声明保留，不按原句整体平移', () => {
    const long = readScriptLines([
      '雨夜，巷口只有一盏路灯。',
      '她把外套甩在椅背上。',
      '露出里面那身黑甲。',
      '她转身走进雨里。',
      '雨更大了。',
      '路灯闪了两下。',
      '她拐进侧巷。',
      '远处有人在喊。',
      '声音被雨声盖住。',
      '她没有停下。',
    ].join('\n'))
    const result = resolveEvidenceRefs([
      { scriptLine: 5, endLine: 7, text: '她把外套甩在椅背上' },
      { scriptLine: 9, endLine: 10, text: '她把外套甩在椅背上' },
    ], long, CHAPTER)
    // 两段都是区间声明 → 原样保留。按原句平移会把用户/模型声明的覆盖范围整体挪走。
    expect(result.refs.map((ref) => [ref.scriptLine, ref.endLine])).toEqual([[5, 7], [9, 10]])
    expect(result.dropped).toBe(0)
  })

  it('同一句原句在剧本里找不到 → 它的每一段一起作废', () => {
    const result = resolveEvidenceRefs([
      { scriptLine: 3, text: '她穿着一身金色龙袍' },
      { scriptLine: 9, text: '她穿着一身金色龙袍' },
    ], readScriptLines([
      '雨夜，巷口只有一盏路灯。',
      '她把外套甩在椅背上。',
      '露出里面那身黑甲。',
      '她转身走进雨里。',
    ].join('\n')), CHAPTER)
    expect(result.refs).toEqual([])
    expect(result.dropped).toBe(2)
  })

  it('多段共用一句原句：原句在某段里被证实后，其余段按声明的分镜号原样保留', () => {
    const long = readScriptLines(Array.from({ length: 40 }, (_, index) => `第${index + 1}行的内容`).join('\n'))
    // 用户手改：1、2 与 20~40 都算这个状态，出处抄的是第 20 行那句
    const result = resolveEvidenceRefs([
      { scriptLine: 1, endLine: 2, text: '第20行的内容' },
      { scriptLine: 20, endLine: 40, text: '第20行的内容' },
    ], long, CHAPTER)
    // 不能被「原句在第 20 行」整体平移走，否则 1、2 凭空消失
    expect(result.refs.map((ref) => [ref.scriptLine, ref.endLine])).toEqual([[1, 2], [20, 40]])
    expect(result.dropped).toBe(0)
    expect(result.corrected).toBe(0)
  })

  it('原句落在两段区间之外（旁白才说出）：区间仍按声明保留，不平移、不作废', () => {
    const long = readScriptLines(Array.from({ length: 50 }, (_, index) => `第${index + 1}行的内容`).join('\n'))
    // 真实场景：状态从第 1 镜就在用，但描述它的那句旁白到第 14 镜才出现
    const result = resolveEvidenceRefs([
      { scriptLine: 1, endLine: 2, text: '第14行的内容' },
      { scriptLine: 20, endLine: 40, text: '第14行的内容' },
    ], long, CHAPTER)
    expect(result.refs.map((ref) => [ref.scriptLine, ref.endLine])).toEqual([[1, 2], [20, 40]])
    // 区间是范围声明，不是行号指针：不该记成「纠正过」
    expect(result.corrected).toBe(0)
    expect(result.dropped).toBe(0)
  })
})

describe('名册与对位', () => {
  it('名册只收本章有出处的状态', () => {
    const asset = makeAsset()
    asset.variants.push(makeVariant('v3', '睡衣')) // 无出处
    const roster = rosterOf(asset)
    expect(roster[0].variants.map((variant) => variant.variantId)).toEqual(['v1', 'v2'])
  })

  it('别的章的出处不进本章名册', () => {
    const asset = makeAsset()
    asset.variants[0].evidence = [{ chapterId: 'c2', scriptLine: 2, text: '别章那句' }]
    expect(rosterOf(asset)[0].variants.map((variant) => variant.variantId)).toEqual(['v2'])
  })

  it('行号命中即绑定，来源是 evidence', () => {
    const bindings = matchEvidenceBindings({ panelText: SCRIPT.split('\n')[1], scriptLine: 1, roster: rosterOf(makeAsset()) })
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toMatchObject({ assetId: 'a1', visualVersionId: 'v1', matchSource: 'evidence' })
  })

  it('行号位移（合并/拆分后）但原句还在 → 仍能靠文本绑上', () => {
    const bindings = matchEvidenceBindings({ panelText: SCRIPT.split('\n')[1], scriptLine: 7, roster: rosterOf(makeAsset()) })
    expect(bindings.map((binding) => binding.visualVersionId)).toEqual(['v1'])
  })

  it('同一镜里两个状态各出一条（一镜多状态不被折叠）', () => {
    const text = `${SCRIPT.split('\n')[1]}${SCRIPT.split('\n')[2]}`
    const bindings = matchEvidenceBindings({ panelText: text, scriptLine: 1, roster: rosterOf(makeAsset()) })
    expect(bindings.map((binding) => binding.visualVersionId).sort()).toEqual(['v1', 'v2'])
  })

  it('既没行号也没原句 → 不绑', () => {
    expect(matchEvidenceBindings({ panelText: '雨一直下。', scriptLine: 0, roster: rosterOf(makeAsset()) })).toEqual([])
  })
})

describe('合并进分镜绑定（出处是默认路径）', () => {
  const index: never[] = [] // 名字索引留空：本组只验出处这一路
  const fallback = (asset: LongProjectAsset) => asset.variants[0]

  it('出处命中就落 evidence，别的来源的猜测让位', () => {
    const guessed: LongProjectStoryboardAssetBinding = { assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', matchSource: 'auto-text' }
    const panels = [makePanel(SCRIPT.split('\n')[1], 1, [guessed])]
    const next = syncPanelsAutoBindings(panels, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(next[0].assetBindings).toHaveLength(1)
    expect(next[0].assetBindings[0]).toMatchObject({ visualVersionId: 'v1', matchSource: 'evidence' })
  })

  it('已有 manual 时出处让位（人工点选永远最高）', () => {
    const manual: LongProjectStoryboardAssetBinding = { assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', matchSource: 'manual' }
    const panels = [makePanel(SCRIPT.split('\n')[1], 1, [manual])]
    const next = syncPanelsAutoBindings(panels, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(next[0].assetBindings).toEqual([manual])
  })

  it('已有 model（AI 重判）时出处让位', () => {
    const judged: LongProjectStoryboardAssetBinding = { assetId: 'a1', assetName: '林小雨', visualVersionId: 'v2', matchSource: 'model' }
    const panels = [makePanel(SCRIPT.split('\n')[1], 1, [judged])]
    const next = syncPanelsAutoBindings(panels, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(next[0].assetBindings).toEqual([judged])
  })

  it('文本被改掉后 evidence 绑定自动消失（不留旧结果）', () => {
    const panels = [makePanel(SCRIPT.split('\n')[1], 1)]
    const first = syncPanelsAutoBindings(panels, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(first[0].assetBindings).toHaveLength(1)
    const edited = [{ ...first[0], content: '雨一直下。', assetBindings: first[0].assetBindings }]
    const second = syncPanelsAutoBindings(edited, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(second[0].assetBindings).toEqual([])
  })

  it('合并两行后两行出处都命中（并集，正是合并该有的结果）', () => {
    const lines = SCRIPT.split('\n')
    const merged = [makePanel(`${lines[1]}${lines[2]}`, 1)]
    const next = syncPanelsAutoBindings(merged, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(next[0].assetBindings.map((binding) => binding.visualVersionId).sort()).toEqual(['v1', 'v2'])
  })

  it('拆分后各自文本只命中自己那一半（前半不再绑战斗服）', () => {
    const lines = SCRIPT.split('\n')
    const split = [makePanel(lines[1], 1), makePanel(lines[2], 2)]
    const next = syncPanelsAutoBindings(split, index, fallback, { evidenceRoster: rosterOf(makeAsset()) })
    expect(next[0].assetBindings.map((binding) => binding.visualVersionId)).toEqual(['v1'])
    expect(next[1].assetBindings.map((binding) => binding.visualVersionId)).toEqual(['v2'])
  })

  it('没有名册时退回纯扫描，不报错', () => {
    const next = syncPanelsAutoBindings([makePanel(SCRIPT.split('\n')[1], 1)], index, fallback)
    expect(next[0].assetBindings).toEqual([])
  })
})

describe('章节出处替换口径', () => {
  it('重新提取只换本章出处，别章的原样保留', () => {
    const existing = [
      { chapterId: 'c1', scriptLine: 2, text: '旧的第一章出处' },
      { chapterId: 'c2', scriptLine: 9, text: '第二章那句' },
    ]
    const incoming = [{ chapterId: 'c1', scriptLine: 5, text: '新的第一章出处' }]
    const next = applyChapterEvidence(existing, incoming, 'c1')
    expect(next.map((ref) => ref.text)).toEqual(['第二章那句', '新的第一章出处'])
  })

  it('同章重复的同一句只留一条', () => {
    const next = applyChapterEvidence([], [
      { chapterId: 'c1', scriptLine: 3, text: '露出里面那身黑甲' },
      { chapterId: 'c1', scriptLine: 3, text: '露出里面那身黑甲。' },
    ], 'c1')
    expect(next).toHaveLength(1)
  })
})

describe('候选正文往返（审核页编辑后不丢出处）', () => {
  it('parseCandidateContent 能读出状态的 - 出处：', () => {
    const parsed = parseCandidateContent([
      '### 视觉状态：战斗服',
      '- 视觉描述：廓形=H直筒',
      '- 剧情锚点：雨夜遇袭后换上',
      '- 出处：分镜 12｜她把外套甩在椅背上；分镜 18｜甲片上的血已经干了',
    ].join('\n'))
    expect(parsed.states?.[0].evidence).toEqual([
      { scriptLine: 12, text: '她把外套甩在椅背上' },
      { scriptLine: 18, text: '甲片上的血已经干了' },
    ])
  })

  it('serializeCandidateContent 把出处写回去，往返不丢', () => {
    const candidate = {
      id: 'x', type: 'character' as const, name: '林小雨', content: '', aliases: [],
      importance: 'major' as const, evidence: [], decision: 'create' as const,
      states: [{
        id: 's1', name: '战斗服', matchSource: 'new' as const,
        evidence: [{ scriptLine: 12, text: '她把外套甩在椅背上' }],
      }],
    }
    const serialized = serializeCandidateContent(candidate)
    expect(serialized).toContain('- 出处：分镜 12｜她把外套甩在椅背上')
    expect(parseCandidateContent(serialized).states?.[0].evidence).toEqual([{ scriptLine: 12, text: '她把外套甩在椅背上' }])
  })

  it('归一化只去空白与标点，不动字（避免把两句不同的话判成同一句）', () => {
    expect(normalizeEvidenceText('她把外套 甩在椅背上，')).toBe(normalizeEvidenceText('她把外套甩在椅背上'))
    expect(normalizeEvidenceText('他把刀放下')).not.toBe(normalizeEvidenceText('他把刀捡起'))
  })
})
