import type {
  LongProjectAsset,
  LongProjectAssetType,
  LongProjectAssetVariant,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '@comic/types'
import { bindingIdentityKey } from './promptAssetService'
import { renderPromptTemplate } from './promptTemplateRegistry'

/**
 * 分镜资产绑定判定（panel-cast 环节）。
 *
 * 🔴 **一段话讲清这个文件在干什么**：资产提取给出「名册」（资产 + 视觉状态），这里拿名册去
 * 问模型「每一镜画面里到底出现了谁、各是哪个状态」，模型回 JSON（编号 + 状态编号 + 原文依据），
 * 本文件负责把编号译回 id、把依据核一遍、把结果落成 `LongProjectStoryboardAssetBinding`。
 *
 * 为什么不让模型在画面描述里顺手写「出场资产：」——那一行会随 `imagePrompt` 进生图正文，
 * 剥离逻辑守不住所有写入路径（人工编辑 / 导入 / 重推），所以绑定必须走**独立通道**。
 *
 * 三条边界：
 * 1. 只认名册编号：名册外的名字一律丢弃（模型编造资产是最大误差源）；
 * 2. evidence 必须能在该镜窗口文本里找到（去掉标点空白后子串匹配），找不到整条丢弃（幻觉）；
 * 3. 本文件是**纯函数**，不读库、不调 LLM、不写库 —— 调用与落库在 UI 层（P2）。
 */

/** 名册里的一条视觉状态：`code` 只用于提示词与解析，`variant` 是落库要用的真身。 */
export interface CastRosterVariant {
  code: string
  variant: LongProjectAssetVariant
}

/** 名册里的一个资产。 */
export interface CastRosterEntry {
  code: string
  asset: LongProjectAsset
  variants: CastRosterVariant[]
}

/** 名册：`text` 直接进提示词的【本章资产】，`entries` 用于把模型输出的编号译回 id。 */
export interface CastRoster {
  text: string
  entries: CastRosterEntry[]
}

const TYPE_PREFIX: Record<LongProjectAssetType, string> = { character: 'A', scene: 'S', prop: 'P' }
const TYPE_LABEL: Record<LongProjectAssetType, string> = { character: '人物', scene: '场景', prop: '道具' }
/** 名册与提示词的遍历顺序：人物 → 场景 → 道具（与资产页签一致）。 */
const TYPE_ORDER: LongProjectAssetType[] = ['character', 'scene', 'prop']

/**
 * 资产库 → 提示词名册。
 *
 * 编号规则：`A1/A2…` 人物、`S1/S2…` 场景、`P1/P2…` 道具；状态编号为 `资产编号-序号`（`A1-2`）。
 * **编号只在一次判定内有效**，不要落库、不要写进任何持久字段 —— 它只是让人和模型说同一个名字。
 */
export function buildCastRoster(assets: LongProjectAsset[]): CastRoster {
  const entries: CastRosterEntry[] = []
  for (const type of TYPE_ORDER) {
    const ofType = assets.filter((asset) => asset.type === type)
    ofType.forEach((asset, index) => {
      const code = `${TYPE_PREFIX[type]}${index + 1}`
      entries.push({
        code,
        asset,
        variants: (asset.variants ?? []).map((variant, variantIndex) => ({
          code: `${code}-${variantIndex + 1}`,
          variant,
        })),
      })
    })
  }
  const text = entries.map((entry) => {
    const states = entry.variants.length
      ? entry.variants
        .map((item) => `${item.code} ${item.variant.name}${item.variant.anchor?.trim() ? `（${item.variant.anchor.trim()}）` : ''}`)
        .join('；')
      : '（无视觉状态，只按资产绑定）'
    return `- ${entry.code} ${entry.asset.name}（${TYPE_LABEL[entry.asset.type]}）｜状态：${states}`
  }).join('\n')
  return { text, entries }
}

/** 一条待判定的分镜：本镜原文 + 前后上下文行（上下文只喂给模型消解代词，不参与 evidence 校验之外的判定）。 */
export interface CastTargetPanel {
  panel: Pick<LongProjectStoryboardPanel, 'id' | 'order' | 'content'>
  before?: string[]
  after?: string[]
}

/** 上下文窗口：前 5 行 / 后 2 行（剧本行短，对话镜只看本行会让「她」「那人」无从消解）。 */
export const CAST_CONTEXT_BEFORE = 5
export const CAST_CONTEXT_AFTER = 2

/** 每批几镜：整章 50 镜一次调用容易被截断 / 漏对象，分批既稳又保住跨批的状态延续。 */
export const CAST_BATCH_SIZE = 15

/**
 * 分镜（按 order 升序）→ 待判定目标列表。纯函数，批量与单镜共用：
 * 单镜只是从结果里挑一条，**上下文仍按全章切**，否则代词消解会退化。
 */
export function buildCastTargets(panels: LongProjectStoryboardPanel[]): CastTargetPanel[] {
  return panels.map((panel, index) => ({
    panel: { id: panel.id, order: panel.order, content: panel.content },
    before: panels.slice(Math.max(0, index - CAST_CONTEXT_BEFORE), index).map((item) => item.content).filter(Boolean),
    after: panels.slice(index + 1, index + 1 + CAST_CONTEXT_AFTER).map((item) => item.content).filter(Boolean),
  }))
}

/** 待判定分镜 → 提示词里的【待判定分镜】段。 */
export function formatCastTargets(targets: CastTargetPanel[]): string {
  return targets.map((target) => {
    const lines = [`## 分镜 ${target.panel.order}`, `本镜：${target.panel.content.trim()}`]
    const before = (target.before ?? []).map((line) => line.trim()).filter(Boolean)
    const after = (target.after ?? []).map((line) => line.trim()).filter(Boolean)
    if (before.length) lines.push(`上文：${before.join(' ／ ')}`)
    if (after.length) lines.push(`下文：${after.join(' ／ ')}`)
    return lines.join('\n')
  }).join('\n\n')
}

/** 绑定 → 「前情绑定」段的一行（沿用 `资产名（状态名）` 写法，与「出场资产」人类可读口径一致）。 */
export function formatCastBindings(bindings: LongProjectStoryboardAssetBinding[]): string {
  return bindings
    .map((binding) => {
      const name = (binding.assetName ?? '').trim()
      const state = (binding.visualVersionName ?? '').trim()
      return name ? (state ? `${name}（${state}）` : name) : ''
    })
    .filter(Boolean)
    .join('、')
}

/**
 * 拼一次判定请求（批量 / 单镜共用：都只是 targets 的长度不同）。
 *
 * 变量与模板同源：模板没写 `{{变量}}` 就不会进最终提示词（`renderPromptTemplate` 负责清掉未注册占位符）。
 */
export function buildPanelCastPrompt(options: {
  templateContent: string
  roster: CastRoster
  targets: CastTargetPanel[]
  /** 上一镜（或上一批末镜）已判定的绑定文本，用 `formatCastBindings` 生成。 */
  prevCastText?: string
  /** 原文分析产物，只用于判断时间线。 */
  analysisText?: string
}): string {
  return renderPromptTemplate({
    type: 'panel-cast',
    content: options.templateContent,
    values: {
      本章资产: options.roster.text,
      待判定分镜: formatCastTargets(options.targets),
      前情绑定: options.prevCastText ?? '',
      原文分析: options.analysisText ?? '',
    },
  })
}

/** 模型输出的一条 cast（编号形态，未校验）。 */
export interface RawCastItem {
  asset: string
  states: string[]
  evidence: string
}

/** 解析出来的一镜。 */
export interface ParsedCastEntry {
  order: number
  cast: RawCastItem[]
}

export interface ParsedCastResponse {
  entries: ParsedCastEntry[]
  /** json = 至少解析出一镜；none = 原文里没有任何可用 JSON。 */
  mode: 'json' | 'none'
  /** 传入 `expectedOrders` 时，模型漏掉（或该条 JSON 坏掉）的镜序号；不传则为空数组。 */
  missingOrders: number[]
}

/** 去掉围栏与常见脏尾，尽量让 JSON 能 `JSON.parse`：去行尾逗号、去 BOM、全角引号转半角。 */
function repairJson(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, '$1')
}

/** 从 `start`（必须是 `{` 或 `[`）开始找配平的结束下标；找不到返回 -1。 */
function findBalancedEnd(text: string, start: number): number {
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') { inString = true; continue }
    if (char === '{' || char === '[') stack.push(char)
    else if (char === '}' || char === ']') {
      stack.pop()
      if (!stack.length) return index
    }
  }
  return -1
}

/** 从一段文本里抠出**所有**顶层 JSON 片段并解析（容忍 ```json 围栏与前后夹杂的解释文字）。 */
function extractJsonChunks(text: string): unknown[] {
  const cleaned = text.replace(/```[a-zA-Z]*/g, '')
  const chunks: unknown[] = []
  let index = 0
  while (index < cleaned.length) {
    const char = cleaned[index]
    if (char !== '{' && char !== '[') { index += 1; continue }
    const end = findBalancedEnd(cleaned, index)
    if (end < 0) { index += 1; continue }
    try {
      chunks.push(JSON.parse(repairJson(cleaned.slice(index, end + 1))))
      index = end + 1
    } catch {
      // 这一段不是合法 JSON，从下一个字符重新找起点
      index += 1
    }
  }
  return chunks
}

/** 把任意解析结果归一成 `{panel, cast}` 列表（容忍 `{panels:[…]}` / 单个对象 / 数组）。 */
function normalizeParsedJson(value: unknown): Array<{ order: number; cast: RawCastItem[] }> {
  const items: unknown[] = Array.isArray(value)
    ? value
    : (value && typeof value === 'object' && Array.isArray((value as { panels?: unknown }).panels)
      ? (value as { panels: unknown[] }).panels
      : [value])
  const result: Array<{ order: number; cast: RawCastItem[] }> = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const order = Number(record.panel ?? record.order ?? record.index)
    if (!Number.isFinite(order) || order <= 0) continue
    const rawCast = Array.isArray(record.cast) ? record.cast : []
    const cast: RawCastItem[] = []
    for (const entry of rawCast) {
      if (!entry || typeof entry !== 'object') continue
      const castRecord = entry as Record<string, unknown>
      const asset = String(castRecord.asset ?? castRecord.assetId ?? castRecord.code ?? '').trim()
      if (!asset) continue
      const states = Array.isArray(castRecord.states)
        ? castRecord.states.map((state) => String(state ?? '').trim()).filter(Boolean)
        : []
      cast.push({ asset, states, evidence: String(castRecord.evidence ?? '').trim() })
    }
    result.push({ order, cast })
  }
  return result
}

/**
 * 解析判定输出。
 *
 * 口径是**纯 JSON**（模板与返回格式段都是这个口径）：整段一个数组，一镜一个对象，靠 `panel` 对位。
 * 容错只服务于模型的坏习惯 —— ```json 围栏、前后多一句解释、多个并列对象/数组（逐个抠、按 panel 合并）。
 * 同一镜出现多次以先出现的为准；传 `expectedOrders` 可算出模型漏掉了哪几镜。
 */
export function parsePanelCastResponse(text: string, expectedOrders: number[] = []): ParsedCastResponse {
  const byOrder = new Map<number, ParsedCastEntry>()
  for (const chunk of extractJsonChunks(String(text ?? ''))) {
    for (const item of normalizeParsedJson(chunk)) {
      if (byOrder.has(item.order)) continue
      byOrder.set(item.order, { order: item.order, cast: item.cast })
    }
  }
  const entries = [...byOrder.values()].sort((left, right) => left.order - right.order)
  const missingOrders = expectedOrders.filter((order) => !byOrder.has(order))
  return entries.length
    ? { entries, mode: 'json', missingOrders }
    : { entries: [], mode: 'none', missingOrders: [...expectedOrders] }
}

/** 判定过程中的丢弃原因（UI 用来说明「为什么这一条没绑上」，不落库）。 */
export type CastIssueReason = 'unknown-asset' | 'unknown-state' | 'empty-evidence' | 'evidence-missing' | 'too-many-states'

export interface CastBindingIssue {
  order: number
  /** 模型给出的原始编号（用于提示用户「A9 不在名册里」）。 */
  code: string
  reason: CastIssueReason
}

export interface CastBindingResult {
  bindings: LongProjectStoryboardAssetBinding[]
  issues: CastBindingIssue[]
}

/** 证据比对口径：去掉空白与全部标点后做子串匹配（模型会改引号、去逗号，逐字比必然误杀）。 */
export function normalizeEvidence(text: string): string {
  return String(text ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** 单资产单镜最多几个状态（与提示词的硬约束一致，超了按顺序截断）。 */
const MAX_STATES_PER_ASSET = 3

/**
 * 校验 + 译码：模型输出的一条 cast 列表 → 可落库的绑定。
 *
 * 五道关：①编号必须在名册里；②evidence 必须在窗口文本里找得到；③状态编号必须命中（命不中的丢掉那一个状态）；
 * ④超过 3 个状态截断；⑤states 为空时先沿用上一镜同资产状态，再回落章节默认（`fallbackVariant`）。
 * 全部通过后按 `资产::状态` 去重。
 */
export function toCastBindings(options: {
  order: number
  cast: RawCastItem[]
  roster: CastRoster
  /** 该镜参与 evidence 校验的文本（本镜 + 上下文窗口，调用方拼）。 */
  windowText: string
  /** 上一镜该资产的绑定（状态延续来源）。 */
  prevBindings?: LongProjectStoryboardAssetBinding[]
  /** 章节默认状态（`defaultVariant` 的结果），状态判不出来时兜底。 */
  fallbackVariant?: (asset: LongProjectAsset) => LongProjectAssetVariant | undefined
}): CastBindingResult {
  const issues: CastBindingIssue[] = []
  const haystack = normalizeEvidence(options.windowText)
  const byIdentity = new Map<string, LongProjectStoryboardAssetBinding>()
  for (const item of options.cast) {
    const entry = options.roster.entries.find((candidate) => candidate.code.toLocaleLowerCase() === item.asset.trim().toLocaleLowerCase())
    if (!entry) {
      issues.push({ order: options.order, code: item.asset, reason: 'unknown-asset' })
      continue
    }
    const evidence = normalizeEvidence(item.evidence)
    if (!evidence) {
      issues.push({ order: options.order, code: item.asset, reason: 'empty-evidence' })
      continue
    }
    if (!haystack.includes(evidence)) {
      issues.push({ order: options.order, code: item.asset, reason: 'evidence-missing' })
      continue
    }
    let variants = item.states
      .map((stateCode) => entry.variants.find((candidate) => candidate.code.toLocaleLowerCase() === stateCode.trim().toLocaleLowerCase()))
      .filter((candidate): candidate is CastRosterVariant => Boolean(candidate))
      .map((candidate) => candidate.variant)
    if (item.states.length && !variants.length) {
      issues.push({ order: options.order, code: item.asset, reason: 'unknown-state' })
    }
    if (variants.length > MAX_STATES_PER_ASSET) {
      variants = variants.slice(0, MAX_STATES_PER_ASSET)
      issues.push({ order: options.order, code: item.asset, reason: 'too-many-states' })
    }
    if (!variants.length) {
      const continued = (options.prevBindings ?? []).find((binding) => binding.assetId === entry.asset.id && binding.visualVersionId)
      const fallback = continued
        ? entry.variants.find((candidate) => candidate.variant.id === continued.visualVersionId)?.variant
        : options.fallbackVariant?.(entry.asset)
      if (fallback) variants = [fallback]
    }
    const states = variants.length ? variants : [undefined]
    for (const variant of states) {
      const binding: LongProjectStoryboardAssetBinding = {
        assetId: entry.asset.id,
        assetName: entry.asset.name,
        visualVersionId: variant?.id,
        visualVersionName: variant?.name,
        matchSource: 'model',
        referenceImageIds: variant?.referenceImageIds ?? [],
      }
      byIdentity.set(bindingIdentityKey(binding), binding)
    }
  }
  return { bindings: [...byIdentity.values()], issues }
}

/**
 * 把判定结果并进已有一页的绑定：**只替换 `matchSource: 'model'` 的历史结果**，
 * `manual`（用户锚点）、`chapter-range`、`unmatched` 一概保留且排在前面（图号不因重判而整体跳位）。
 */
export function mergeCastBindings(
  existing: LongProjectStoryboardAssetBinding[],
  cast: LongProjectStoryboardAssetBinding[],
): LongProjectStoryboardAssetBinding[] {
  const kept = existing.filter((binding) => binding.matchSource !== 'model')
  const keptKeys = new Set(kept.map((binding) => bindingIdentityKey(binding)))
  const added = cast.filter((binding) => !keptKeys.has(bindingIdentityKey(binding)))
  return [...kept, ...added]
}
