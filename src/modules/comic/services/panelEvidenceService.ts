import { readScriptLines, stripScriptLineNumberPrefix, type ScriptLine } from './storyboardSync'
import { looksLikeLineSpecsOnly, parseEvidenceLineSpecs } from '@comic/utils/evidenceSpec'
import type {
  LongProjectAsset,
  LongProjectAssetType,
  LongProjectEvidenceRef,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '@comic/types'

/**
 * 出处 → 分镜绑定（2026-11-25）。
 *
 * 模型：**资产提取时给每个视觉状态标好「出自哪一镜、原文哪一句」，分镜绑定就是查表**。
 * 不再默认调模型判定 —— 一次判定每章 3~5k token，而这里全是字符串对位，零成本、可解释、可复现。
 *
 * 三条硬规则：
 * 1. **原句是真凭据，行号只是快路**：模型数行号几乎必错（50 行剧本带对话），所以行号必须先过
 *    「这一行真的含这句话」的校验；不过就按原句全章重新定位；再找不到该条作废（不硬绑）。
 * 2. **比对只认剧本那一行的原文**（`panel.content`），绝不扫画面描述 —— 画面描述是模型产物，
 *    拿它反推绑定会形成「描述写错了 → 绑定错了 → 下次描述更错」的循环。
 * 3. **同资产多状态是对等的**：同一镜里两个状态的出处都命中，就出两条绑定（参考图两张），
 *    不折叠成一个。
 * 4. **出场是区间**（2026-11-26）：出处给的号段在 `buildAppearanceSpans` 里展开成绑定，
 *    不再按「名字出现在这一行」点对点绑。
 * 5. **声明就是清单，不推断**（2026-11-27）：人物／道具／场景一律「写哪几镜就绑哪几镜」，
 *    段与段之间的空缺就是不绑。曾经为了「50 镜里只有 3 镜有场景」做过最近锚点填充，
 *    结果是声明外被推断填满（场景绑到跟画面无关的镜），比漏绑更糟。
 *    缺口交给 `findPanelsWithoutAssets` / `findPanelsWithoutScene` 提示 + `panel-cast` 补判。
 */

/** 归一化后至少这么多字才允许参与对位（太短的片段到处都能命中，等于没校验）。 */
export const MIN_EVIDENCE_LENGTH = 6

/**
 * 归一化：去掉全部空白与标点，只留文字、字母与数字。
 *
 * 目的只是「这句话在不在这行里」，所以标点差异（全角/半角、顿号逗号）不该影响判定；
 * 反过来也不能去掉字，否则「他把刀放下」和「他把刀捡起」会撞车。
 */
export function normalizeEvidenceText(value: string): string {
  return (
    // 行号前缀是提示词里的坐标（`12｜原句`），模型常会连号一起抄：不剥的话这条出处
    // 永远匹配不上任何一行（表现为「出处全部作废、绑定全空」）。剥号在归一化最前面做，
    // 后面的标点清理也就不会留下残渣。
    stripScriptLineNumberPrefix(String(value ?? ''))
      .replace(/[\s\u3000]+/g, '')
      .replace(/[，。、；：！？…—“”‘’（）《》〈〉「」『』【】,.;:!?~·\-—_/\\|｜]+/g, '')
  )
}

export interface EvidenceResolveResult {
  refs: LongProjectEvidenceRef[]
  /** 原句在剧本里找不到、被作废的条数（确认页提示「N 条出处未能核对」） */
  dropped: number
  /** 行号被原句纠正的条数 */
  corrected: number
}

/**
 * 把「号段被当成原句」的存量条目还原成**声明**。
 *
 * 早期解析器只认 `分镜 N｜原句`，遇到 `出处：分镜1、2、3、15-25` 会把整串当原句文本落库
 * （`text` = `分镜1、2、3…`、`scriptLine` 为空）。库里的候选、资产状态、章节引用都可能是这个形态，
 * 光改解析器不够 —— 用户再点一次「重新确认」读的还是旧结构，照样一条都绑不上。
 * 所以这里就地展开：整串是纯号段就按号段落成 `scriptLine/endLine`、`text` 置空。
 */
function expandSpecsOnlyRefs(refs: LongProjectEvidenceRef[] | undefined): LongProjectEvidenceRef[] {
  const out: LongProjectEvidenceRef[] = []
  for (const ref of refs ?? []) {
    const text = ref.text ?? ''
    if (!ref.scriptLine && looksLikeLineSpecsOnly(text)) {
      const specs = parseEvidenceLineSpecs(text)
      if (specs.length) {
        for (const spec of specs) {
          out.push({
            ...ref,
            scriptLine: spec.start,
            endLine: spec.end > spec.start ? spec.end : undefined,
            text: '',
          })
        }
        continue
      }
    }
    out.push(ref)
  }
  return out
}

/**
 * 校验并纠正出处（确认提取时跑一次）。
 *
 * - 行号对且该行含原句 → 保留；
 * - 行号不对、但原句能在别的行找到 → **改成实际行号**（这是数错行号的主要修复路径）；
 * - 全章都找不到 → 丢弃并计数（宁可没有绑定，也不要绑错人）。
 *
 * ⚠️ **区间是范围声明，不是行号指针**（2026-11-26 修正）。
 * `分镜 1-2｜原句` 的含义是「这 2 镜在用这个状态，证据是这句原句」——原句出现在第 14 镜、
 * 而区间从第 1 镜开始，是**完全正常**的（旁白式背景介绍：状态早在第 1 镜就成立，那句话到第 14 镜才说出来）。
 * 早前按原句把区间整体平移，导致用户手写的「分镜 1、2」落库成「14、15」、「20-40」变成「33-50」，
 * 表现为「1、2 怎么都绑不上」。现在真区间的起点/终点一律照声明落库，原句只用来证明这条出处是真的。
 *
 * 只有**单点**（`分镜 12｜原句`）才继续按原句纠正行号 —— 那种写法本身就是「行号指针」，
 * 模型数错行时按原句改回来是对的。同一句原句被拆成多个单点时（逐镜列举的旧写法），
 * 只要有一段自己就含这句原句，其余段按声明保留。
 */
export function resolveEvidenceRefs(
  refs: LongProjectEvidenceRef[] | undefined,
  lines: ScriptLine[],
  chapterId?: string,
): EvidenceResolveResult {
  // 存量数据里「号段被当成原句」的条目先还原成声明（见 expandSpecsOnlyRefs）
  refs = expandSpecsOnlyRefs(refs)
  const out: LongProjectEvidenceRef[] = []
  const seen = new Set<string>()
  let dropped = 0
  let corrected = 0
  /**
   * 同一句原句被拆成多段（逐镜列举 `分镜 3、4、5；分镜 12、13` 都抄同一个起点句）：
   * 只有第一段的行上真的有这句，后面几段拿原句去定位必然失败 —— 所以第一段定位成功后，
   * 后续同句段按**同一位移**平移。`null` = 这句原句在全章找不到，后续段一起作废。
   */
  const offsetByText = new Map<string, number | null>()
  const push = (ref: LongProjectEvidenceRef, text: string, scriptLine: number, key: string, endLine?: number) => {
    const end = endLine && endLine > scriptLine ? Math.min(endLine, lines.length) : undefined
    const dedupe = `${scriptLine}::${end ?? ''}::${key}`
    if (seen.has(dedupe)) return
    seen.add(dedupe)
    out.push({ ...ref, text, scriptLine, endLine: end, chapterId: ref.chapterId ?? chapterId })
  }
  /** 一段出处**自己覆盖的行范围内**有没有这句原句（起点行或区间中任意一行）。 */
  const containsText = (ref: LongProjectEvidenceRef, key: string): boolean => {
    if (!ref.scriptLine || ref.scriptLine < 1) return false
    const start = ref.scriptLine
    const end = Math.min(lines.length, ref.endLine && ref.endLine > start ? ref.endLine : start)
    for (let line = start; line <= end; line += 1) {
      const candidate = lines[line - 1]
      if (candidate && normalizeEvidenceText(candidate.text).includes(key)) return true
    }
    return false
  }

  const entries = (refs ?? []).map((ref) => {
    const text = (ref.text ?? '').trim()
    const key = normalizeEvidenceText(text)
    const hasText = key.length >= MIN_EVIDENCE_LENGTH
    /**
     * 「只有号段、没有原句」（`出处：分镜1、2、3、15-25`）是合法声明：
     * 没有文本可校验，**行号本身就是依据**。早前把它当「太短的原句」直接丢弃，
     * 表现就是资产信息里写着出处、重新确认后分镜一个资产都没绑上。
     */
    const hasLine = Boolean(ref.scriptLine && ref.scriptLine > 0)
    return { ref, text, key, hasText, hasLine, usable: hasText || hasLine }
  })
  // 同一句原句的所有段放一起判断（Map 保留首次出现顺序，输出顺序与输入一致）
  const groups = new Map<string, typeof entries>()
  for (const entry of entries) {
    if (!entry.hasText) continue
    const list = groups.get(entry.key) ?? []
    list.push(entry)
    groups.set(entry.key, list)
  }

  /** 走原句定位（单段、或整组都没在自己范围里找到原句时）。 */
  const resolveByText = (entry: (typeof entries)[number]) => {
    const { ref, text, key } = entry
    // 区间长度：起点被原句纠正时终点要**同样平移**（模型给的是相对长度，不是绝对位置）
    const span = ref.endLine && ref.scriptLine ? Math.max(0, ref.endLine - ref.scriptLine) : 0
    // ① 同一句原句已经定位过 → 直接按位移平移（逐镜列举拆出来的后续段走这条）
    if (offsetByText.has(key)) {
      const offset = offsetByText.get(key)
      if (offset === null || offset === undefined || !ref.scriptLine) {
        dropped += 1
        return
      }
      const start = ref.scriptLine + offset
      if (start < 1 || start > lines.length) {
        dropped += 1
        return
      }
      push(ref, text, start, key, start + span)
      return
    }
    // ② 行号快路：确认这一行真的含这句话（模型数错行时这一步会失败，转入 ③）
    const claimed = ref.scriptLine ? lines[ref.scriptLine - 1] : undefined
    if (claimed && normalizeEvidenceText(claimed.text).includes(key)) {
      offsetByText.set(key, 0)
      push(ref, text, ref.scriptLine!, key, ref.scriptLine! + span)
      return
    }
    // ③ 按原句全章重新定位
    const exact = lines.filter((line) => normalizeEvidenceText(line.text).includes(key))
    // ④ 原句跨行（剧本把这句切成了两行）：行文本被原句包含也算，**每一行都算** ——
    //    这一镜的画面本来就延续到下一镜，只挂第一行会漏掉后半句那一镜的资产。
    const targets = exact.length
      ? exact
      : lines.filter((line) => {
          const lineKey = normalizeEvidenceText(line.text)
          return lineKey.length >= MIN_EVIDENCE_LENGTH && key.includes(lineKey)
        })
    if (!targets.length) {
      offsetByText.set(key, null)
      dropped += 1
      return
    }
    if (!targets.some((line) => line.index + 1 === ref.scriptLine)) corrected += 1
    // 跨行命中（多个 target）时位移不唯一，不缓存，下次照旧走原句定位
    if (targets.length === 1 && ref.scriptLine) offsetByText.set(key, targets[0].index + 1 - ref.scriptLine)
    for (const line of targets) push(ref, text, line.index + 1, key, line.index + 1 + span)
  }

  /** 按声明的分镜号直接落库（区间声明，或原句已在同组的别的段被证实）。 */
  const acceptDeclared = (entry: (typeof entries)[number]) => {
    const { ref, text, key } = entry
    if (!ref.scriptLine) {
      resolveByText(entry)
      return
    }
    if (ref.scriptLine < 1 || ref.scriptLine > lines.length) {
      dropped += 1
      return
    }
    const span = ref.endLine && ref.endLine > ref.scriptLine ? ref.endLine - ref.scriptLine : 0
    push(ref, text, ref.scriptLine, key, ref.scriptLine + span)
  }
  /** 真区间：`分镜 A-B`（A≠B）是「这几镜在用这个状态」的范围声明，不是行号指针。 */
  const isDeclaredRange = (ref: LongProjectEvidenceRef) =>
    Boolean(ref.scriptLine && ref.endLine && ref.endLine > ref.scriptLine)

  const handled = new Set<string>()
  for (const entry of entries) {
    if (!entry.usable) {
      dropped += 1
      continue
    }
    // 只给了号段、没有原句：没有文本可核对，按声明落库（越界由 acceptDeclared 丢弃）
    if (!entry.hasText) {
      acceptDeclared(entry)
      continue
    }
    if (handled.has(entry.key)) continue
    handled.add(entry.key)
    const group = groups.get(entry.key) ?? [entry]
    // ① 组里出现真区间 → 整组照声明落库。
    //    区间表达的是「覆盖哪几镜」，原句只是这一段的证据样本：`分镜 1-2｜原句（原句在第 14 镜）`
    //    是正常的旁白式状态，按原句平移会把 1、2 改成 14、15（这正是「1、2 绑不上」的根因）。
    if (group.some((item) => isDeclaredRange(item.ref))) {
      for (const item of group) acceptDeclared(item)
      continue
    }
    // ② 全是单点：同一句原句被拆成多段、且有一段自己就含这句 → 其余段的分镜号是明确声明，保留。
    const proven = group.some((item) => containsText(item.ref, entry.key))
    if (group.length > 1 && proven) {
      for (const item of group) acceptDeclared(item)
      continue
    }
    // ③ 单点：按原句校验 / 纠正行号 / 找不到作废
    for (const item of group) resolveByText(item)
  }
  return { refs: out, dropped, corrected }
}

export interface EvidenceRange {
  /** 起点行号（1 基，含） */
  start: number
  /** 终点行号（1 基，含）；与 start 相同表示单点 */
  end: number
}

export interface EvidenceVariantEntry {
  variantId: string
  variantName: string
  referenceImageIds: string[]
  /** 本章出处所在行号（1 基，只有区间**起点**与单点，不含区间中段） */
  lines: Set<number>
  /**
   * 该状态明确覆盖的行区间（1 基，含）。提取时直接给的「分镜 3-11」就是这个；
   * 只有单点出处时退化成 `[n, n]` —— **单点也是声明**（2026-11-27 起场景同样照清单落，
   * 不再由单点向两侧推断填充）。
   */
  ranges: EvidenceRange[]
  /** 本章出处原句（已归一化），用于行号位移后的兜底匹配 */
  snippets: string[]
  /**
   * 「只有号段、没有原句」的声明行（1 基）。
   * 这些行没有文本可校验，命中即算该状态在场（`lines` 里也有，但那里的行要求文本重叠 ≥ 0.5）。
   */
  declaredLines: Set<number>
}

export interface EvidenceAssetEntry {
  assetId: string
  assetName: string
  /**
   * 资产类型：场景按**声明清单**落（每镜最多一个场景，声明外不绑）；
   * 人物「只有单点是才首末连续」、道具只认声明行。
   */
  assetType: LongProjectAssetType
  variants: EvidenceVariantEntry[]
}

/** 一条出处在「本章依据」里的展示文案：有原句用原句，只有号段用区间描述。 */
export function formatEvidenceRefLabel(ref: LongProjectEvidenceRef): string {
  const text = (ref.text ?? '').trim()
  if (text) return text
  if (!ref.scriptLine) return ''
  const end = ref.endLine && ref.endLine > ref.scriptLine ? `-${ref.endLine}` : ''
  return `分镜 ${ref.scriptLine}${end}`
}

/** 章节名册：只收集「本章有出处」的状态，没出处的资产不进名册（它走名字命中 / 延续）。
 * `chapterId` 缺省时收全部（跨章再筛没有意义）。
 */
export function buildEvidenceRoster(assets: LongProjectAsset[], chapterId?: string): EvidenceAssetEntry[] {
  const roster: EvidenceAssetEntry[] = []
  for (const asset of assets) {
    const variants: EvidenceVariantEntry[] = []
    for (const variant of asset.variants ?? []) {
      const refs = (variant.evidence ?? []).filter((ref) => !chapterId || !ref.chapterId || ref.chapterId === chapterId)
      if (!refs.length) continue
      const lines = new Set<number>()
      const declaredLines = new Set<number>()
      const ranges: EvidenceRange[] = []
      const snippets: string[] = []
      for (const ref of refs) {
        if (ref.scriptLine) {
          lines.add(ref.scriptLine)
          ranges.push({
            start: ref.scriptLine,
            end: Math.max(ref.scriptLine, ref.endLine ?? ref.scriptLine),
          })
        }
        const snippet = normalizeEvidenceText(ref.text)
        if (snippet.length >= MIN_EVIDENCE_LENGTH) snippets.push(snippet)
        // 没有原句、只有号段：行号即声明（有原句时行号只是快路，要过文本重叠校验）
        else if (ref.scriptLine) declaredLines.add(ref.scriptLine)
      }
      if (!lines.size && !snippets.length) continue
      variants.push({
        variantId: variant.id,
        variantName: variant.name,
        referenceImageIds: variant.referenceImageIds ?? [],
        lines,
        ranges,
        snippets,
        declaredLines,
      })
    }
    if (variants.length) roster.push({ assetId: asset.id, assetName: asset.name, assetType: asset.type, variants })
  }
  return roster
}

export interface EvidenceMatchInput {
  /** 这一镜对应的剧本行原文（`panel.content`） */
  panelText: string
  /** 剧本行号（0 基，来自 `panel.scriptLine`）；缺省表示这镜没对上剧本行，只走文本 */
  scriptLine?: number
  roster: EvidenceAssetEntry[]
}

/** 行号命中时要求的字符重叠比：行号还对但整行被改写（用户换了这一镜的内容）就不该继续绑。 */
const MIN_LINE_OVERLAP = 0.5

/**
 * 行文本与出处片段的字符重叠比。
 * 只用来给「行号命中」兜一道底，不参与精确匹配（精确匹配走子串），所以不必考虑顺序。
 */
function overlapRatio(line: string, snippet: string): number {
  if (!line || !snippet) return 0
  const chars = new Set(snippet)
  let hit = 0
  for (const char of line) if (chars.has(char)) hit += 1
  return hit / line.length
}

/**
 * 一镜对位：行号命中**或**原句命中，都算这个状态在这一镜出场。
 *
 * - 原句命中是硬判据（这一行真的含这句）；
 * - 行号命中要求「文本与片段有足够重叠」：行号只是索引，用户把这一行改了内容之后，
 *   行号还对得上也不能继续绑（否则改完文字参考图还是旧状态，越改越错）。
 */
export function matchEvidenceBindings(input: EvidenceMatchInput): LongProjectStoryboardAssetBinding[] {
  const lineNumber = typeof input.scriptLine === 'number' ? input.scriptLine + 1 : undefined
  const text = normalizeEvidenceText(input.panelText)
  const bindings: LongProjectStoryboardAssetBinding[] = []
  for (const asset of input.roster) {
    for (const variant of asset.variants) {
      const byText = text.length >= MIN_EVIDENCE_LENGTH
        && variant.snippets.some((snippet) => text.includes(snippet) || snippet.includes(text))
      // 只有号段的声明：行号即依据，没有原句可校验
      const byDeclaration = lineNumber !== undefined && variant.declaredLines.has(lineNumber)
      const byLine = lineNumber !== undefined
        && variant.lines.has(lineNumber)
        && variant.snippets.some((snippet) => overlapRatio(text, snippet) >= MIN_LINE_OVERLAP)
      if (!byLine && !byText && !byDeclaration) continue
      bindings.push({
        assetId: asset.assetId,
        assetName: asset.assetName,
        visualVersionId: variant.variantId,
        visualVersionName: variant.variantName,
        matchSource: 'evidence',
        referenceImageIds: variant.referenceImageIds,
      })
    }
  }
  return bindings
}

/** 便捷入口：直接从资产数组 + 章 id 现算名册并对位（调用方不必自己缓存名册）。 */
export function resolvePanelEvidenceBindings(
  panel: Pick<LongProjectStoryboardPanel, 'content' | 'scriptLine'>,
  assets: LongProjectAsset[],
  chapterId?: string,
): LongProjectStoryboardAssetBinding[] {
  const roster = buildEvidenceRoster(assets, chapterId)
  if (!roster.length) return []
  return matchEvidenceBindings({ panelText: panel.content ?? '', scriptLine: panel.scriptLine, roster })
}

/** 出处对位需要的剧本行（给确认流程与测试用；读不到内容时返回空数组）。 */
export function scriptLinesOf(content: string | undefined): ScriptLine[] {
  return content ? readScriptLines(content) : []
}

/**
 * 把模型给的状态出处整理成可落库的形态（带章 id、去重、去掉短碎片），不校验文本是否真有。
 *
 * 「只有号段、没有原句」（`分镜1、2、3、15-25`）**必须保留**：它是合法声明，
 * 绑定层就靠这个区间落绑定。早前一律按「原句太短」丢掉，表现为资产信息里明明写着出处、
 * 分镜上一个资产都没有。
 */
export function normalizeStateEvidence(
  refs: LongProjectEvidenceRef[] | undefined,
  chapterId: string,
): LongProjectEvidenceRef[] {
  const seen = new Set<string>()
  const out: LongProjectEvidenceRef[] = []
  for (const ref of expandSpecsOnlyRefs(refs)) {
    const text = (ref.text ?? '').trim()
    const key = normalizeEvidenceText(text)
    const hasLine = Boolean(ref.scriptLine && ref.scriptLine > 0)
    if (key.length < MIN_EVIDENCE_LENGTH && !hasLine) continue
    // 区间是绑定层唯一的「这段在用」依据，重建对象时不能丢
    const endLine = ref.endLine && ref.scriptLine && ref.endLine > ref.scriptLine ? ref.endLine : undefined
    const dedupe = `${ref.scriptLine ?? 0}-${endLine ?? 0}::${key}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.push({ chapterId, scriptLine: ref.scriptLine, endLine, text })
  }
  return out
}

/**
 * 把本章的出处整批换成 `incoming`（重新提取以本次结果为准），其它章的出处原样保留。
 *
 * 为什么不求并集：并集会让「上一次提取多标的那句」永久留下来，越提越脏；
 * 而清空全表又会让别的章节的绑定一起失效 —— 所以只替换本章这一层。
 */
export function applyChapterEvidence(
  existing: LongProjectEvidenceRef[] | undefined,
  incoming: LongProjectEvidenceRef[] | undefined,
  chapterId: string,
): LongProjectEvidenceRef[] {
  const keep = (existing ?? []).filter((ref) => ref.chapterId && ref.chapterId !== chapterId)
  const seen = new Set<string>()
  const out: LongProjectEvidenceRef[] = []
  for (const ref of [...keep, ...(incoming ?? [])]) {
    const text = (ref.text ?? '').trim()
    // 「只有号段」的声明同样要留住（`text` 空但 `scriptLine` 有值）
    if (!text && !ref.scriptLine) continue
    const key = `${ref.chapterId ?? ''}::${ref.scriptLine ?? 0}::${ref.endLine ?? 0}::${normalizeEvidenceText(text)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ ...ref, text })
  }
  return out
}

/** 人物／道具：末次出场之后再覆盖几行 —— 下一镜常只用代词接话（「他长得帅，篮球打得好」）。 */
export const SPAN_TAIL_LINES = 2

export interface AppearanceSpanInput {
  panels: Pick<LongProjectStoryboardPanel, 'id' | 'order' | 'content' | 'scriptLine'>[]
  /** 本章出处名册（`buildEvidenceRoster`） */
  roster: EvidenceAssetEntry[]
}

/** 分镜对应的剧本行号（1 基，与 `LongProjectEvidenceRef.scriptLine` 同口径）。 */
function panelLineNumber(panel: AppearanceSpanInput['panels'][number]): number {
  return typeof panel.scriptLine === 'number' ? panel.scriptLine + 1 : panel.order
}

/**
 * 把出处落成「每一镜该有哪些资产」（2026-11-26 重构为区间优先）。
 *
 * 提取给的出处有两种形态：
 * - **区间**（`分镜 3-11｜原句`）：这一段用这个状态 —— 首选，直接查表；
 * - **点**（`分镜 12｜原句`）：只知道这一镜提到过 —— 只作锚点，由下面的规则补中间段。
 *
 * 两条不同的展开规则：
 * - **场景＝段**：切换点必须是**全章统一**的一条时间线（区间起点即切换点）；
 *   首镜早于第一个切换点时**向前补**（章首通常就在第一个场景里）；全章只有一条切换点 → 全章常驻。
 * - **人物／道具＝照声明覆盖**：只要该资产有区间声明（终 > 始），就**只绑区间内的行** ——
 *   段间与段外一律不绑（不加尾窗、不因原句命中的行额外绑），声明就是清单；
 *   全是单点时才退回「首末之间整章连续，状态按最近切换点延续」。
 *   ⚠️ 2026-11-26 修正：原来一律整章连续，用户手写「分镜 1、2、20…40」时空缺的 3~19 也被绑上。
 *
 * 这里不调用任何模型，也不写库：结果由 `promptAssetService.syncPanelsAutoBindings` 合进绑定。
 */
export function buildAppearanceSpans(
  input: AppearanceSpanInput,
): Map<string, LongProjectStoryboardAssetBinding[]> {
  const out = new Map<string, LongProjectStoryboardAssetBinding[]>()
  if (!input.panels.length || !input.roster.length) return out
  const lines = input.panels.map((panel) => ({
    panel,
    line: panelLineNumber(panel),
    text: normalizeEvidenceText(panel.content ?? ''),
  })).sort((a, b) => a.line - b.line)

  interface VariantAnchor {
    asset: EvidenceAssetEntry
    variant: EvidenceVariantEntry
    /** 该状态在本章覆盖到的剧本行（升序，1 基） */
    hits: number[]
    first: number
    last: number
  }
  const anchors: VariantAnchor[] = []
  for (const asset of input.roster) {
    for (const variant of asset.variants) {
      const hitSet = new Set<number>()
      // ① 区间：提取直接声明「这一段在用这个状态」，最高优先级。
      //    只有**真区间**（终>始）才免文本校验 —— 单点退化成 [n,n] 时它只是「这一镜提到过」，
      //    必须照样过 ②，否则用户把那一镜改掉之后参考图还会挂着旧状态。
      const spans = variant.ranges.filter((range) => range.end > range.start)
      if (spans.length) {
        for (const item of lines) {
          if (spans.some((range) => item.line >= range.start && item.line <= range.end)) hitSet.add(item.line)
        }
      }
      // ② 锚点：原句逐字命中是硬依据；行号要过文本校验 —— 用户把这一行整段改掉之后，
      //    行号还对也不能继续算锚点，否则参考图一直挂着旧状态
      for (const item of lines) {
        // 「只有号段」的声明没有原句可校验，行号即依据
        if (variant.declaredLines.has(item.line)) {
          hitSet.add(item.line)
          continue
        }
        const bySnippet = item.text.length >= MIN_EVIDENCE_LENGTH
          && variant.snippets.some((snippet) => item.text.includes(snippet))
        const byLine = variant.lines.has(item.line)
          && variant.snippets.some((snippet) => overlapRatio(item.text, snippet) >= MIN_LINE_OVERLAP)
        if (bySnippet || byLine) hitSet.add(item.line)
      }
      if (!hitSet.size) continue
      const hits = [...hitSet].sort((a, b) => a - b)
      // 起点优先取**区间声明**：区间才代表「从哪一镜开始」；原句命中的行常常落在区间中段
      // （旁白到第 14 镜才说出口，而状态从第 1 镜就在用），拿 hits[0] 当起点会让场景切换点提前。
      const declaredStarts = spans.map((range) => range.start).sort((a, b) => a - b)
      const first = declaredStarts.length ? declaredStarts[0] : hits[0]
      anchors.push({ asset, variant, hits, first, last: hits[hits.length - 1] })
    }
  }
  if (!anchors.length) return out

  const push = (panelId: string, asset: EvidenceAssetEntry, variant: EvidenceVariantEntry) => {
    const list = out.get(panelId) ?? []
    if (list.some((item) => item.assetId === asset.assetId && item.visualVersionId === variant.variantId)) return
    out.set(panelId, [...list, {
      assetId: asset.assetId,
      assetName: asset.assetName,
      visualVersionId: variant.variantId,
      visualVersionName: variant.variantName,
      matchSource: 'span' as const,
      referenceImageIds: variant.referenceImageIds,
    }])
  }

  // ① 场景：**声明即清单**（每镜最多绑一个场景）。
  //
  // 2026-11-27 修正：上一版是「落在声明内就用，否则取**最近锚点**」。最近锚点会向两侧无限延展，
  // 等于把声明之外的分镜全部填满 —— 真实数据里「高中教室」只写了 `15-17、21、24-25`，
  // 结果 15~26 全挂上它（18-20、22-23、26 都是推断出来的）；池家写 `5-6、8-12、32-34`，
  // 分镜 1~4、35、36 也被填上了。
  // 用户写的是**哪几镜在用这个场景**，不是「从哪一镜开始进入这个场景」：声明外就是不绑。
  // 少绑只让那几格没有场景参考图（确认后会提示序号），误绑会直接把画面带到错的地方。
  // 兼容：完全没有行号声明（只给了原句）的状态，用原句命中的行当清单，否则它整章都绑不上。
  const sceneNodes = anchors
    .filter((item) => item.asset.assetType === 'scene')
    .flatMap((anchor) => {
      const nodes = anchor.variant.ranges.length
        ? anchor.variant.ranges.map((range) => ({ start: range.start, end: range.end }))
        : anchor.hits.map((line) => ({ start: line, end: line }))
      return nodes.map((node) => ({ anchor, start: node.start, end: node.end }))
    })
    .sort((a, b) => a.start - b.start || a.end - b.end)
  for (const item of lines) {
    // 同一镜落在两个场景的声明里（声明重叠）→ 取起点更早的那个，保持「每镜一个场景」
    const node = sceneNodes.find((n) => item.line >= n.start && item.line <= n.end)
    if (node) push(item.panel.id, node.anchor.asset, node.anchor.variant)
  }

  // ② 人物／道具：**有区间声明就照声明**（多段之间就是不在场），只有全是单点时才整章连续。
  //    2026-11-26 修正：用户手写「分镜 1、2、20…40」时，1、2 与 20 之间那十几镜本来就不该绑；
  //    之前一律按首末连续会把 3~19 也绑上，等于无视声明的空缺。
  const byAsset = new Map<string, VariantAnchor[]>()
  for (const anchor of anchors) {
    if (anchor.asset.assetType === 'scene') continue
    byAsset.set(anchor.asset.assetId, [...(byAsset.get(anchor.asset.assetId) ?? []), anchor])
  }
  for (const list of byAsset.values()) {
    const asset = list[0].asset
    const declared = list.some((anchor) => anchor.variant.ranges.some((range) => range.end > range.start))
    if (declared) {
      for (const item of lines) {
        for (const anchor of list) {
          const ranges = anchor.variant.ranges
          const inside = ranges.some((range) => item.line >= range.start && item.line <= range.end)
          // 声明模式**不加尾窗**：区间是明确的清单，段外就是不在场。
          // 尾窗 +2 会伸到下一段的地盘（婚后 7-12 的尾窗把第 14 镜——「我从小就很笨」那句旁白——也绑上）。
          if (inside) push(item.panel.id, asset, anchor.variant)
        }
      }
      continue
    }
    // 道具**不延续**：它只在自己被声明的那几镜在场，不加尾窗。
    // 道具按首末连续会变成「从头到尾都在画面里」—— 真实数据里「写满上司名字的纸条」
    // 只出现 7、13、37、44 四镜，整章连续后连 20~30 的回忆镜都挂着一张纸条；
    // 连尾窗 +2 也会把 13 的纸条带到「上高中」那一镜。道具误绑是纯污染（画面里多出无关物件），
    // 少绑只是那一格没有道具参考图，代价小得多。
    if (asset.assetType === 'prop') {
      for (const item of lines) {
        for (const anchor of list) {
          if (anchor.hits.includes(item.line)) push(item.panel.id, asset, anchor.variant)
        }
      }
      continue
    }
    // 人物：全是单点时才整章连续，状态由最近的前一个切换点决定
    const timeline = list
      .flatMap((anchor) => anchor.hits.map((line) => ({ line, anchor })))
      .sort((a, b) => a.line - b.line)
    const assetFirst = Math.min(...list.map((anchor) => anchor.first))
    const assetLast = Math.max(...list.map((anchor) => anchor.last)) + SPAN_TAIL_LINES
    for (const item of lines) {
      if (item.line < assetFirst || item.line > assetLast) continue
      // 同一行被两个状态覆盖 = 这一镜里换了状态 → 两个都绑（多状态合法）
      const sameLine = timeline.filter((node) => node.line === item.line)
      if (sameLine.length) {
        for (const node of sameLine) push(item.panel.id, asset, node.anchor.variant)
        continue
      }
      const before = timeline.filter((node) => node.line <= item.line)
      const active = before[before.length - 1]
      if (!active) continue
      push(item.panel.id, asset, active.anchor.variant)
    }
  }
  return out
}

/**
 * 一个资产都没绑上的分镜序号（`order`）。
 *
 * 「漏」这件事必须**可见**：出处是模型写的，无论写得多细都可能漏掉几镜；
 * 与其等用户翻到那一页才发现没有参考图，不如确认提取时就把序号报出来。
 * 这些镜可以手绑，也可以只对它们跑一次逐镜判定（`panel-cast`）。
 */
export function findPanelsWithoutAssets(
  panels: Pick<LongProjectStoryboardPanel, 'order' | 'assetBindings'>[],
): number[] {
  return panels
    .filter((panel) => !(panel.assetBindings ?? []).some((binding) => binding.assetId || binding.assetName))
    .map((panel) => panel.order)
    .sort((a, b) => a - b)
}

/**
 * 没有**场景**参考图的分镜序号（`order`）。
 *
 * 场景自 2026-11-27 起同样「声明即清单」：出处没写到的镜不会再有最近锚点兜底，
 * 所以缺口不可能再被静默填掉。这里把缺口报出来，让它**可见**：
 * - 大多数情况是提取漏写了那几镜（补出处、重新确认即可）；
 * - 也可能是分镜里确实没有这个场景（比如过渡镜、空镜），那就不必管；
 * - 需要的话可以只对这几镜跑一次逐镜判定（`panel-cast`）补齐。
 */
export function findPanelsWithoutScene(
  panels: Pick<LongProjectStoryboardPanel, 'order' | 'assetBindings'>[],
  assets: Pick<LongProjectAsset, 'id' | 'name' | 'type'>[],
): number[] {
  const sceneIds = new Set(assets.filter((asset) => asset.type === 'scene').map((asset) => asset.id))
  const sceneNames = new Set(assets.filter((asset) => asset.type === 'scene').map((asset) => asset.name))
  return panels
    .filter((panel) => !(panel.assetBindings ?? []).some((binding) =>
      (binding.assetId ? sceneIds.has(binding.assetId) : false) || (binding.assetName ? sceneNames.has(binding.assetName) : false)))
    .map((panel) => panel.order)
    .sort((a, b) => a - b)
}
