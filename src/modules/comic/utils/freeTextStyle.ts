import type { LongExportTextLayer } from '@comic/types'
import { EXPORT_FONT_OPTIONS, customFontId, fontOption } from './longExport'
import type { BoxRect, CanvasExtent } from './canvasSelectionStyle'

/**
 * 自由编辑画布上的文字（fabric IText）与导出水印图层（`LongExportTextLayer`）互转。
 *
 * 为什么绕这一层：右栏参数直接复用 `ExportTextStyleControls`（水印/页码那套 7 组参数），
 * 它只认 `LongExportTextLayer`。这里负责把 fabric 对象读成一份「图层快照」，
 * 以及把面板改完的字段写回 fabric —— 组件里不留任何单位/颜色格式的换算细节。
 */

/** panel 里用到的 fabric 文字最小接口（避免把 fabric 运行时拖进主 bundle） */
export interface TextObjectLike {
  text?: string
  fontFamily?: string
  fontSize?: number
  fontWeight?: string | number
  fill?: unknown
  stroke?: unknown
  strokeWidth?: number
  textBackgroundColor?: string
  angle?: number
  scaleX?: number
  scaleY?: number
  left?: number
  top?: number
  shadow?: {
    color?: string
    offsetX?: number
    offsetY?: number
    blur?: number
  } | null
  set: (patch: Record<string, unknown>) => void
  getBoundingRect: () => BoxRect
  setCoords: () => void
}

/** fabric.Shadow 的构造签名（由调用方从动态 import 的 fabric 里传进来） */
export type ShadowCtor = new (options: {
  color: string
  offsetX: number
  offsetY: number
  blur: number
}) => unknown

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** 字体栈归一：比较时忽略引号、空白与大小写 */
function normalizeStack(stack: string): string {
  return stack
    .split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .join(',')
}

/**
 * CSS 字体栈 → 预设字体 id / `custom:字体名`。
 *
 * 自由编辑里的文字可能来自旧对象（默认微软雅黑栈），也可能被粘过自定义字体；
 * 找不到对应预设时取第一个字族名走自定义字体，仍然找不到就回落到第一项。
 */
export function fontIdFromStack(stack: unknown): string {
  if (typeof stack !== 'string' || !stack.trim()) return EXPORT_FONT_OPTIONS[0].id
  const normalized = normalizeStack(stack)
  const preset = EXPORT_FONT_OPTIONS.find((option) => normalizeStack(option.stack) === normalized)
  if (preset) return preset.id
  const first = stack.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? ''
  // 老对象/默认文字的栈常是第一项字族的简写（如 "Microsoft YaHei, PingFang SC, sans-serif"），
  // 按首字族再对一遍，避免把「微软雅黑」认成自定义字体。
  const byFamily = EXPORT_FONT_OPTIONS.find(
    (option) => normalizeStack(option.stack.split(',')[0] ?? '') === normalizeStack(first),
  )
  if (byFamily) return byFamily.id
  return customFontId(first) || EXPORT_FONT_OPTIONS[0].id
}

/** 任意 CSS 颜色 → `#rrggbb`（解析失败回落到 fallback） */
export function colorToHex(value: unknown, fallback = '#ffffff'): string {
  if (typeof value !== 'string') return fallback
  const color = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`.toLowerCase()
  }
  const matched = color.match(/^rgba?\(([^)]+)\)$/i)
  if (matched) {
    const parts = matched[1].split(',').map((part) => Number(part.trim()))
    if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
      const hex = parts
        .slice(0, 3)
        .map((part) => Math.round(clamp(part, 0, 255)).toString(16).padStart(2, '0'))
        .join('')
      return `#${hex}`
    }
  }
  return fallback
}

/** 颜色的透明度（rgba 第四位；hex 与不透明颜色返回 fallback） */
export function colorAlpha(value: unknown, fallback = 1): number {
  if (typeof value !== 'string') return fallback
  const matched = value.trim().match(/^rgba?\(([^)]+)\)$/i)
  if (!matched) return fallback
  const parts = matched[1].split(',').map((part) => Number(part.trim()))
  if (parts.length < 4 || !Number.isFinite(parts[3])) return fallback
  return clamp(parts[3], 0, 1)
}

/** `#rrggbb` + 透明度 → rgba 字符串（fill/stroke/shadow/bg 各自带透明度） */
export function withAlpha(hex: string, alpha: number): string {
  const color = colorToHex(hex)
  const r = Number.parseInt(color.slice(1, 3), 16)
  const g = Number.parseInt(color.slice(3, 5), 16)
  const b = Number.parseInt(color.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`
}

function isBold(weight: string | number | undefined): boolean {
  if (typeof weight === 'number') return weight >= 600
  if (typeof weight === 'string') return weight === 'bold' || Number(weight) >= 600
  return false
}

/**
 * 从 fabric 文字读出一份图层快照。
 *
 * 字号基准是**画布宽度**（backstore = 原图像素），与导出水印的「% 图宽」同一口径；
 * 颜色透明度拆到各自的 rgba 通道，保证 fill / 描边 / 阴影 / 底衬互不影响。
 */
export function styleFromTextObject(
  object: TextObjectLike,
  canvasWidth: number,
  fallback: LongExportTextLayer,
): LongExportTextLayer {
  const fontSize = Number(object.fontSize) || (canvasWidth * fallback.fontSizePct) / 100
  const strokeWidth = Number(object.strokeWidth) || 0
  const shadow = object.shadow ?? null
  const hasShadow = Boolean(shadow)
  const shadowOffset = Math.abs(Number(shadow?.offsetY) || 0) || Math.abs(Number(shadow?.offsetX) || 0)
  const next: LongExportTextLayer = {
    ...fallback,
    fontFamily: fontIdFromStack(object.fontFamily),
    fontSizePct: canvasWidth ? clamp((fontSize / canvasWidth) * 100, 0.2, 40) : fallback.fontSizePct,
    color: colorToHex(object.fill, fallback.color),
    opacity: colorAlpha(object.fill, fallback.opacity),
    bold: isBold(object.fontWeight),
    strokeEnabled: Boolean(object.stroke) && strokeWidth > 0,
    strokeColor: colorToHex(object.stroke, fallback.strokeColor),
    strokeOpacity: colorAlpha(object.stroke, fallback.strokeOpacity),
    strokeWidthPct: fontSize ? clamp(strokeWidth / fontSize, 0, 0.4) : fallback.strokeWidthPct,
    shadowEnabled: hasShadow,
    shadowColor: colorToHex(shadow?.color, fallback.shadowColor),
    shadowOpacity: colorAlpha(shadow?.color, fallback.shadowOpacity),
    shadowOffsetPct: fontSize ? clamp(shadowOffset / fontSize, 0, 0.4) : fallback.shadowOffsetPct,
    shadowBlurPct: fontSize
      ? clamp((Number(shadow?.blur) || 0) / fontSize, 0, 0.6)
      : fallback.shadowBlurPct,
    bgEnabled: Boolean(object.textBackgroundColor),
    bgColor: colorToHex(object.textBackgroundColor, fallback.bgColor),
    bgOpacity: colorAlpha(object.textBackgroundColor, fallback.bgOpacity),
    rotation: Math.round(Number(object.angle) || 0),
  }
  return next
}

/**
 * 把图层参数写回 fabric 文字。
 *
 * 说明：
 * - 描边宽度、阴影偏移/模糊都按字号比例换算，跟着字号一起变；
 * - 底衬用 fabric 原生 `textBackgroundColor`（逐行纯色），无内距/圆角；
 * - 背景开启时不再挂阴影 —— fabric 文字底衬渲染会主动移除阴影（原生限制）。
 */
export function applyLayerToTextObject(
  layer: LongExportTextLayer,
  object: TextObjectLike,
  canvasWidth: number,
  ShadowCtor: ShadowCtor,
): void {
  const fontSize = Math.max(1, Math.round((layer.fontSizePct / 100) * canvasWidth))
  const strokeWidth = layer.strokeEnabled ? Math.max(0, fontSize * layer.strokeWidthPct) : 0
  const patch: Record<string, unknown> = {
    fontFamily: fontOption(layer.fontFamily).stack,
    fontWeight: layer.bold ? '700' : '400',
    fontSize,
    fill: withAlpha(layer.color, layer.opacity),
    stroke: layer.strokeEnabled && strokeWidth > 0
      ? withAlpha(layer.strokeColor, layer.strokeOpacity)
      : null,
    strokeWidth,
    paintFirst: 'stroke',
    textBackgroundColor: layer.bgEnabled
      ? withAlpha(layer.bgColor, layer.bgOpacity)
      : '',
    angle: layer.rotation,
    shadow: layer.shadowEnabled && !layer.bgEnabled
      ? new ShadowCtor({
          color: withAlpha(layer.shadowColor, layer.shadowOpacity),
          offsetX: fontSize * layer.shadowOffsetPct,
          offsetY: fontSize * layer.shadowOffsetPct,
          blur: fontSize * layer.shadowBlurPct,
        })
      : null,
  }
  object.set(patch)
  object.setCoords()
}

/**
 * 拖角缩放 → 烘焙进字号。
 *
 * 导出水印拖四角改的是「字号 %」，自由编辑的 fabric 默认改 `scaleX/scaleY`。
 * 不烘焙的话面板里的字号不会跟着变，下次在面板里一调字号文字就跳回原大小。
 * 烘焙期间保持对象中心不动，手感与缩放前一致。
 */
export function bakeTextScale(object: TextObjectLike): boolean {
  const scaleX = Number(object.scaleX) || 1
  const scaleY = Number(object.scaleY) || 1
  if (Math.abs(scaleX - 1) < 1e-4 && Math.abs(scaleY - 1) < 1e-4) return false
  const factor = Math.max(scaleX, scaleY)
  const fontSize = Number(object.fontSize) || 0
  if (!fontSize) return false

  const before = object.getBoundingRect()
  const centerX = before.left + before.width / 2
  const centerY = before.top + before.height / 2
  const shadow = object.shadow
  // 阴影是 fabric.Shadow 实例：直接改字段，不重建（避免把实例换成普通对象）
  if (shadow) {
    shadow.offsetX = (Number(shadow.offsetX) || 0) * factor
    shadow.offsetY = (Number(shadow.offsetY) || 0) * factor
    shadow.blur = (Number(shadow.blur) || 0) * factor
  }
  object.set({
    scaleX: 1,
    scaleY: 1,
    fontSize: fontSize * factor,
    strokeWidth: (Number(object.strokeWidth) || 0) * factor,
  })
  object.setCoords()
  const after = object.getBoundingRect()
  const nextCenterX = after.left + after.width / 2
  const nextCenterY = after.top + after.height / 2
  object.set({
    left: (object.left ?? 0) + (centerX - nextCenterX),
    top: (object.top ?? 0) + (centerY - nextCenterY),
  })
  object.setCoords()
  return true
}

/**
 * 九宫格吸附 → 文字中心点（画布像素坐标）。
 *
 * 边距按画布宽/高的百分比算，和导出水印的 `marginXPct/marginYPct` 同口径。
 */
export function resolveAnchorCenter(
  layer: LongExportTextLayer,
  canvas: CanvasExtent,
  box: { w: number; h: number },
): { x: number; y: number } {
  const marginX = (layer.marginXPct / 100) * canvas.w
  const marginY = (layer.marginYPct / 100) * canvas.h
  let x = canvas.w / 2
  if (layer.anchor.endsWith('left')) x = marginX + box.w / 2
  else if (layer.anchor.endsWith('right')) x = canvas.w - marginX - box.w / 2
  let y = canvas.h / 2
  if (layer.anchor.startsWith('top')) y = marginY + box.h / 2
  else if (layer.anchor.startsWith('bottom')) y = canvas.h - marginY - box.h / 2
  return { x, y }
}
