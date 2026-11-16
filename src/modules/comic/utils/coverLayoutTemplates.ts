/**
 * 长篇封面「拼贴模板」纯函数层：比例 → 像素尺寸、槽位几何、cover 裁切。
 *
 * 这里**只放纯函数**：封面编辑器（fabric）与快速拼贴（离屏 canvas）共用同一套坐标，
 * 两边算出来的裁切必须一致，否则「拼完再进编辑器」会跳一下。
 */

import type { LongExportCoverRatio } from '../types'

export type { LongExportCoverRatio }

/** 封面比例选项（1:1 最常用放最前；3:4 仍是默认值） */
export const COVER_RATIO_OPTIONS: Array<{ value: LongExportCoverRatio; label: string }> = [
  { value: '1:1', label: '1:1 方形' },
  { value: '2:3', label: '2:3 竖版' },
  { value: '3:4', label: '3:4 竖版' },
  { value: '9:16', label: '9:16 长竖' },
  { value: '16:9', label: '16:9 横版' },
]

/** 合法比例：`宽:高`，两边都是 1~999 的正整数（常用之外允许自定义） */
export function isCoverRatio(value: unknown): value is LongExportCoverRatio {
  if (typeof value !== 'string') return false
  const match = value.trim().match(/^(\d{1,3}):(\d{1,3})$/)
  if (!match) return false
  const width = Number(match[1])
  const height = Number(match[2])
  return width > 0 && height > 0
}

/** 把任意宽高化简成最简比例（1080×1440 → 3:4） */
export function canonicalCoverRatio(width: number, height: number): LongExportCoverRatio | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const w = Math.round(width)
  const h = Math.round(height)
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const divisor = gcd(w, h) || 1
  return `${w / divisor}:${h / divisor}`
}

export interface CoverSize {
  width: number
  height: number
}

/**
 * 比例 → 输出像素：**长边固定 1440**，短边按比例取整。
 * 3:4 → 1080×1440；9:16 → 810×1440；16:9 → 1440×810。
 */
export function resolveCoverSize(ratio: LongExportCoverRatio, longEdge = 1440): CoverSize {
  const [rawW, rawH] = ratio.split(':').map((part) => Number(part))
  const w = rawW > 0 ? rawW : 3
  const h = rawH > 0 ? rawH : 4
  if (w >= h) {
    return { width: longEdge, height: Math.max(1, Math.round((longEdge * h) / w)) }
  }
  return { width: Math.max(1, Math.round((longEdge * w) / h)), height: longEdge }
}

/** 模板 id */
export type CoverTemplateId = 'single' | 'stack-2' | 'split-2' | 'grid-3' | 'grid-4'

/** 归一化槽位（0~1，占画布比例） */
export interface CoverTemplateSlot {
  x: number
  y: number
  w: number
  h: number
}

export interface CoverTemplate {
  id: CoverTemplateId
  name: string
  slots: CoverTemplateSlot[]
}

/** 宫格模板：槽位坐标都是相对画布的 0~1 */
export const COVER_TEMPLATES: CoverTemplate[] = [
  { id: 'single', name: '单图满版', slots: [{ x: 0, y: 0, w: 1, h: 1 }] },
  {
    id: 'stack-2',
    name: '上下 2 格',
    slots: [
      { x: 0, y: 0, w: 1, h: 0.5 },
      { x: 0, y: 0.5, w: 1, h: 0.5 },
    ],
  },
  {
    id: 'split-2',
    name: '左右 2 格',
    slots: [
      { x: 0, y: 0, w: 0.5, h: 1 },
      { x: 0.5, y: 0, w: 0.5, h: 1 },
    ],
  },
  {
    id: 'grid-3',
    name: '上 1 下 2',
    slots: [
      { x: 0, y: 0, w: 1, h: 0.5 },
      { x: 0, y: 0.5, w: 0.5, h: 0.5 },
      { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    ],
  },
  {
    id: 'grid-4',
    name: '4 格 2×2',
    slots: [
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { x: 0.5, y: 0, w: 0.5, h: 0.5 },
      { x: 0, y: 0.5, w: 0.5, h: 0.5 },
      { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    ],
  },
]

/** 模板 id 兜底成单图满版 */
export function coverTemplateOf(id: unknown): CoverTemplate {
  return COVER_TEMPLATES.find((item) => item.id === id) ?? COVER_TEMPLATES[0]
}

/** 像素槽位 */
export interface CoverSlotRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 归一化槽位 → 像素槽位。
 *
 * `gap` 只吃**内部边**：整行/整列跨满的格子（如 grid-3 的上半格）不会凭空缩进，
 * 画布最外沿也永远贴边（不留白框）。
 */
export function computeCoverSlots(
  template: CoverTemplate | CoverTemplateId | CoverTemplateSlot[],
  size: CoverSize,
  gap = 0,
): CoverSlotRect[] {
  const slots = Array.isArray(template)
    ? template
    : (typeof template === 'string' ? coverTemplateOf(template) : template).slots
  const { width: totalW, height: totalH } = size
  const half = Math.max(0, gap) / 2
  return slots.map((slot) => {
    const left = slot.x * totalW + (slot.x > 0 ? half : 0)
    const top = slot.y * totalH + (slot.y > 0 ? half : 0)
    const right = (slot.x + slot.w) * totalW - (slot.x + slot.w < 0.9999 ? half : 0)
    const bottom = (slot.y + slot.h) * totalH - (slot.y + slot.h < 0.9999 ? half : 0)
    return {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(1, Math.round(right - left)),
      height: Math.max(1, Math.round(bottom - top)),
    }
  })
}

/** 一张图按 cover 规则塞进槽位时的缩放与偏移 */
export interface CoverCrop {
  scale: number
  /** 图片左上角相对槽位左上角的偏移（通常为负，表示被裁掉的部分） */
  offsetX: number
  offsetY: number
}

/**
 * cover 裁切：`scale = max(槽宽/图宽, 槽高/图高)`，居中。
 * fabric 与离屏 canvas 都按这个结果摆图。
 */
export function coverCrop(
  imageWidth: number,
  imageHeight: number,
  slot: CoverSlotRect,
): CoverCrop {
  if (imageWidth <= 0 || imageHeight <= 0) {
    return { scale: 1, offsetX: 0, offsetY: 0 }
  }
  const scale = Math.max(slot.width / imageWidth, slot.height / imageHeight)
  return {
    scale,
    offsetX: (slot.width - imageWidth * scale) / 2,
    offsetY: (slot.height - imageHeight * scale) / 2,
  }
}

/**
 * 素材不够填满槽位时的取图顺序：不足就循环用最后一张，多余则截断。
 * 返回与槽位等长的图片地址数组（全空时返回空数组）。
 */
export function fitImagesToSlots(slots: number, images: string[]): string[] {
  const list = images.filter((item) => !!item)
  if (!list.length) return []
  return Array.from({ length: slots }, (_, index) => list[Math.min(index, list.length - 1)])
}
