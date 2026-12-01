/**
 * 资产提取 **JSON 协议**解析器（纯函数层，不含 LLM 调用）。
 *
 * 2026-12-01 起模型只返回 JSON；旧的「# 人物 / ## 资产名 / ### 视觉状态」Markdown 协议已退役，
 * 这里不做兼容回退 —— 解析失败就是失败，让用户看到错误并重跑，而不是悄悄吞成 0 条。
 *
 * ─────────────────────────── 协议（与推荐模板【返回格式】段同源） ───────────────────────────
 * {
 *   "人物": [{
 *     "名称": "林小雨", "别名": ["小雨"], "重要性": "主要", "原文依据": ["…"],
 *     "性别年龄": "女·22岁", "身高体型": "165cm·7头身·匀称·窄肩", "脸型": "…", "眉眼": "…",
 *     "鼻唇": "…", "皮肤头发": "…", "标志": "…", "面部张力": "…",
 *     "视觉状态": [{
 *       "状态名": "便装·日常", "状态标签": ["便装", "米色风衣"],
 *       "服装": { "廓形": "H直筒", "腰线": "高", "长短": "…", "外套": "…", "上装": "…", "下装": "…",
 *                "鞋袜": "…", "结构": "…", "配色": "…", "材质": "…", "纹样": "无", "磨损": "…", "妆造": "…", "局部": "…" },
 *       "剧情锚点": "全章默认",
 *       "出处": [{ "分镜": [1, 2, 3, 4], "原句": "她把外套甩在椅背上" }]
 *     }]
 *   }],
 *   "场景": [{ …8 个资产字段…, "视觉状态": [{ …, "视觉描述": "同资产字段", "剧情锚点": "全章默认", "出处": […] }] }],
 *   "道具": [{ …6 个资产字段…, "视觉状态": [{ …, "视觉描述": "同资产字段", "剧情锚点": "全章默认", "出处": […] }] }]
 * }
 *
 * 解析产物与旧 Markdown 路径**完全一致**（`LongProjectAssetExtractionCandidate`）：
 * `content` 字段由 `serializeCandidateContent` 用解析结果重新生成 Markdown，
 * 审核页的 textarea 编辑、资产库展示、确认落库全链路不受影响。
 */
import { v4 as uuidv4 } from 'uuid'
import { extractJsonValues } from './panelCastService'
import { serializeCandidateContent, type ParsedCandidateFields } from './assetCandidateContent'
import type {
  LongProjectAssetExtractionCandidate,
  LongProjectAssetType,
  LongProjectEvidenceRef,
  LongProjectExtractedState,
} from '@comic/types'

/** 解析失败时抛这个；调用方据此给出「模型没按协议输出」的提示。 */
export class AssetExtractionJsonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssetExtractionJsonError'
  }
}

/** 三类资产的协议键 → 类型。 */
const TYPE_BY_KEY: Record<string, LongProjectAssetType> = { 人物: 'character', 场景: 'scene', 道具: 'prop' }

/** 人物服装 14 键（顺序即协议顺序；缺键不报错，视觉描述里该键留空）。 */
export const OUTFIT_KEYS = [
  '廓形', '腰线', '长短', '外套', '上装', '下装', '鞋袜', '结构', '配色', '材质', '纹样', '磨损', '妆造', '局部',
] as const

/** 各类型资产级字段（顺序即协议顺序）。 */
export const ASSET_FIELD_KEYS: Record<LongProjectAssetType, readonly string[]> = {
  character: ['性别年龄', '身高体型', '脸型', '眉眼', '鼻唇', '皮肤头发', '标志', '面部张力'],
  scene: ['时代地域', '空间类型', '尺度', '结构原点', '材质', '固定物件', '光线', '痕迹'],
  prop: ['用途', '轮廓各面', '尺寸', '材质光泽', '结构细节', '当前状态'],
}

/** 每条资产的通用键（不属于 attributes）。 */
const COMMON_KEYS = new Set(['名称', '别名', '重要性', '原文依据', '视觉状态', '类型'])

/** 没有 `类型` 字段时，按该类型**独有**的资产字段猜（命中最多者胜；都命不中按人物）。 */
function guessTypeByFields(value: Record<string, unknown>): LongProjectAssetType {
  const score = (type: LongProjectAssetType) => ASSET_FIELD_KEYS[type].filter((key) => key in value).length
  const ranked = (['character', 'scene', 'prop'] as const)
    .map((type) => ({ type, hits: score(type) }))
    .sort((a, b) => b.hits - a.hits)
  return ranked[0]!.hits > 0 ? ranked[0]!.type : 'character'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  return ''
}

function strList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(str).filter(Boolean)
  const single = str(value)
  // 容错：模型把数组写成了顿号分隔的字符串
  return single ? single.split(/[、,，;；]/).map((item) => item.trim()).filter(Boolean) : []
}

/** 重要性：只认「主要 / 次要」（英文 minor/minor 也收），其它一律按主要。 */
function importanceOf(value: unknown): 'major' | 'minor' {
  const text = str(value)
  return text === '次要' || text.toLowerCase() === 'minor' ? 'minor' : 'major'
}

/**
 * 出处条目 → 证据引用。
 * 协议形态 `{"分镜":[3,4,5],"原句":"…"}`；容错：分镜写成 "3、4、5" / "3-5" 字符串也收。
 */
function parseEvidenceItem(value: unknown): LongProjectEvidenceRef[] {
  if (!isRecord(value)) {
    // 纯字符串形态（模型偶尔退化）：交给旧的字符串解析
    const text = str(value)
    return text ? [{ text }] : []
  }
  const text = str(value.原句 ?? value.原句片段 ?? value.text)
  const rawLines = value.分镜 ?? value.分镜号 ?? value.行号 ?? value.lines
  const specs: Array<{ start: number; end?: number }> = []
  /** 一段出处 → 零或多个行号段（区间展开成 start/end）。 */
  const pushSpec = (item: unknown) => {
    const cleaned = str(item)
    if (!cleaned) return
    const range = /^(\d+)\s*(?:[-~～—–至到])\s*(\d+)$/.exec(cleaned)
    if (range) {
      const a = Number(range[1]); const b = Number(range[2])
      if (a >= 1 && b >= a) specs.push({ start: a, end: b })
      return
    }
    const n = Number(cleaned.replace(/[^\d]/g, ''))
    if (Number.isInteger(n) && n >= 1) specs.push({ start: n })
  }
  if (Array.isArray(rawLines)) {
    for (const item of rawLines) pushSpec(item)
  } else if (rawLines !== undefined) {
    // "3、4、5" / "3-5" / "3~5" / "3 到 5"
    for (const part of str(rawLines).split(/[、,，;；\s]+/).filter(Boolean)) pushSpec(part)
  }
  if (!specs.length) return text ? [{ text }] : []
  // 一段一个 ref：行号 + 同一句原句
  return specs.map((spec) => ({
    scriptLine: spec.start,
    endLine: spec.end && spec.end > spec.start ? spec.end : undefined,
    text,
  }))
}

function parseEvidenceList(value: unknown): LongProjectEvidenceRef[] {
  if (!Array.isArray(value)) return parseEvidenceItem(value)
  return value.flatMap(parseEvidenceItem)
}

/** 一个视觉状态块。 */
function parseState(value: unknown): LongProjectExtractedState | null {
  if (!isRecord(value)) return null
  const name = str(value.状态名 ?? value.名称 ?? value.name)
  if (!name) return null
  const outfit = isRecord(value.服装) ? value.服装 : undefined
  const description = outfit
    ? OUTFIT_KEYS.map((key) => (str(outfit[key]) ? `${key}=${str(outfit[key])}` : '')).filter(Boolean).join('｜')
    : str(value.视觉描述 ?? value.描述)
  return {
    id: uuidv4(),
    name,
    description,
    anchor: str(value.剧情锚点 ?? value.锚点) || undefined,
    tags: strList(value.状态标签 ?? value.标签),
    evidence: parseEvidenceList(value.出处),
    matchSource: 'new',
  }
}

/** 把 JSON 资产对象拆成候选字段（不含 id/type/name/content）。 */
function parseAssetFields(value: Record<string, unknown>, type: LongProjectAssetType): ParsedCandidateFields {
  const attributes: Record<string, string> = {}
  const known = new Set<string>(ASSET_FIELD_KEYS[type])
  for (const [key, raw] of Object.entries(value)) {
    if (COMMON_KEYS.has(key) || known.has(key)) {
      if (known.has(key)) {
        const text = strList(raw).join('、') || str(raw)
        if (text) attributes[key] = text
      }
      continue
    }
    // 不在字段表里的键：也收进 attributes（用户自定义模板可能加字段），但不覆盖已收的
    const text = str(raw)
    if (text && !attributes[key]) attributes[key] = text
  }
  return {
    aliases: strList(value.别名),
    importance: importanceOf(value.重要性),
    description: '',
    evidence: strList(value.原文依据),
    attributes,
    states: (Array.isArray(value.视觉状态) ? value.视觉状态 : value.视觉状态 ? [value.视觉状态] : [])
      .map((item) => parseState(item))
      .filter((state): state is LongProjectExtractedState => Boolean(state)),
  }
}

/**
 * 从模型返回里解析全部资产候选。
 * 顶层可以是协议对象、被 ```json 围栏包裹、或前后夹杂解释文字（`extractJsonValues` 负责抠）。
 * 顶层也可以直接是资产数组（模型漏了外层分类），此时每条靠自己的 `类型` 字段归类，没写的按字段特征猜。
 */
export function parseAssetExtractionJson(content: string): LongProjectAssetExtractionCandidate[] {
  const chunks = extractJsonValues(content)
  const rootRecord = chunks.find((chunk): chunk is Record<string, unknown> =>
    isRecord(chunk) && (chunk.人物 !== undefined || chunk.场景 !== undefined || chunk.道具 !== undefined))
  const rootList = rootRecord ? undefined : chunks.find(Array.isArray) as unknown[] | undefined
  if (!rootRecord && !rootList) {
    throw new AssetExtractionJsonError('模型未返回有效 JSON，请确认模板的【返回格式】段后重试。')
  }
  const groups: Array<[LongProjectAssetType | undefined, unknown[]]> = rootRecord
    ? ([['character', rootRecord.人物], ['scene', rootRecord.场景], ['prop', rootRecord.道具]] as Array<[LongProjectAssetType | undefined, unknown[]]>)
    : [[undefined, rootList!]]

  const result: LongProjectAssetExtractionCandidate[] = []
  for (const [groupType, list] of groups) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (!isRecord(item)) continue
      const type = TYPE_BY_KEY[str(item.类型)] ?? groupType ?? guessTypeByFields(item)
      const name = str(item.名称 ?? item.资产名 ?? item.name)
      if (!name) continue
      const fields = parseAssetFields(item, type)
      const candidate: LongProjectAssetExtractionCandidate = {
        id: uuidv4(), type, name, content: '',
        aliases: fields.aliases, importance: fields.importance ?? 'major', description: fields.description,
        evidence: fields.evidence, attributes: fields.attributes, states: fields.states, decision: 'create',
      }
      // content：审核页编辑器 / 资产库展示用的 Markdown，由结构化字段重新生成（与旧数据形态一致）
      candidate.content = serializeCandidateContent(candidate)
      result.push(candidate)
    }
  }
  if (!result.length) {
    throw new AssetExtractionJsonError('模型返回的 JSON 里没有任何资产（人物／场景／道具三个数组都为空或缺失）。')
  }
  return result
}
