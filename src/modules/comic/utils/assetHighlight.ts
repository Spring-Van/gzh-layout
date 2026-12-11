import type { LongProjectAsset, LongProjectAssetType } from '@comic/types'
import { containsVisualRange, type TextRange } from './visualPrompt'

/**
 * 描述文本里的资产名切分（高亮用）。
 *
 * **只认资产名与别名，不认视觉状态名**：画面描述按约定只写资产名（状态是绑定层的事，
 * 状态名出现在正文里属于画面内容而不是「指定状态」）。早先也索引过状态名，
 * 结果是「便装」「血污」这类词在叙述里被误当成资产高亮，反而更难读。
 * 状态改由 tag 上的浮层选择（见 `PanelPromptPanel`），文本保持干净。
 *
 * 规则：
 * - 候选词 = 资产名 + 别名，长度 <2 的丢掉（避免单字满屏着色）；
 * - 长名优先占位，所以「林小雨」不会被别名「小雨」截成半截；
 * - 同一个词命中多个资产（例如两个角色同名片段）时，`hits` 里会有多条，渲染方应标成歧义。
 */
export interface AssetHighlightHit {
  assetId: string
  type: LongProjectAssetType
  /** 资产规范名（用于悬停说明） */
  assetName: string
}

export interface AssetHighlightSegment {
  text: string
  /** 非空 = 这一段是资产名；空数组 = 普通文本 */
  hits: AssetHighlightHit[]
}

interface Candidate {
  text: string
  hit: AssetHighlightHit
}

/** 候选词表：长名在前，保证长名先占位。 */
export function buildHighlightCandidates(assets: LongProjectAsset[]): Candidate[] {
  const list: Candidate[] = []
  for (const asset of assets) {
    for (const name of [asset.name, ...asset.aliases]) {
      const trimmed = name.trim()
      if (trimmed.length >= 2) list.push({ text: trimmed, hit: { assetId: asset.id, type: asset.type, assetName: asset.name } })
    }
  }
  return list.sort((left, right) => right.text.length - left.text.length)
}

/**
 * 把文本切成「普通文本 / 资产名」若干段，顺序即原文顺序。
 *
 * @param visualRanges 可视图层区间（画面内容）。传了它，就只在区间内产生命中：
 *   - 输入框高亮与 `[图N]` 标注都传，保证「标出来的词 = 会参与绑定的词」；
 *   - 不传（单测 / 全文检索）保持旧的全文本行为。
 */
export function splitAssetHighlight(
  text: string,
  assets: LongProjectAsset[],
  visualRanges?: readonly TextRange[],
): AssetHighlightSegment[] {
  if (!text) return []
  const candidates = buildHighlightCandidates(assets)
  if (!candidates.length) return [{ text, hits: [] }]

  interface Range { start: number; end: number; hits: AssetHighlightHit[] }
  const ranges = new Map<string, Range>()
  const claimed: Array<{ start: number; end: number }> = []

  for (const candidate of candidates) {
    let from = 0
    while (from <= text.length) {
      const at = text.indexOf(candidate.text, from)
      if (at < 0) break
      const end = at + candidate.text.length
      if (visualRanges && !containsVisualRange(visualRanges, at, end)) {
        from = at + candidate.text.length
        continue
      }
      const key = `${at}:${end}`
      const overlaps = claimed.some((range) => at < range.end && end > range.start)
      if (!overlaps) {
        claimed.push({ start: at, end })
        ranges.set(key, { start: at, end, hits: [candidate.hit] })
      } else {
        // 同一区间被另一个资产命中 → 合进去，渲染时按歧义处理
        const existing = ranges.get(key)
        if (existing && !existing.hits.some((hit) => hit.assetId === candidate.hit.assetId)) existing.hits.push(candidate.hit)
      }
      from = at + candidate.text.length
    }
  }

  const ordered = [...ranges.values()].sort((left, right) => left.start - right.start)
  const segments: AssetHighlightSegment[] = []
  let cursor = 0
  for (const range of ordered) {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), hits: [] })
    segments.push({ text: text.slice(range.start, range.end), hits: range.hits })
    cursor = range.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hits: [] })
  return segments
}
