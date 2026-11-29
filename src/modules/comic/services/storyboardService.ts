import { v4 as uuidv4 } from 'uuid'
import type { LongProjectAsset, LongProjectAssetVariant, LongProjectStoryboardAssetBinding, LongProjectStoryboardCell, LongProjectStoryboardPanel, LongProjectStoryboardSpeech, ModelConfig, PromptTemplate } from '@comic/types'
import { llmService } from './llmService'
import { bindingIdentityKey, mergeBindingsByIdentity } from './promptAssetService'
import { defaultTemplateContent, outputFormatSpec, renderPromptTemplate } from './promptTemplateRegistry'
import { stripMarkdownEmphasis } from '@comic/utils/markdown'

/**
 * 本章资产上下文（分镜生成的注入单位）：资产 + 本章可用的视觉状态列表。
 * 由调用方从章节资产引用（chapterAssets entries）按资产归组得出；
 * 无具体状态引用时传资产全部状态（首提章节常态）。
 */
export interface ChapterAssetContext {
  asset: LongProjectAsset
  variants: LongProjectAssetVariant[]
}

/** 视觉状态编号表条目：提示词编号 → 该编号对应的资产与视觉状态。 */
export interface VariantCodeEntry {
  /** 提示词编号（如 A1）：资产在本章清单中的次序字母 + 状态在资产内的次序数字。 */
  code: string
  assetId: string
  variantId: string
}

/** 清单次序序号 → 字母（0→A、25→Z、26→AA），资产多于 26 个时继续扩展。 */
function assetCodeLetter(index: number): string {
  let rest = index
  let letter = ''
  do {
    letter = String.fromCharCode(65 + (rest % 26)) + letter
    rest = Math.floor(rest / 26) - 1
  } while (rest >= 0)
  return letter
}

/**
 * 本章资产状态的提示词编号表（**唯一来源**：`renderChapterAssetsText` 渲染与 `bindingsFromValue` 解析必须同源）。
 *
 * 编号只是「名字匹配之外的第二证据通道」，不是名字的替代：
 * - 名字来自资产库、跨章稳定，是**第一证据**；
 * - 编号依赖「当次清单」，本章资产变化后旧文本里的编号会漂移，故只作**救场用**；
 * - 判定时名字优先、冲突以名字为准（见 `bindingsFromValue`），因此编号漂移不会导致错绑。
 *
 * 纯函数：只要本章资产上下文的内容与顺序一致，渲染侧与解析侧算出的编号必然相同。
 */
export function buildVariantCodeMap(chapterAssets: ChapterAssetContext[]): Map<string, VariantCodeEntry> {
  const codes = new Map<string, VariantCodeEntry>()
  let letterIndex = 0
  for (const { asset, variants } of chapterAssets) {
    // 无状态资产不占字母位，清单里的编号保持连续
    if (!variants.length) continue
    const letter = assetCodeLetter(letterIndex)
    letterIndex += 1
    variants.forEach((variant, variantIndex) => {
      const code = `${letter}${variantIndex + 1}`
      codes.set(code, { code, assetId: asset.id, variantId: variant.id })
    })
  }
  return codes
}

/**
 * 本章资产清单 → 提示词文本：每行 `- 资产名（人物/场景/道具）：A1 状态A（锚点一句话）｜A2 状态B（…）`。
 * 状态一句话 = 剧情锚点优先，否则视觉描述截断（约 30 字）；无状态时标「无视觉状态」。
 * 编号由 `buildVariantCodeMap` 统一分配，供分镜模型按页声明「出场资产」时照抄（编号 + 资产名 + 状态名）。
 */
export function renderChapterAssetsText(chapterAssets: ChapterAssetContext[]): string | undefined {
  if (!chapterAssets.length) return undefined
  const codeByVariantId = new Map([...buildVariantCodeMap(chapterAssets).values()].map((entry) => [entry.variantId, entry.code]))
  const briefOf = (variant: LongProjectAssetVariant): string => {
    const oneLiner = variant.anchor || variant.description || ''
    return oneLiner.length > 30 ? `${oneLiner.slice(0, 30)}…` : oneLiner
  }
  return chapterAssets.map(({ asset, variants }) => {
    const typeLabel = asset.type === 'character' ? '人物' : asset.type === 'scene' ? '场景' : '道具'
    const stateText = variants.length
      ? variants.map((variant) => {
          const brief = briefOf(variant)
          const code = codeByVariantId.get(variant.id)
          const label = code ? `${code} ${variant.name}` : variant.name
          return brief ? `${label}（${brief}）` : label
        }).join('｜')
      : '无视觉状态'
    return `- ${asset.name}（${typeLabel}）：${stateText}`
  }).join('\n')
}

/**
 * 组装"分镜生成"提示词：漫画剧本（主输入）+ 本章资产（视觉状态绑定依据）+ 原文分析 / 章节原文（辅助核对）。
 * 变量：{{漫画剧本}} / {{本章资产}} / {{原文分析}} / {{章节原文}}；无剧本时调用方已用章节原文兜底填入剧本槽位。
 * 新管线（2026-09-18）资产提取先于分镜：本章资产清单注入提示词，模型按页声明「出场资产」实现状态级绑定
 *（旧格级协议的 {{本章资产}} 与格级声明仍兼容）；
 * 存量模板没写 {{本章资产}} 时自动退化（不注入，绑定回退 auto-text 通道）。
 * 未选/未配模板时用内置默认模板（与推荐模板同源，自带全部变量）。
 */
export function buildStoryboardPrompt(templateContent: string, scriptContent: string, analysis?: string, chapterContent?: string, chapterAssets?: ChapterAssetContext[]): string {
  const script = (scriptContent ?? '').trim()
  const chapter = (chapterContent ?? '').trim()
  return renderPromptTemplate({
    type: 'storyboard',
    content: templateContent.trim() || defaultTemplateContent('storyboard'),
    values: {
      漫画剧本: scriptContent,
      原文分析: analysis,
      // 剧本缺失时调用方以章节原文兜底填入「漫画剧本」，同一份原文不再重复渲染一遍
      章节原文: script && chapter !== script ? chapterContent : '',
      本章资产: renderChapterAssetsText(chapterAssets ?? []),
    },
  })
}

function normalizeAssetName(name: string): string { return name.trim().replace(/[\s　]+/g, '').toLocaleLowerCase() }
function findAsset(name: string, assets: LongProjectAsset[]) {
  const target = normalizeAssetName(name)
  const matches = assets.filter((asset) => [asset.name, ...asset.aliases].some((item) => normalizeAssetName(item) === target))
  return matches.length === 1 ? matches[0] : undefined
}

/** 资产默认视觉状态：按章节范围（晚于当前章节出现的往后排）选最近一个已生效状态。 */
export function defaultVariant(asset: LongProjectAsset | undefined, chapterId: string, chapterOrders: Record<string, number>) {
  if (!asset) return undefined
  const currentOrder = chapterOrders[chapterId] ?? Number.MAX_SAFE_INTEGER
  // `origin: 'manual'` 的状态是资料性状态（如场景「机位图」九宫格），锚点写明不参与分镜画面：
  // 它们没有剧情范围（firstAppearanceChapterId 为空 → 排序落到 -1），当资产只剩这类状态时
  // 会被当成"唯一可用状态"返回，分镜就会把九宫格参考图绑进画面。只在这类状态之外挑默认。
  const dramatic = asset.variants.filter((variant) => variant.origin !== 'manual')
  const pool = dramatic.length ? dramatic : asset.variants
  const active = pool
    .filter((variant) => {
      const start = chapterOrders[variant.chapterRange?.startChapterId ?? variant.firstAppearanceChapterId ?? ''] ?? -1
      const end = variant.chapterRange?.endChapterId ? chapterOrders[variant.chapterRange.endChapterId] : undefined
      return start <= currentOrder && (end === undefined || currentOrder <= end)
    })
    .sort((a, b) => (chapterOrders[b.chapterRange?.startChapterId ?? b.firstAppearanceChapterId ?? ''] ?? -1) - (chapterOrders[a.chapterRange?.startChapterId ?? a.firstAppearanceChapterId ?? ''] ?? -1))
  if (active.length) {
    const latestStart = chapterOrders[active[0].chapterRange?.startChapterId ?? active[0].firstAppearanceChapterId ?? ''] ?? -1
    const latest = active.filter((variant) => (chapterOrders[variant.chapterRange?.startChapterId ?? variant.firstAppearanceChapterId ?? ''] ?? -1) === latestStart)
    if (latest.length === 1) return latest[0]
    const defaults = latest.filter((variant) => /全章默认|默认|初始|常态/.test(`${variant.name}\n${variant.anchor ?? ''}`))
    if (defaults.length === 1) return defaults[0]
    // 同一时间点有多个可用状态却没有唯一默认，不能靠数组顺序静默猜测。
    return undefined
  }
  // 没有任何适用于当前章节的范围时，仅允许无范围状态兜底，避免使用已经结束或尚未开始的状态。
  return pool.find((variant) => !variant.chapterRange && !variant.firstAppearanceChapterId)
}

/** 「出场资产」单项的编号前缀：`A1 林小雨（礼服）` → code `A1`、rest `林小雨（礼服）`。 */
const VARIANT_CODE_PREFIX_RE = /^([A-Z]{1,2}\d{1,2})[ \t　]*(.*)$/

/**
 * 剥离「出场资产」单项的编号前缀，返回编号与剩余声明文本。
 *
 * ⚠️ **剥离必须无条件生效**（不依赖编号表是否存在）：分镜内容编辑器解析时没有资产上下文
 * （`parsePanelBlock` 以空 assets 调用），若不剥离，`A1 林小雨` 会被整体当成资产名存下来，
 * 用户保存后名字匹配失效 —— 这是引入编号后最容易踩的回归。
 * 无编号表时用「剩余部分是中文」作为安全闸，避免误伤「R2D2」这类以字母数字开头的资产名。
 */
function splitVariantCode(part: string, codes?: Map<string, VariantCodeEntry>): { code?: string; rest: string } {
  const match = part.match(VARIANT_CODE_PREFIX_RE)
  if (!match) return { rest: part }
  const code = match[1]
  const rest = match[2].trim()
  const looksLikeDeclaration = rest === '' || /^[\u4e00-\u9fff]/.test(rest)
  if (!codes?.has(code) && !looksLikeDeclaration) return { rest: part }
  return { code, rest }
}

/**
 * 「出场资产」字段值（`编号 资产名（状态名）、…`）→ 绑定数组：解析 / 编辑保存共用。
 *
 * 双证据通道：**名字优先，编号救场，冲突以名字为准**。
 * - 名字命中且与编号一致 / 名字未命中而编号命中 → 采用（`model`）；
 * - 名字与编号指向不同状态 → 以名字为准（名字来自资产库、跨章稳定，采用编号反而会引入新错绑）；
 * - 编号缺失、编号悬空（状态已被删）或两者都未命中 → 回落名字三级匹配（精确 → 双向包含模糊）→ 章节范围默认。
 * 资产未命中时 assetId 为空、matchSource 'unmatched'，且**保留文本原样的状态名**（保证编辑器往返不丢信息）。
 *
 * @param variantCodes 本章资产状态编号表（`buildVariantCodeMap`）；缺省时退化为纯名字匹配（存量模板 / 编辑器路径）。
 */
export function bindingsFromValue(value: string, assets: LongProjectAsset[], chapterId: string, chapterOrders: Record<string, number>, variantCodes?: Map<string, VariantCodeEntry>): LongProjectStoryboardAssetBinding[] {
  return value.split(/[、,，]/).map((part) => part.trim()).filter(Boolean).map((part) => {
    // 1) 编号通道：直接查表拿 id，不经过任何字符串比对
    const { code, rest } = splitVariantCode(part, variantCodes)
    const codedEntry = code ? variantCodes?.get(code) : undefined
    const codedAsset = codedEntry ? assets.find((asset) => asset.id === codedEntry.assetId) : undefined
    const codedVariant = codedAsset?.variants.find((variant) => variant.id === codedEntry?.variantId)
    // 2) 名字通道：现状行为完全保留
    const nameSource = rest || part
    const nameMatch = nameSource.match(/^(.+?)(?:[（(](.+?)[)）])?$/)
    const assetName = nameMatch?.[1]?.trim() || nameSource
    const visualVersionName = nameMatch?.[2]?.trim()
    const asset = findAsset(assetName, assets)
    // 状态三级匹配：精确名 → 双向包含模糊（模型微调措辞，如「少年」↔「少年期」）→ 章节范围默认
    const variants = asset?.variants ?? []
    const exact = visualVersionName ? variants.find((item) => item.name === visualVersionName) : undefined
    const fuzzyMatches = !exact && visualVersionName
      ? variants.filter((item) => item.name.includes(visualVersionName) || visualVersionName.includes(item.name))
      : []
    const fuzzy = fuzzyMatches.length === 1 ? fuzzyMatches[0] : undefined
    const nameVariant = exact ?? fuzzy
    const matchedModelState = Boolean(exact || fuzzy)
    // 3) 判定：名字与编号冲突时以名字为准（不劣化现状），一致或名字失败时才采用编号
    const conflicts = Boolean(codedVariant && nameVariant && nameVariant.id !== codedVariant.id)
    if (codedAsset && codedVariant && !conflicts) {
      return {
        assetId: codedAsset.id,
        assetName: codedAsset.name,
        visualVersionId: codedVariant.id,
        visualVersionName: codedVariant.name,
        matchSource: 'model',
        referenceImageIds: codedVariant.referenceImageIds ?? [],
      }
    }
    const variant = nameVariant ?? defaultVariant(asset, chapterId, chapterOrders)
    return {
      assetId: asset?.id,
      assetName: asset?.name ?? assetName,
      visualVersionId: variant?.id,
      // 资产命中时只保存实际匹配到的状态名，避免“显示状态”和“发送图片”不是同一个状态；
      // 资产整体未命中（无资产上下文的编辑器解析路径）时**必须保留文本原样的状态名** ——
      // 这是文本往返不丢信息的唯一依据：编辑器「打开 → 保存」若在此丢掉状态名，
      // `serializeBindings` 只能写回资产名，输入框会被悄悄改写，且保存时状态只能靠
      // `defaultVariant()` 猜，同章多状态资产（无唯一默认）会直接丢状态 → 取图/中栏消失。
      visualVersionName: variant?.name ?? (asset ? undefined : visualVersionName),
      matchSource: asset ? (matchedModelState ? 'model' : 'chapter-range') : 'unmatched',
      referenceImageIds: variant?.referenceImageIds ?? [],
    }
  })
}

/**
 * 合并格级出场资产：按「资产 + 状态」去重（bindingIdentityKey）。
 * 2026-09-22 起同一格允许同一资产出现多个状态（如「魔石碑（三段）、魔石碑（七段）」），
 * 只折叠完全相同的 资产+状态 声明，不再按 assetId 抹平。
 * 解析器逐格写入与编辑器同步共用，避免同一资产同一状态在一格内出现两条绑定。
 */
export function mergeCellBindings(existing: LongProjectStoryboardAssetBinding[] | undefined, incoming: LongProjectStoryboardAssetBinding[]): LongProjectStoryboardAssetBinding[] {
  const result = [...(existing ?? [])]
  for (const binding of incoming) {
    if (result.some((item) => bindingIdentityKey(item) === bindingIdentityKey(binding))) continue
    result.push(binding)
  }
  return result
}

/**
 * 格级出场资产 → 页级绑定汇总：按「资产 + 状态」去重（bindingIdentityKey），保留首次出现顺序。
 * 同一资产的多个状态各留一条（`格1 三段 + 格2 七段` → 页级两条），页级即「本镜用到的状态全集」；
 * 延续链起点由 `syncPanelsAutoBindings` 按格序推进，不在此处决断。
 * 解析 flush 与编辑保存（savePanelEdit）共用同一口径：格级声明为准，auto-text 页级绑定在其后合流。
 */
export function summarizeCellBindings(cells: LongProjectStoryboardCell[]): LongProjectStoryboardAssetBinding[] {
  return mergeBindingsByIdentity(cells.flatMap((cell) => cell.assetBindings ?? []))
}

/** 绑定列表 → 「出场资产」字段值：`资产名（状态名）` 全角括号、`、` 分隔；无状态名时只写资产名。 */
export function serializeBindings(bindings: LongProjectStoryboardAssetBinding[]): string {
  return bindings
    .map((binding) => {
      const name = binding.assetName.trim()
      const state = binding.visualVersionName?.trim()
      return state ? `${name}（${state}）` : name
    })
    .filter(Boolean)
    .join('、')
}

/**
 * 页头：`## 分镜 1` / `## 分镜 2 · 双格` / `## 第 3 页 · 单格`，
 * 以及外部 AI 常见的裸页头 `P25` / `P25｜撕下外皮`（P + 数字开头，不会与景别/台词混）。
 */
const PAGE_HEADER_RE = /^(?:#{1,6}\s*(?:分镜\s*\d*|第\s*\d+\s*页)|P\s*\d+\b)/
/** 页头右侧的标签：`## 分镜 2 · 双格` → 「双格」 / `## 分镜 25 · 撕下外皮` → 「撕下外皮」 */
const PAGE_LABEL_RE = /[·・]\s*([^·・]+?)\s*$/
/** 裸页头的标题：`P25｜撕下外皮` → 「撕下外皮」 */
const PIPE_PAGE_LABEL_RE = /^P\s*\d+\s*[｜|]\s*(.+)$/
/**
 * 页头标签是不是**旧协议的结构名**：是则归 `cellLabel`，否则归 `title`（页标题）。
 *
 * 新页级协议已把分格下移到画面描述层，页头这一位只放标题；
 * 但存量数据里这一位全是 `PANEL_STRUCTURE_NAMES` 的结构名，必须继续认出来，
 * 否则左栏与画面层会把「上下错位双格」当标题、结构语义整段丢失。
 */
const STRUCTURE_LABEL_RE = /^(?:[一二三四五六七八九十两双单\d]{1,2}\s*格|连打|单格满版|满版出血|上下错位双格|左右双格|上下双格|一主两辅|三格递进|跨栏主格|错落浮格|左右分栏|不规则主从格|悬浮散格|浮格连排|多格连打)$/
/**
 * 页级**说明书**字段：只进 `blockText`，不进结构化字段。
 *
 * 下游由画面描述层读原文消费（这页要传达什么、密还是疏、怎么收尾）。
 * 解析器若不特殊处理，这些行会被 `SPEAKER_RE` 当成「说话人：台词」，
 * 说话人叫「剧情目的」，正文糊成台词——所以命中后整段跳过（含嵌套子行）。
 * 原文仍完整保存在 `blockText`，一个字不丢。
 */
export const PAGE_META_FIELD_KEYS = new Set([
  '剧情目的', '剧情范围', '剧情内容', '页面容量', '页面容量评估', '页面结尾',
  '本页剧情目的', '本页剧情范围', '本页剧情内容', '本页文字内容', '页面承载判断',
])
/** 字段名别名：外部/历史写法 → 协议字段名 */
const FIELD_ALIASES: Record<string, string> = {
  本页涉及资产: '出场资产',
  涉及资产: '出场资产',
  本页画面: '画面',
  本页资产: '出场资产',
}
/** 协议认识的字段名（含格级字段，格级语义见字段行分支） */
const KNOWN_FIELD_KEYS = new Set([
  '画面', '内容', '景别', '镜头', '运镜', '对白', '台词', '心声', '独白', '画外', '旁白',
  '人物', '出场角色', '动作', '表情', '音效', '光效', '备注', '绘画提示词', '出场资产',
  '格数建议',
])
/** 格标题：兼容旧 Markdown `### 第1格` 与新普通文本 `第1格`。 */
const MD_CELL_TITLE_RE = /^#{1,6}\s*第\s*([0-9一二三四五六七八九十]+)\s*格\s*[:：]?\s*(.*)$/
const PLAIN_CELL_TITLE_RE = /^第\s*([0-9一二三四五六七八九十]+)\s*格\s*[:：]?\s*(.*)$/
/** v4 格标题行：`【第1格】`（历史兼容，允许同行续写内容） */
const CELL_TITLE_RE = /^【\s*第\s*([0-9一二三四五六七八九十]+)\s*格\s*】\s*(.*)$/
/** v4 字段行：`「景别」：内容`（引号兼容 「」『』【】[]） */
const LABEL_FIELD_RE = /^[「『【\[]\s*([^」』】\]]+?)\s*[」』】\]]\s*[：:]\s*([\s\S]*)$/
/** 格行标记：①~⑩ 或 1. / 1、/ 1) */
const CELL_MARK_RE = /^(?:[①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2}\s*[.、)）])\s*/
/** 方括号：`【近景】画面` / `【镜头】近景` / `【画面】内容` */
const BRACKET_RE = /^[【\[]\s*([^】\]]+?)\s*[】\]]\s*(.*)$/
/** 台词 / 旁白正文的【】包装（整行被【】完整包住）：`说话人：【台词】` / `旁白：【文字】` */
const LINE_WRAP_RE = /^【\s*([\s\S]*?)\s*】$/
/** 方括号里是字段名而不是镜头类型 */
const BRACKET_FIELD_KEYS = new Set(['镜头', '画面', '内容', '对白', '台词', '旁白', '绘画提示词', '出场资产'])
/** 旁白行：`旁白：文字` */
const NARRATION_RE = /^旁白\s*[：:]\s*(.*)$/
/** 说话人行：`说话人：台词` / `说话人（心声）：台词` / `说话人（画外）：台词` */
const SPEAKER_RE = /^([^：:，。！？、；\s（）()]{1,10})\s*(?:[（(]\s*(心声|画外)\s*[)）])?\s*[：:]\s*(.*)$/
/** v4 台词值（带引号）：`说话人：“台词”` */
const QUOTED_SPEECH_RE = /^(.{1,20}?)\s*[：:]\s*[“"‘'「『]\s*([\s\S]*?)\s*[”"’'」』]?\s*$/
/** 字段行：兼容旧 Markdown `- 画面：内容` 与新普通文本 `画面：内容`。 */
const FIELD_RE = /^[-*]\s*([^：:]+)[：:]\s*(.*)$/
const PLAIN_FIELD_RE = /^([^：:]{1,12})[：:]\s*(.*)$/
/** v2 行内分格分隔符（‖ 分格、｜ 分字段） */
const INLINE_SEP_RE = /[‖｜|]/
/** 结构性行（无页头时据此自动开页，兼容外部纯文本导入） */
const STRUCTURAL_RE = /^(?:[①②③④⑤⑥⑦⑧⑨⑩]|[【\[]|[「『]|#{1,6})|[‖]|[｜|]/

/** v4 字段名 → 格字段（「景别」是景别，「镜头」是运镜） */
const CELL_FIELD_KEYS: Record<string, 'shot' | 'camera' | 'content' | 'cast' | 'action' | 'expression' | 'sfx' | 'lighting' | 'note'> = {
  景别: 'shot', 镜头: 'camera', 运镜: 'camera', 画面: 'content', 内容: 'content',
  人物: 'cast', 出场角色: 'cast', 动作: 'action', 表情: 'expression',
  音效: 'sfx', 光效: 'lighting', 备注: 'note',
}
/** v4 台词类字段名 → delivery（缺省 = 对白） */
const SPEECH_LABELS: Record<string, '心声' | '画外' | undefined> = {
  台词: undefined, 对白: undefined, 心声: '心声', 独白: '心声', 画外: '画外',
}
/** 可续行的格字段（模型把一段写换行时并回同一字段） */
type CellTextField = 'shot' | 'camera' | 'content' | 'cast' | 'action' | 'expression' | 'sfx' | 'lighting' | 'note'

/** 去掉台词 / 旁白正文首尾的【】；未被完整包裹时原样返回（旧数据 / 旧模板无【】照旧工作）。 */
function stripLineWrap(value: string): string {
  const text = value.trim()
  const wrapped = text.match(LINE_WRAP_RE)
  return wrapped ? wrapped[1].trim() : text
}

/** 是否是「说话人：台词」行（说话人部分不含分格分隔符）——用于 v2 判定，避免把带 ｜ 的台词行误拆成格。 */
function looksLikeSpeakerLine(line: string): boolean {
  const match = line.match(SPEAKER_RE)
  return Boolean(match && !INLINE_SEP_RE.test(match[1]))
}

/**
 * v4 台词值 → [说话人, 台词正文]。
 * 优先按「说话人：“台词”」拆（引号可省）；拆不出说话人时，整段作为正文，避免误切台词里出现的冒号。
 */
function splitSpeech(value: string): [string | undefined, string] {
  const text = stripLineWrap(value)
  const quoted = text.match(QUOTED_SPEECH_RE)
  if (quoted) return [quoted[1].trim(), quoted[2].trim()]
  const said = text.match(SPEAKER_RE)
  if (said && !INLINE_SEP_RE.test(said[1])) return [said[1].trim(), stripLineWrap(said[3])]
  return [undefined, text]
}

/**
 * ⚠️ **页块协议已退役（2026-11-25）**：分镜不再由 LLM 生成，一页 = 剧本的一行，
 * 文本就是那一行原文（见 `services/storyboardSync`）。本文件里
 * `parseStoryboardResponse` / `parsePanelBlock` / `parsePageLevelBlock` / `panelBlockText` /
 * `patchBlockTextAssetLines` / `polishPanelBlock` 这些「画面：／对白：／出场资产：」页块函数
 * **不再有生产调用方**，只为读历史数据而保留；不要再往新代码里接。
 *
 * 解析 LLM 返回的 Markdown 分镜文本为结构化分镜数组。
 *
 * 主格式为「页头 Markdown、格内普通文本」格式：
 * 一个 `## 分镜 N · X格` 页块 = 一张漫画图；页内先写普通文本 `第X格` 起一格，
 * 再从下一行起逐行写 `字段名：内容`；同时兼容旧格式的 Markdown 格标题和列表字段。
 * 同时向下兼容四种历史形态：
 * 1. v4 页块：`【第X格】` 起格 + `「字段名」：内容` 字段行；
 * 2. v3 页块：`①【镜头】画面` + `说话人：【台词】` / `旁白：【文字】`（正文【】可带可不带，解析时剥掉）；
 * 3. 旧字段行：`- 属性名：内容`（画面/内容、镜头、对白、旁白、绘画提示词、出场资产）；
 * 4. v2 行内分格：`近景｜画面｜台词 ‖ 中景｜画面`；无页头的纯结构文本（① / 【】/ 「」/ ‖ / ｜/ ###）自动开页。
 *
 * @param content LLM 返回的原始 Markdown 文本
 * @param assets 项目资产库，用于解析出场资产绑定
 * @param chapterId 当前章节 ID，用于资产默认视觉状态推断
 * @param chapterOrders 章节顺序表（章节 ID → 序号）
 * @param variantCodes 本章资产状态编号表（`buildVariantCodeMap`），用于解析「出场资产」的编号前缀；
 *   缺省时退化为纯名字匹配（存量模板、编辑器解析路径、旧数据）
 * @returns 解析后的分镜数组；无有效分镜时抛错。每页同时带上 `blockText`（该页的原始行，
 *   去掉页头行）—— 编辑器显示与保存的原文，不再由格结构反拼。
 */
export function parseStoryboardResponse(content: string, assets: LongProjectAsset[], chapterId: string, chapterOrders: Record<string, number>, variantCodes?: Map<string, VariantCodeEntry>): LongProjectStoryboardPanel[] {
  const panels: LongProjectStoryboardPanel[] = []
  let current: LongProjectStoryboardPanel | undefined
  /** 当前页的分格列表（页块格式） */
  let cells: LongProjectStoryboardCell[] = []
  /** 无格结构时的对白/旁白（旧字段行） */
  const looseDialogue: string[] = []
  const looseNarration: string[] = []
  /** 页级台词/旁白的有序清单（保住「旁白 → 对白 → 旁白」的交错顺序，供气泡排序） */
  const speech: LongProjectStoryboardSpeech[] = []
  /** 上一个成功匹配的字段名，用于旧格式续行拼接（assets = 「出场资产：」后逐行列资产） */
  let lastField: 'content' | 'dialogue' | 'narration' | 'imagePrompt' | 'assets' | null = null
  /** 页头标签（`## 分镜 1 · 双格` → 「双格」/ `## 分镜 25 · 撕下外皮` → 「撕下外皮」） */
  let pendingLabel: string | undefined
  /** 是否处于说明书块内（命中 `PAGE_META_FIELD_KEYS` 后整段跳过，直到下个字段/页头） */
  let metaSkip = false
  /** 说明书「剧情内容」正文：本页没有「画面」字段时作为兜底画面 */
  let metaContent = ''
  /** 空的「剧情内容：」后面紧跟的那一行（跨行写法）要收进 metaContent */
  let metaCapture: string | null = null
  /** 最近写入的格字段（v4 模型换行续写时并回同一字段） */
  let lastCellKey: CellTextField | 'dialogue' | 'narration' | null = null

  const lastCell = () => cells[cells.length - 1]

  const startPage = () => {
    current = { id: uuidv4(), order: panels.length + 1, content: '', assetBindings: [] }
    cells = []
    pendingLabel = undefined
    metaSkip = false
    metaContent = ''
    metaCapture = null
    looseDialogue.length = 0
    looseNarration.length = 0
    speech.length = 0
    lastField = null
    lastCellKey = null
  }

  /** 收尾当前页：把格汇总回页级字段，保证既有消费方（生图推导 / 概览 / 资产计数）无需改动。 */
  const flush = () => {
    if (!current) return
    const label = pendingLabel?.trim()
    if (label) {
      // 结构名（旧协议）归 cellLabel；其余一律当页标题（新页级协议）
      if (STRUCTURE_LABEL_RE.test(label)) current.cellLabel = label
      else current.title = label
    }
    if (cells.length) {
      current.cells = cells.map((cell) => ({ ...cell }))
      if (!current.cellLabel) current.cellLabel = cellCountLabel(cells.length)
      const summary = summarizeCells(cells)
      if (summary.content) current.content = summary.content
      if (summary.shot) current.shot = summary.shot
      if (summary.dialogue) current.dialogue = summary.dialogue
      if (summary.narration) current.narration = summary.narration
      // 格级出场资产 → 页级绑定（同资产取首个格的声明）；格级有声明时优先于旧字段行的页级赋值
      const cellBindings = summarizeCellBindings(cells)
      if (cellBindings.length) current.assetBindings = cellBindings
    }
    if (looseDialogue.length) current.dialogue = [current.dialogue, ...looseDialogue].filter(Boolean).join('\n')
    if (looseNarration.length) current.narration = [current.narration, ...looseNarration].filter(Boolean).join('\n')
    if (speech.length) current.speech = speech.map((item) => ({ ...item }))
    // 没有「画面」字段时用说明书里的「剧情内容」兜底（外部粘贴格式常常只写剧情内容）
    if (!current.content?.trim() && metaContent) current.content = metaContent
    if (current.content?.trim() || cells.length) panels.push(current)
    current = undefined
    cells = []
    pendingLabel = undefined
    metaSkip = false
    metaContent = ''
    metaCapture = null
    looseDialogue.length = 0
    looseNarration.length = 0
    speech.length = 0
    lastField = null
    lastCellKey = null
  }

  /** 写入画面：有格进当前格，无格退化为页面级 content（append 用于旧格式续行）。 */
  const pushContent = (value: string, append = false) => {
    const cell = lastCell()
    if (cell) { cell.content = append ? cell.content + value : value; lastCellKey = 'content' }
    else if (current) current.content = append ? current.content + value : value
    lastField = 'content'
  }

  /** 写入格字段（v4「字段名」：内容）；无格时画面退化为页级内容，其余字段无处可放则丢弃。 */
  const pushCellField = (key: CellTextField, value: string) => {
    const cell = lastCell()
    if (!cell) { if (key === 'content') pushContent(value); return }
    cell[key] = value
    lastCellKey = key
    lastField = null
  }

  /** 写入台词：有格进当前格（带说话人），无格退化为页面级对白；正文首尾【】在此剥掉。 */
  const pushDialogue = (speaker: string | undefined, delivery: '心声' | '画外' | undefined, text: string) => {
    const cell = lastCell()
    const body = stripLineWrap(text)
    if (cell) { cell.speaker = speaker; cell.delivery = delivery; cell.dialogue = body; lastCellKey = 'dialogue' }
    else {
      looseDialogue.push(`${speaker ?? ''}${delivery ? `（${delivery}）` : ''}${speaker ? '：' : ''}${body}`)
      // 页级：同步落一份有序条目，供画面描述层排气泡（分桶会丢交错顺序）
      speech.push({ kind: delivery ?? '对白', speaker, text: body })
    }
    lastField = 'dialogue'
  }

  /** 写入 v4 台词值（`说话人：“台词”`）：自动拆出说话人与 delivery。 */
  const pushSpeech = (delivery: '心声' | '画外' | undefined, value: string) => {
    const [speaker, body] = splitSpeech(value)
    pushDialogue(speaker, delivery, body)
  }

  /** 写入格级出场资产（v4「出场资产」字段，值 `资产名（状态名）、…`）：同资产去重取首个声明；无格结构退化为页级合并。 */
  const pushCellAssets = (value: string) => {
    const bindings = bindingsFromValue(value, assets, chapterId, chapterOrders, variantCodes)
    const cell = lastCell()
    if (cell) { cell.assetBindings = mergeCellBindings(cell.assetBindings, bindings); lastCellKey = null }
    else if (current) current.assetBindings = mergeCellBindings(current.assetBindings, bindings)
    lastField = null
  }

  /** 写入无人称旁白；正文首尾【】在此剥掉。 */
  const pushNarration = (text: string) => {
    const cell = lastCell()
    const body = stripLineWrap(text)
    if (cell) { cell.narration = body; lastCellKey = 'narration' }
    else {
      looseNarration.push(body)
      speech.push({ kind: '旁白', text: body })
    }
    lastField = 'narration'
  }

  /** 一格正文：`【镜头】画面` 拆出镜头，其余整段作为画面。 */
  const fillCell = (cell: LongProjectStoryboardCell, text: string) => {
    const bracket = text.match(BRACKET_RE)
    if (bracket && !BRACKET_FIELD_KEYS.has(bracket[1].trim())) {
      cell.shot = bracket[1].trim()
      cell.content = bracket[2].trim()
    } else {
      cell.content = text.trim()
    }
  }

  /** 起一格并置为当前格。 */
  const pushCell = (cell: LongProjectStoryboardCell) => { cells.push(cell); lastField = null; lastCellKey = null }

  const allLines = content.replace(/\r/g, '').split('\n')
  /**
   * 结构解析用行：外部 AI 常把标题与字段名加粗（`## **分镜 1**`、`- **画面**：…`），
   * 先剥掉强调标记再匹配协议；`blockText` 仍按 allLines 原文保存，一个字不改。
   */
  const parseLines = allLines.map((line) => stripMarkdownEmphasis(line.trim()))
  /** 当前处理到的行下标（切出本页原文时用作终止行）。 */
  let lineCursor = 0
  /** 当前页首行下标：页头行的下一行；无页头自动开页时为结构行本身。 */
  let pageStartLine = 0

  /**
   * 把本页的**原始行**存为 `blockText` —— 文本的事实来源，编辑框显示与保存都走它，
   * 不再按字段顺序重排回固定格式。空行、字段顺序、模型的自定义写法全部原样保留。
   */
  const assignBlockText = () => {
    if (!current) return
    const raw = allLines.slice(pageStartLine, lineCursor).join('\n').trim()
    if (raw) current.blockText = raw
  }

  for (lineCursor = 0; lineCursor < allLines.length; lineCursor += 1) {
    const line = parseLines[lineCursor]
    if (!line) continue

    if (PAGE_HEADER_RE.test(line)) {
      assignBlockText(); flush(); startPage()
      pageStartLine = lineCursor + 1
      pendingLabel = line.match(PAGE_LABEL_RE)?.[1] ?? line.match(PIPE_PAGE_LABEL_RE)?.[1]
      continue
    }
    // 无页头但结构明确（① / 【】/ 「」/ ‖ / ｜）→ 自动开页，兼容外部纯文本导入
    if (!current) {
      if (!STRUCTURAL_RE.test(line)) continue
      startPage()
      pageStartLine = lineCursor
    }

    // 说明书块：命中元信息字段后整段跳过（含嵌套子行），直到下个页头／格标题／协议字段
    const probe = line.match(FIELD_RE) ?? line.match(PLAIN_FIELD_RE)
    const probeKey = probe ? FIELD_ALIASES[probe[1].trim()] ?? probe[1].trim() : ''
    if (metaSkip) {
      const breaksOut = Boolean(probeKey) && (KNOWN_FIELD_KEYS.has(probeKey) || PAGE_META_FIELD_KEYS.has(probeKey))
      const structural = MD_CELL_TITLE_RE.test(line) || PLAIN_CELL_TITLE_RE.test(line) || CELL_TITLE_RE.test(line)
      if (!breaksOut && !structural) {
        // 说明书续行：紧跟在空的「剧情内容：」后面那一行，留作「画面」兜底（外部文本常这么写）
        if (metaCapture && !metaContent) metaContent = line
        continue
      }
      metaSkip = false
      metaCapture = null
    }

    // 0) 格标题：新格式为普通文本 `第1格`，同时兼容历史 `### 第1格`
    const mdCellTitle = line.match(MD_CELL_TITLE_RE)
    if (mdCellTitle) {
      pushCell({ content: mdCellTitle[2].trim() })
      continue
    }

    const plainCellTitle = line.match(PLAIN_CELL_TITLE_RE)
    if (plainCellTitle) {
      pushCell({ content: plainCellTitle[2].trim() })
      continue
    }

    // 1) v4 格标题行 `【第1格】`（历史兼容，可同行续写内容）
    const cellTitle = line.match(CELL_TITLE_RE)
    if (cellTitle) {
      pushCell({ content: cellTitle[2].trim() })
      continue
    }

    // 2) 字段行：新格式 `画面：…`，同时兼容旧格式 `- 画面：…`
    const field = probe
    if (field) {
      const key = probeKey
      const value = field[2].trim()
      // 说明书字段：只留在 blockText，不进结构化字段（否则会被当成「说话人：台词」）
      if (PAGE_META_FIELD_KEYS.has(field[1].trim())) {
        const metaKey = field[1].trim()
        // 「剧情内容」是这页的叙事正文：没有「画面」时拿它兜底，总比整页解析失败强
        const isContentMeta = metaKey === '剧情内容' || metaKey === '本页剧情内容'
        if (isContentMeta && value && !metaContent) metaContent = value
        metaCapture = isContentMeta && !value ? metaKey : null
        metaSkip = true
        lastField = null
        lastCellKey = null
        continue
      }
      if (!KNOWN_FIELD_KEYS.has(key) && !line.match(FIELD_RE)) {
        // 普通文本中的「说话人：台词」等非字段行交给后面的台词解析。
      } else {
      // 字段行在格内（`### 第X格` / `【第X格】` 之后）走 v5/v4 语义：镜头=运镜、台词拆说话人、出场资产进格；
      // 无格（页级）保持旧字段行语义：镜头=景别、出场资产页级绑定；台词一律拆说话人。
      const cell = lastCell()
      if (key === '画面' || key === '内容') pushContent(value)
      else if (key === '景别') { if (cell) { cell.shot = value; lastCellKey = 'shot' } else if (current) current.shot = value; lastField = null }
      else if (key === '镜头') { if (cell) pushCellField('camera', value); else if (current) { current.shot = value; lastField = null } }
      else if (key === '运镜') pushCellField('camera', value)
      else if (key === '对白' || key === '台词') pushSpeech(undefined, value)
      else if (key === '心声' || key === '独白') pushSpeech('心声', value)
      else if (key === '画外') pushSpeech('画外', value)
      else if (key === '旁白') pushNarration(value)
      else if (key === '格数建议') {
        const hint = Number.parseInt(value, 10)
        if (current && Number.isFinite(hint) && hint > 0) current.cellCountHint = Math.min(8, hint)
        lastField = null
      }
      else if (key === '人物' || key === '出场角色') pushCellField('cast', value)
      else if (key === '动作') pushCellField('action', value)
      else if (key === '表情') pushCellField('expression', value)
      else if (key === '音效') pushCellField('sfx', value)
      else if (key === '光效') pushCellField('lighting', value)
      else if (key === '备注') pushCellField('note', value)
      else if (key === '绘画提示词') { if (current) current.imagePrompt = value; lastField = 'imagePrompt' }
      else if (key === '出场资产') {
        if (cell) { pushCellAssets(value); lastField = null }
        else if (current) {
          current.assetBindings = mergeBindingsByIdentity([...(current.assetBindings ?? []), ...bindingsFromValue(value, assets, chapterId, chapterOrders, variantCodes)])
          // 允许「出场资产：」后面逐行列资产（外部 AI 常见写法），交给续行分支继续累加
          lastField = 'assets'
        }
      }
      else lastField = null
        continue
      }
    }

    // 3) 格行 `①【近景】画面`
    if (CELL_MARK_RE.test(line)) {
      const cell: LongProjectStoryboardCell = { content: '' }
      fillCell(cell, line.replace(CELL_MARK_RE, ''))
      pushCell(cell)
      continue
    }

    // 4) v4 字段行 `「景别」：内容`
    const labeled = line.match(LABEL_FIELD_RE)
    if (labeled) {
      const label = labeled[1].trim()
      const value = labeled[2].trim()
      if (label === '旁白') { pushNarration(value); continue }
      if (label in SPEECH_LABELS) { pushSpeech(SPEECH_LABELS[label], value); continue }
      if (label === '出场资产') { pushCellAssets(value); continue }
      const key = CELL_FIELD_KEYS[label]
      if (key) { pushCellField(key, value); continue }
      // 协议外的自定义字段：并入本格画面（保留字段名，避免丢信息）
      const cell = lastCell()
      if (cell) { cell.content = cell.content ? `${cell.content}\n${label}：${value}` : `${label}：${value}`; lastCellKey = 'content' }
      else pushContent(value)
      continue
    }

    // 3) v2 行内分格 `近景｜画面｜台词 ‖ …`（说话人行优先，避免带 ｜ 的台词被误拆）
    if (INLINE_SEP_RE.test(line) && !line.startsWith('【') && !looksLikeSpeakerLine(line)) {
      for (const segment of line.split('‖')) {
        const trimmed = segment.trim()
        if (!trimmed) continue
        const parts = trimmed.split(/[｜|]/).map((part) => part.trim())
        const cell: LongProjectStoryboardCell = { content: '' }
        if (parts.length >= 2) {
          cell.shot = parts[0] || undefined
          cell.content = parts[1] || ''
          const tail = parts.slice(2).join('｜')
          if (tail) {
            const said = tail.match(SPEAKER_RE)
            if (said) { cell.speaker = said[1].trim(); cell.delivery = (said[2] as '心声' | '画外') || undefined; cell.dialogue = stripLineWrap(said[3]) }
            else if (NARRATION_RE.test(tail)) cell.narration = stripLineWrap(tail.replace(NARRATION_RE, '$1'))
            else cell.content = [cell.content, tail].filter(Boolean).join('｜')
          }
        } else {
          fillCell(cell, trimmed)
        }
        pushCell(cell)
      }
      continue
    }

    // 6) 方括号行（无格标记）：按字段名或镜头类型分流
    const bracket = line.match(BRACKET_RE)
    if (bracket) {
      const name = bracket[1].trim()
      const rest = bracket[2].trim()
      if (name === '镜头') pushCell({ content: '', shot: rest })
      else if (name === '画面' || name === '内容') pushContent(rest)
      else if (name === '对白' || name === '台词') pushDialogue(undefined, undefined, rest)
      else if (name === '旁白') pushNarration(rest)
      else pushCell({ content: rest, shot: name })
      continue
    }

    // 7) 旁白行 `旁白：文字`
    const narration = line.match(NARRATION_RE)
    if (narration) { pushNarration(narration[1].trim()); continue }

    // 8) 说话人行 `说话人：台词`（归属其上最近的格）
    const said = line.match(SPEAKER_RE)
    if (said && cells.length) {
      const cell = lastCell()!
      cell.speaker = said[1].trim()
      cell.delivery = (said[2] as '心声' | '画外') || undefined
      cell.dialogue = stripLineWrap(said[3])
      lastField = 'dialogue'
      continue
    }

    // 9) 续行：并回上一个字段（v4 格字段优先，其次旧格式页级字段，最后并入最近一格的画面）
    // 「出场资产：」后面逐行列资产：每行按一条声明累加，不要并进画面
    if (lastField === 'assets' && !cells.length && current) {
      current.assetBindings = mergeBindingsByIdentity([...(current.assetBindings ?? []), ...bindingsFromValue(line, assets, chapterId, chapterOrders, variantCodes)])
      continue
    }
    const cell = lastCell()
    if (cell && lastCellKey) {
      cell[lastCellKey] = `${cell[lastCellKey] ?? ''}${line}`
      continue
    }
    if (lastField && !cells.length && current) {
      const key = lastField as 'content' | 'dialogue' | 'narration' | 'imagePrompt'
      if (key === 'content') current.content += line
      else current[key] = (current[key] ?? '') + line
      continue
    }
    if (cell) cell.content += line
    else pushContent(line, true)
  }

  assignBlockText()
  flush()
  if (!panels.length) throw new Error('模型返回中未找到分镜，请检查分镜模板的输出格式。')
  return panels
}

/**
 * 格列表 → 页级字段汇总：画面换行相连、镜头去重斜杠相连、台词与旁白按格序换行拼接。
 * 生图推导 / 列表概览 / 资产计数等既有消费方只读页级字段，多格页因此无需改造。
 */
export function summarizeCells(cells: LongProjectStoryboardCell[]): Pick<LongProjectStoryboardPanel, 'content' | 'shot' | 'dialogue' | 'narration'> {
  const content = cells.map((cell) => cell.content.trim()).filter(Boolean).join('\n')
  const shots = [...new Set(cells.map((cell) => cell.shot?.trim()).filter(Boolean) as string[])]
  const dialogues = cells
    .filter((cell) => cell.dialogue?.trim())
    .map((cell) => dialogueLine(cell))
  const narrations = cells.map((cell) => cell.narration?.trim()).filter(Boolean) as string[]
  return {
    content,
    shot: shots.length ? shots.join('/') : undefined,
    dialogue: dialogues.length ? dialogues.join('\n') : undefined,
    narration: narrations.length ? narrations.join('\n') : undefined,
  }
}

/** 格数标签表：1~4 格用中文，超出按「N 格」。 */
const CELL_COUNT_LABELS = ['', '单格', '双格', '三格', '四格']

/** 格数 → 中文标签（页头「· 双格」缺失时的兜底推导）。 */
export function cellCountLabel(count: number): string {
  return CELL_COUNT_LABELS[count] ?? `${count} 格`
}

/** 页头格数标签：优先用解析出的原文（如「双格」）；页级协议无格时回落「格数建议」。 */
export function resolvePanelCellLabel(panel: LongProjectStoryboardPanel): string {
  const declared = panel.cellLabel?.trim()
  if (declared) return declared
  if (panel.cells?.length) return cellCountLabel(panel.cells.length)
  // 页级协议不产 cells：没给建议格数就留空（不要回落成「单格」，那是误导）
  return panel.cellCountHint ? cellCountLabel(panel.cellCountHint) : ''
}

/**
 * 台词行文本（页级汇总用）：`说话人（心声）：台词`；无说话人时只输出台词。
 * 页级字段保持裸文本（不带【】/引号），避免污染下一环节的画面描述提示词。
 */
function dialogueLine(cell: LongProjectStoryboardCell): string {
  const speaker = cell.speaker?.trim() ?? ''
  const delivery = cell.delivery ? `（${cell.delivery}）` : ''
  return `${speaker}${delivery}${speaker ? '：' : ''}${cell.dialogue?.trim() ?? ''}`
}

/** 台词字段名：按 delivery 选「台词 / 心声 / 画外」。 */
function speechLabel(delivery: LongProjectStoryboardCell['delivery']): string {
  if (delivery === '心声') return '心声'
  if (delivery === '画外') return '画外'
  return '台词'
}

/** 台词值（v4）：`说话人：“台词”`；无说话人时只输出带引号的正文。 */
function speechValue(cell: LongProjectStoryboardCell): string {
  const text = cell.dialogue?.trim() ?? ''
  const body = `“${text}”`
  const speaker = cell.speaker?.trim()
  return speaker ? `${speaker}：${body}` : body
}

/** 台词行 → 格内字段（说话人 / 方式 / 台词）；正文首尾【】剥掉入库。 */
function fillDialogueFromLine(cell: LongProjectStoryboardCell, line: string) {
  const said = line.match(SPEAKER_RE)
  if (said) {
    cell.speaker = said[1].trim()
    cell.delivery = (said[2] as '心声' | '画外') || undefined
    cell.dialogue = stripLineWrap(said[3])
  } else {
    cell.dialogue = stripLineWrap(line)
  }
}

/**
 * 旧数据（无 cells）→ 格列表：页级画面 / 镜头落进首格，页级对白与旁白按行拆回格内。
 * 新数据直接返回 cells，保证旧分镜 run 打开编辑器时不丢内容。
 */
function panelToCells(panel: LongProjectStoryboardPanel): LongProjectStoryboardCell[] {
  if (panel.cells?.length) return panel.cells
  const cells: LongProjectStoryboardCell[] = [{ shot: panel.shot, content: panel.content ?? '' }]
  const splitLines = (value?: string) => (value ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
  for (const line of splitLines(panel.dialogue)) {
    if (cells[cells.length - 1].dialogue) cells.push({ content: '' })
    fillDialogueFromLine(cells[cells.length - 1], line)
  }
  for (const line of splitLines(panel.narration)) {
    if (cells[cells.length - 1].narration) cells.push({ content: '' })
    cells[cells.length - 1].narration = line
  }
  return cells
}

/** 文本按行拆成非空行（保留原顺序）。 */
function splitTextLines(value?: string): string[] {
  return (value ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
}

/** 页级行 `说话人（画外）：台词` → 有序台词条目。 */
function parseSpeechLine(line: string): LongProjectStoryboardSpeech {
  const said = line.match(SPEAKER_RE)
  if (said) return { kind: (said[2] as '心声' | '画外') ?? '对白', speaker: said[1].trim(), text: stripLineWrap(said[3]) }
  return { kind: '对白', text: stripLineWrap(line) }
}

/**
 * 页级协议的一页 → 页块文本（无「第X格」，只有页级字段）。
 *
 * 说明书字段（剧情目的…）不属于 `panel` 字段，只存在于 `blockText`；
 * 这条路径只在 `blockText` 缺失时兜底生一份草稿，所以不复制说明书。
 */
function serializePageLevelBlock(panel: LongProjectStoryboardPanel): string {
  const lines: string[] = []
  const push = (label: string, value?: string) => {
    const text = (value ?? '').trim()
    if (text) lines.push(`${label}：${text}`)
  }
  push('画面', panel.content)
  const speech: LongProjectStoryboardSpeech[] = panel.speech?.length
    ? panel.speech
    : [
        ...splitTextLines(panel.dialogue).map(parseSpeechLine),
        ...splitTextLines(panel.narration).map((text) => ({ kind: '旁白' as const, text })),
      ]
  for (const item of speech) {
    const body = item.text.trim()
    if (!body) continue
    if (item.kind === '旁白') push('旁白', body)
    else push(item.kind, `${item.speaker?.trim() ? `${item.speaker.trim()}：` : ''}“${body}”`)
  }
  push('出场资产', serializeBindings(panel.assetBindings ?? []))
  if (panel.cellCountHint) push('格数建议', String(panel.cellCountHint))
  return lines.join('\n')
}

/**
 * 一页 → 页块文本：只有页头使用 Markdown；格标题和字段使用普通文本。
 * 与 LLM 输出、可复制格式完全一致，可在单一输入框里直接编辑；空字段整行省略。
 *
 * 页级协议（无 cells）走 `serializePageLevelBlock`：不能再造出「第1格」，
 * 否则用户一编辑保存，页级分镜就被折回旧的多格结构。
 */
export function serializePanelBlock(panel: LongProjectStoryboardPanel): string {
  if (!panel.cells?.length) return serializePageLevelBlock(panel)
  const cells = panelToCells(panel)
  // 完全空白的新页不给任何格块，避免出现空的格标题
  if (!cells.some((cell) => cellHasContent(cell))) return ''
  const lines: string[] = []
  cells.forEach((cell, index) => {
    lines.push(`第${index + 1}格`)
    const push = (label: string, value?: string) => {
      const text = (value ?? '').trim()
      if (text) lines.push(`${label}：${text}`)
    }
    push('景别', cell.shot)
    push('镜头', cell.camera)
    push('画面', cell.content)
    push('人物', cell.cast)
    if (cell.assetBindings?.length) push('出场资产', serializeBindings(cell.assetBindings))
    push('动作', cell.action)
    push('表情', cell.expression)
    if (cell.dialogue?.trim()) push(speechLabel(cell.delivery), speechValue(cell))
    push('旁白', cell.narration)
    push('音效', cell.sfx)
    push('光效', cell.lighting)
    push('备注', cell.note)
  })
  return lines.join('\n')
}

/** 格内是否有任何内容（序列化时用于跳过整块空白页）。 */
function cellHasContent(cell: LongProjectStoryboardCell): boolean {
  return [
    cell.shot, cell.camera, cell.content, cell.cast, cell.action,
    cell.expression, cell.dialogue, cell.narration, cell.sfx, cell.lighting, cell.note,
  ].some((value) => Boolean(value?.trim())) || (cell.assetBindings?.length ?? 0) > 0
}

/** 三种格标题写法（普通文本 / Markdown / 【】）合并成一条判定，供原文切块用。 */
const ANY_CELL_TITLE_RE = /^(?:#{1,6}\s*)?(?:【\s*)?第\s*[0-9一二三四五六七八九十]+\s*格/
/** 「出场资产」字段行（可带 `- ` 前缀）：绑定在文本里的载体行。 */
const BLOCK_ASSET_LINE_RE = /^\s*(?:[-*]\s*)?出场资产\s*[：:]/

/**
 * 页块**原文**：编辑框显示与保存的唯一文本来源。
 *
 * 有 `blockText`（用户编辑过）就是他的原文，一字不改；没有（模型刚生成的页）才按格结构拼一份
 * 初始草稿。拼接结果仍会过一遍 `patchBlockTextAssetLines`，让刚生成的页也能显示出「出场资产」行。
 */
export function panelBlockText(panel: LongProjectStoryboardPanel): string {
  return patchBlockTextAssetLines(panel.blockText ?? serializePanelBlock(panel), panel)
}

/**
 * 定点重写原文里的「出场资产：」行，使其与绑定数据一致 —— 这是原文唯一会被程序改动的地方。
 *
 * 为什么必须做：那一行是绑定的**文本载体**（打开→保存会把文本重新解析回绑定），
 * 若手选状态 / 自动扫描改了绑定却不回写这一行，再次编辑保存时状态就会丢。
 *
 * 只替换该行的值，或在块尾补一行 / 删掉多余行；**其余文本一字不动**（字段顺序、自定义字段、
 * 空行、用户自己的写法全部保留）。文本格数与 `cells` 对不上时（被手工改坏）整体跳过，
 * 宁可不回写也不误删用户内容。
 *
 * 回写一律输出 `资产名（状态名）` 的**无编号**写法：编号（A1/B1…）是生成/导入提示词里的传输层
 * 协议，解析时已消费成绑定；分镜内容编辑框里不需要再看编号（2026-09-22 用户定稿，曾试过保留后回退）。
 */
export function patchBlockTextAssetLines(text: string, panel: LongProjectStoryboardPanel): string {
  if (!text.trim()) return text
  const lines = text.replace(/\r/g, '').split('\n')
  const cells = panel.cells ?? []
  const titleIndexes = lines.reduce<number[]>((acc, line, index) => {
    if (ANY_CELL_TITLE_RE.test(line.trim())) acc.push(index)
    return acc
  }, [])

  /** 每块：[起行, 止行) + 该块的绑定（无格标题时整段视为页级声明） */
  const blocks: Array<{ start: number; end: number; bindings: LongProjectStoryboardAssetBinding[] }> = []
  if (titleIndexes.length) {
    if (titleIndexes.length !== cells.length) return text
    titleIndexes.forEach((start, index) => {
      blocks.push({ start, end: titleIndexes[index + 1] ?? lines.length, bindings: cells[index].assetBindings ?? [] })
    })
  } else {
    blocks.push({ start: 0, end: lines.length, bindings: panel.assetBindings ?? [] })
  }

  // 从后往前改，避免前面的增删影响后面记录的起止行
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const { start, end, bindings } = blocks[index]
    const value = serializeBindings(bindings)
    const hit = lines.findIndex((line, i) => i >= start && i < end && BLOCK_ASSET_LINE_RE.test(line))
    if (hit >= 0) {
      if (value) lines[hit] = `出场资产：${value}`
      else lines.splice(hit, 1)
      continue
    }
    if (!value) continue
    let at = end
    while (at > start + 1 && !lines[at - 1].trim()) at -= 1
    lines.splice(at, 0, `出场资产：${value}`)
  }
  return lines.join('\n')
}

/**
 * 格列表 → 画面描述环节可读的多字段文本（每格一段）。
 *
 * 台词类字段（台词 / 心声 / 画外 / 旁白）**同样进入这里**：画面描述层要按声明的说话方式
 * 决定气泡的形态与气尾指向、按旁白内容排旁白框，读者才能在图上读到「谁在说什么」。
 */
export function formatCellsForPrompt(cells: LongProjectStoryboardCell[]): string {
  return cells.map((cell, index) => {
    const lines = [`第${index + 1}格`]
    const push = (label: string, value?: string) => {
      const text = (value ?? '').trim()
      if (text) lines.push(`${label}：${text}`)
    }
    push('景别', cell.shot)
    push('镜头', cell.camera)
    push('画面', cell.content)
    push('人物', cell.cast)
    // 各格出场资产（含状态）：画面描述模型据此区分同资产在不同格的视觉状态
    push('出场资产', serializeBindings(cell.assetBindings ?? []))
    push('动作', cell.action)
    push('表情', cell.expression)
    push('音效', cell.sfx)
    push('光效', cell.lighting)
    push('备注', cell.note)
    // 文字层：标签取 delivery（缺省 = 台词）；无人称旁白单独一行
    const dialogue = cell.dialogue?.trim()
    if (dialogue) {
      const speaker = cell.speaker?.trim() ?? ''
      push(cell.delivery ?? '台词', `${speaker}${speaker ? '：' : ''}${dialogue}`)
    }
    push('旁白', cell.narration)
    return lines.join('\n')
  }).join('\n')
}

/**
 * 文本里是否声明了格结构：格标题（`第1格` / `### 第1格` / `【第1格】`）或格行标记（`①` / `1.` / `1、`）。
 *
 * 这是「格级文本」与「页级文本」的分水岭：命中则走 cells 路径，否则按页级协议处理。
 */
function hasCellStructure(text: string): boolean {
  return text.split('\n').some((line) => {
    // 外部 AI 可能把格标题加粗（`### **第1格**`），剥掉强调标记再判定
    const trimmed = stripMarkdownEmphasis(line.trim())
    return MD_CELL_TITLE_RE.test(trimmed) || PLAIN_CELL_TITLE_RE.test(trimmed) || CELL_TITLE_RE.test(trimmed) || CELL_MARK_RE.test(trimmed)
  })
}

/**
 * 页块文本 → 格列表：复用 LLM 输出的同一套解析规则（页头 + 格行 + 台词行）。
 *
 * 没有格结构时返回空数组——那是**页级协议**的文本，不该被折叠成一个假格；
 * 调用方改用 `parsePageLevelBlock` 取页级字段。
 */
export function parsePanelBlock(text: string): LongProjectStoryboardCell[] {
  const trimmed = text.trim()
  if (!trimmed || !hasCellStructure(trimmed)) return []
  try {
    return parseStoryboardResponse(`## 分镜 1\n${trimmed}`, [], '', {}).flatMap((panel) => panel.cells ?? [])
  } catch {
    // 有格结构却解析失败：宁可整段当一格，也不要把用户刚编辑的内容丢掉
    return [{ content: trimmed }]
  }
}

/**
 * 页级页块文本 → 页级字段（编辑保存用）：画面 / 旁白 / 对白 / 画外 / 心声 / 出场资产 / 格数建议，
 * 说明书字段（剧情目的…）已留在 `blockText`。
 *
 * 返回 `null` 的情形：空文本、文本里其实写了格标题（交给 `parsePanelBlock`）、
 * 或解析不出有效页块（至少要有「画面」）。调用方拿到 `null` 时应保留原有字段，只更新原文。
 */
export function parsePageLevelBlock(
  text: string,
  assets: LongProjectAsset[],
  chapterId: string,
  chapterOrders: Record<string, number>,
  variantCodes?: Map<string, VariantCodeEntry>,
): LongProjectStoryboardPanel | null {
  const trimmed = text.trim()
  if (!trimmed || hasCellStructure(trimmed)) return null
  try {
    const [panel] = parseStoryboardResponse(`## 分镜 1\n${trimmed}`, assets, chapterId, chapterOrders, variantCodes)
    return panel ?? null
  } catch {
    return null
  }
}

/**
 * 生成分镜：剧本为主输入，本章资产（状态级绑定依据）+ 原文分析与章节原文为辅。
 * prompt 为 PromptRunBar 组装好的最终提示词（优先）；未提供时用 template + 输入现场组装（注入本章资产清单）。
 * chapterAssets 注入 {{本章资产}} 变量（模板没写该变量时自动退化）；assets 用于解析格级/页级「出场资产」声明的绑定回填；
 * chapterAssets 同时用于生成状态编号表，渲染清单与解析编号共用同一份（`buildVariantCodeMap`）。
 */
export async function generateStoryboard(options: { model: ModelConfig; template?: PromptTemplate; scriptContent: string; analysis?: string; chapterContent?: string; assets?: LongProjectAsset[]; chapterAssets?: ChapterAssetContext[]; chapterId: string; chapterOrders: Record<string, number>; prompt?: string }) {
  const prompt = options.prompt ?? buildStoryboardPrompt(options.template?.content ?? '', options.scriptContent, options.analysis, options.chapterContent, options.chapterAssets)
  const result = await llmService.call({ modelConfig: options.model, userMessage: prompt })
  if (!result.success || !result.content) throw new Error(result.error || '模型没有返回内容')
  return { rawResponse: result.content, panels: parseStoryboardResponse(result.content, options.assets ?? [], options.chapterId, options.chapterOrders, options.chapterAssets?.length ? buildVariantCodeMap(options.chapterAssets) : undefined) }
}

/**
 * 单页分镜「AI 优化」提示词：只做格式与信息完整度校正（补画面、理清台词类、校正资产与格数建议），
 * 不改动剧情事实与台词文字。输出仍走分镜输出协议：
 * 页级文本（没有格标题）输出页级字段，旧的多格文本仍按格级字段校正。
 */
export function buildPanelPolishPrompt(blockText: string, scriptContext?: string): string {
  return hasCellStructure(blockText) ? buildCellPolishPrompt(blockText, scriptContext) : buildPageLevelPolishPrompt(blockText, scriptContext)
}

/** 旧数据（含「第X格」）的格级校正，保持既有行为。 */
function buildCellPolishPrompt(blockText: string, scriptContext?: string): string {
  return `你是条漫分镜校对员。请对下面这一页分镜做「格式与节奏」的校正，输出优化后的这一页分镜。

【只允许做这些校正】
- 补齐或修正每一格的「景别」（远景 / 中景 / 近景 / 特写 / POV / 过肩 / 仰拍 之一，每格必填）；
- 补齐「人物」（本格画面内出现的角色）、「动作」、「表情」，只写画面上能看到的内容，不得编造；
- 台词类字段补全说话人写法：对白用「台词」、内心独白用「心声」、说话人不在本格画面内用「画外」、
  无人称叙述用「旁白」；写法为 说话人：“台词”，引号用中文引号，说话人不得省略；
- 保持每格标题（第X格）的序号连续；同一格内台词 / 心声 / 画外 / 旁白最多出现一个；
- 单句台词不超过 20 字（单格满版不超过 30 字），超出时拆成多格；一页最多 4 格；
- 一格内混入两条叙事线索时拆格；「画面」补足到 30~80 字。

【必须遵守】
- 剧情、画面事实、台词文字与说话人一律不得改动、增删或润色；不要补写剧本里没有的情节；
- 只输出这一页分镜文本，不要输出其它页；不要解释、不要代码块、不要输出 ## 分镜 N 页头行（每格标题 第X格 必须保留）。

【输出格式】
${outputFormatSpec('storyboard')}

【所属章节漫画剧本（仅供核对本页说话人与剧情，不要据此增删本页内容）】
${scriptContext?.trim() || '（本章尚未生成剧本）'}

【当前这一页分镜】
${blockText.trim()}`
}

/** 页级协议（无「第X格」）的校正：只动页级字段，不引入分格。 */
function buildPageLevelPolishPrompt(blockText: string, scriptContext?: string): string {
  return `你是条漫分镜校对员。请对下面这一页分镜做「格式与信息完整度」的校正，输出修正后的这一页分镜。

【只允许做这些校正】
- 补齐或修正「画面」：写成整页的视觉事实（在哪、什么时候、谁在什么位置朝哪个方向、光从哪来、这一页的视觉重心是什么），60~120 字，一行写完；**不得改成逐格描述**。
- 台词类拆清楚：把 对白 / 画外 / 心声 / 旁白 分到正确的行，补全说话人，正文用中文引号；旁白不带说话人与引号。
- 画外判据：声源不在本页画面内才写画外；死者的虚影、幻觉里的人物只要形体出现在画面内，一律写对白。
- 「出场资产」原样保留编号与状态；原文缺状态时才按上下文补状态名，不得编造清单外的资产或编号。
- 分镜说明书五行（剧情目的 / 剧情范围 / 剧情内容 / 页面容量 / 页面结尾）原样保留；原本缺的可以补一句，已写好的不得改写。

【必须遵守】
- 剧情、画面事实、台词文字与说话人一律不得改动、增删或润色；不要补写剧本里没有的情节。
- 不写「第X格」，不写景别、镜头、人物、动作、表情、音效、光效、备注、分栏、主格、出血、气泡位置。
- 只输出这一页分镜文本，不要输出其它页；不要解释、不要代码块、不要输出 ## 分镜 N 页头行。

【输出格式】
${outputFormatSpec('storyboard')}

【所属章节漫画剧本（仅供核对本页说话人与剧情，不要据此增删本页内容）】
${scriptContext?.trim() || '（本章尚未生成剧本）'}

【当前这一页分镜】
${blockText.trim()}`
}

/** 单页分镜 AI 优化执行：一次 LLM 调用，返回校正后的原文与解析结果。 */
export async function polishPanelBlock(options: { model: ModelConfig; blockText: string; scriptContext?: string }): Promise<{ text: string; cells: LongProjectStoryboardCell[] }> {
  const result = await llmService.call({ modelConfig: options.model, userMessage: buildPanelPolishPrompt(options.blockText, options.scriptContext) })
  if (!result.success || !result.content) throw new Error(result.error || '模型没有返回内容')
  const text = result.content.trim()
  const cells = parsePanelBlock(text)
  // 页级输出没有格标题，cells 为空是正常情形；至少要能解析出一个页块（有「画面」）
  if (!cells.length && !parsePageLevelBlock(text, [], '', {})) throw new Error('模型返回内容无法解析为分镜页块，请重试')
  return { text, cells }
}
