import type { LongProjectAsset, LongProjectAssetMention } from '@comic/types'
import { splitAssetHighlight } from './assetHighlight'
import { visualContentRanges } from './visualPrompt'

/**
 * 在画面描述里给每个资产名标注「用哪张参考图」。
 *
 * 为什么需要：同一资产可能有多个视觉状态（便装 / 黑甲），参考图定义里虽然带了状态名，
 * 但描述正文只有「林小雨」三个字——模型无法知道**这一处**该用图1还是图2，
 * 只能靠服装描写去猜。标注后变成「林小雨[图1]站在门口……林小雨[图2]转过身」，映射明确。
 *
 * 三条硬约束：
 * - **只在拼接时算，绝不落库**：图号随增删图变化，存进描述必然过期；
 * - **只标有图的**：该资产没有可用参考图（`manifest` 里没有对应条目）就不标，避免指向不存在的图；
 * - **只标可视图层（画面内容）**：台词、旁白、屏幕文字里的名字不标 —— 否则 `[图N]` 会被
 *   当作正文发给生图模型，画进气泡/旁白框里（2026-12-11 修）；
 * - **不改动原文字**：只在资产名后面追加 `[图N]`，描述正文一个字都不动。
 */
export interface RefIndexEntry {
  /** 图号（1 基，与真实发送的图片数组同序） */
  index: number
  assetId?: string
  variantId?: string
}

/** 该资产在清单里唯一一条时可直接用（避免 mentions 缺失导致整段标不上）。 */
function singleEntryOf(assetId: string, entries: RefIndexEntry[]): RefIndexEntry | undefined {
  const list = entries.filter((entry) => entry.assetId === assetId)
  return list.length === 1 ? list[0] : undefined
}

export function annotatePromptRefs(
  imagePrompt: string,
  assets: LongProjectAsset[],
  mentions: LongProjectAssetMention[] | undefined,
  entries: RefIndexEntry[],
): string {
  const text = imagePrompt ?? ''
  if (!text.trim() || !entries.length) return text

  const mentionOf = (assetId: string, occurrence: number) =>
    (mentions ?? []).find((item) => item.assetId === assetId && item.occurrence === occurrence)

  const counters = new Map<string, number>()
  return splitAssetHighlight(text, assets, visualContentRanges(text))
    .map((segment) => {
      if (segment.hits.length !== 1) return segment.text
      const [hit] = segment.hits
      const occurrence = counters.get(hit.assetId) ?? 0
      counters.set(hit.assetId, occurrence + 1)
      const variantId = mentionOf(hit.assetId, occurrence)?.visualVersionId
      // 优先按「这一处选的状态」定位图号；定位不到再退回该资产唯一的图
      const entry = variantId
        ? entries.find((item) => item.assetId === hit.assetId && item.variantId === variantId)
        : singleEntryOf(hit.assetId, entries)
      const resolved = entry ?? singleEntryOf(hit.assetId, entries)
      return resolved ? `${segment.text}[图${resolved.index}]` : segment.text
    })
    .join('')
}
