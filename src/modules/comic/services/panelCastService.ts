import type {
  LongProjectAsset,
  LongProjectAssetType,
  LongProjectAssetVariant,
  LongProjectStoryboardAssetBinding,
  LongProjectStoryboardPanel,
} from '@comic/types'
import { bindingIdentityKey } from './promptAssetService'

/**
 * 出场资产名册与绑定译码（**纯函数层**，不含任何 LLM 调用）。
 *
 * 🔴 2026-11-30 改版：**不再有独立的「批量绑定资产／判定本镜资产」环节**。
 * 出场资产由画面描述推导**同一次调用**产出：模型只返回一个 JSON 对象
 * （`分镜序号` / `画面描述` / `出场资产`），正文与绑定在同一次响应里各自落库。
 * 本文件负责：给名册编号（`buildCastRoster`）、把模型回的编号译回 id（`toCastBindings`）、
 * 与已有绑定合并（`mergeCastBindings`）。
 *
 * 为什么正文要包在 JSON 里而不是「Markdown + 附加区块」：`imagePrompt` 是**原样**发给
 * 生图模型的，正文与旁路数据必须结构上分开，不能靠文本标记切分（模型少写一个标记、
 * 多写一行解释就切坏）。JSON 由 `panelPromptService.parsePanelPromptOutput` 解出，
 * 只把 `画面描述` 数组拼回 Markdown 交给生图，`出场资产` 只写 `panel.assetBindings`。
 *
 * 三条边界：
 * 1. 只认名册编号：名册外的名字一律丢弃（模型编造资产是最大误差源）；
 * 2. evidence 缺省时放行（画面描述环节的模型依据是本镜原文，抄错代价大但收益小；
 *    独立判定环节曾强制校验）—— 需要时由调用方传 `requireEvidence` 打开；
 * 3. 本文件是**纯函数**，不读库、不调 LLM、不写库 —— 调用与落库在 UI 层。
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

/** 模型输出的一条 cast（编号形态，未校验）。 */
export interface RawCastItem {
  /** 名册里的资产编号（`A1` / `S2` / `P1`）。 */
  asset: string
  /** 名册里的状态编号（`A1-2`），可为空数组。 */
  states: string[]
  /** 本镜原文依据，可为空（画面描述环节不强制）。 */
  evidence: string
}

/**
 * 把字符串里的**真换行 / 制表符**转义掉。
 *
 * 画面描述是整页 Markdown（几十行），模型十次有八次会直接在 JSON 字符串里换行，
 * 那是非法 JSON，`JSON.parse` 必炸 —— 而这里换行本来就该是正文的一部分，
 * 转义后语义完全不变，属于零风险修复。
 */
function escapeRawControlChars(text: string): string {
  let result = ''
  let inString = false
  let escaped = false
  for (const char of text) {
    if (!inString) {
      if (char === '"') inString = true
      result += char
      continue
    }
    if (escaped) {
      result += char
      escaped = false
      continue
    }
    if (char === '\\') {
      result += char
      escaped = true
      continue
    }
    if (char === '"') {
      result += char
      inString = false
      continue
    }
    if (char === '\n') {
      result += '\\n'
      continue
    }
    if (char === '\r') continue
    if (char === '\t') {
      result += '\\t'
      continue
    }
    result += char
  }
  return result
}

/**
 * 尽量把模型吐出的 JSON 片段解析出来。
 *
 * 按**从轻到重**尝试，顺序有讲究：先按原样解析，原样能过就绝不动内容 ——
 * 内容里的中文引号（`原文依据：“他把外套甩在椅背上”`）被当成结构引号替换掉会直接毁掉 JSON。
 * 只有原样失败时才依次试：转义裸换行 → 去行尾逗号 → 全角引号当分隔符。
 */
function tryParseJson(text: string): unknown {
  const base = text.replace(/^\uFEFF/, '')
  const candidates = [
    base,
    base.replace(/,\s*([}\]])/g, '$1'),
    base.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"),
    base.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1'),
  ]
  for (const candidate of candidates) {
    try {
      return JSON.parse(escapeRawControlChars(candidate))
    } catch {
      // 换下一种修复
    }
  }
  return undefined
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
export function extractJsonValues(text: string): unknown[] {
  const cleaned = String(text ?? '').replace(/```[a-zA-Z]*/g, '')
  const chunks: unknown[] = []
  let index = 0
  while (index < cleaned.length) {
    const char = cleaned[index]
    if (char !== '{' && char !== '[') { index += 1; continue }
    const end = findBalancedEnd(cleaned, index)
    if (end < 0) { index += 1; continue }
    const value = tryParseJson(cleaned.slice(index, end + 1))
    if (value === undefined) {
      // 这一段不是合法 JSON，从下一个字符重新找起点
      index += 1
      continue
    }
    chunks.push(value)
    index = end + 1
  }
  return chunks
}

/**
 * 单条 cast 的宽松归一。
 *
 * 协议键是中文（资产编号 / 状态编号 / 原文依据），英文旧键与常见别名只为容错；
 * 模型把 `状态编号` 写成字符串也收（单状态是最常见的偷懒写法）。
 */
export function coerceCastItem(value: unknown): RawCastItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const asset = String(record.资产编号 ?? record.资产 ?? record.asset ?? record.assetId ?? record.code ?? record.编号 ?? '').trim()
  if (!asset) return null
  const rawStates = record.状态编号 ?? record.状态 ?? record.states ?? record.state
  const states = (Array.isArray(rawStates) ? rawStates : rawStates ? [rawStates] : [])
    .map((state) => String(state ?? '').trim())
    .filter(Boolean)
  return { asset, states, evidence: String(record.原文依据 ?? record.依据 ?? record.evidence ?? '').trim() }
}

/**
 * cast 列表可能挂在哪些键下。
 *
 * `出场资产` 是协议形态；`分镜` / `panels` 是整章外层容器（从整章 JSON 里取全部 cast 用），
 * 其余为英文旧键与外部工具的常见写法。
 */
const CAST_LIST_KEYS = ['出场资产', '资产清单', 'cast', 'assets', '分镜', '分镜列表', 'panels', 'entries'] as const

/** 同一「资产::状态」只保留一条（模型偶尔重复声明）。 */
function dedupeCastItems(items: RawCastItem[]): RawCastItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = `${item.asset}::${[...item.states].sort().join(',')}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * 从任意 JSON 值里抠出**全部** cast 条目。
 *
 * 三种常见形态都认：`[...]`（直接给数组）、`{"出场资产":[...]}`（协议形态）、
 * `{"分镜":[{"出场资产":[...]}, …]}`（整章）。空数组、字段缺失一律返回空列表 ——
 * 「没有资产」和「解析失败」由调用方用 `source` 区分，不在这里猜。
 */
export function coerceCastList(value: unknown): RawCastItem[] {
  const items: RawCastItem[] = []
  // 层级最多走到「整章 → 分镜数组 → 分镜对象 → 出场资产数组 → cast 对象」这五层，留出余量
  const walk = (node: unknown, depth: number) => {
    if (depth > 8 || !node) return
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    const item = coerceCastItem(node)
    if (item) {
      items.push(item)
      return
    }
    const record = node as Record<string, unknown>
    for (const key of CAST_LIST_KEYS) {
      if (record[key]) walk(record[key], depth + 1)
    }
  }
  walk(value, 0)
  return dedupeCastItems(items)
}

/** 文本里的全部 cast 条目（文本入口保留给「粘贴一段 JSON」这类外部输入）。 */
export function parseRawCastItems(text: string): RawCastItem[] {
  return coerceCastList(extractJsonValues(text))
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
 * 五道关：①编号必须在名册里（名册外直接丢弃，模型编造资产是最大误差源）；
 * ②`requireEvidence` 打开时 evidence 必须在窗口文本里找得到；③状态编号必须命中（命不中的丢掉那一个状态）；
 * ④超过 3 个状态截断；⑤states 为空时先沿用上一镜同资产状态，再回落章节默认（`fallbackVariant`）。
 * 全部通过后按 `资产::状态` 去重。
 *
 * ⚠️ `requireEvidence` 默认 **true**（独立判定时代的严格口径，测试与旧调用依赖它）；
 * 画面描述环节传 `false`：那里的模型照本镜原文写依据，抄错一句话就丢掉整条绑定得不偿失，
 * 而名册编号本身已经是足够强的约束。
 */
export function toCastBindings(options: {
  order: number
  cast: RawCastItem[]
  roster: CastRoster
  /** 该镜参与 evidence 校验的文本（本镜 + 上下文窗口，调用方拼）。 */
  windowText: string
  /** 是否强制 evidence 命中窗口文本，默认 true；画面描述环节传 false。 */
  requireEvidence?: boolean
  /** 上一镜该资产的绑定（状态延续来源）。 */
  prevBindings?: LongProjectStoryboardAssetBinding[]
  /** 章节默认状态（`defaultVariant` 的结果），状态判不出来时兜底。 */
  fallbackVariant?: (asset: LongProjectAsset) => LongProjectAssetVariant | undefined
}): CastBindingResult {
  const issues: CastBindingIssue[] = []
  const haystack = normalizeEvidence(options.windowText)
  const requireEvidence = options.requireEvidence !== false
  const byIdentity = new Map<string, LongProjectStoryboardAssetBinding>()
  for (const item of options.cast) {
    const entry = options.roster.entries.find((candidate) => candidate.code.toLocaleLowerCase() === item.asset.trim().toLocaleLowerCase())
    if (!entry) {
      issues.push({ order: options.order, code: item.asset, reason: 'unknown-asset' })
      continue
    }
    const evidence = normalizeEvidence(item.evidence)
    if (requireEvidence) {
      if (!evidence) {
        issues.push({ order: options.order, code: item.asset, reason: 'empty-evidence' })
        continue
      }
      if (!haystack.includes(evidence)) {
        issues.push({ order: options.order, code: item.asset, reason: 'evidence-missing' })
        continue
      }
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
