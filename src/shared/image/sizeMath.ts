/**
 * 生图尺寸计算与规整。
 *
 * 目标：把「1K/2K/4K + 比例」或「自定义宽高」统一换算成发送给接口的像素，
 * 并在自定义宽高时按模型安全范围做规整（16 的倍数、长边上下限、总像素上限）。
 * 纯函数，不依赖 Vue / store，便于单测。
 */

/** 尺寸模式 */
export type SizeMode = 'auto' | 'ratio' | 'custom'

/** 尺寸规整结果 */
export interface ResolvedSize {
  mode: SizeMode
  /** 基准分辨率预设（1K/2K/4K），auto 时为 undefined */
  preset?: string
  /** 比例（如 2:3）；自定义模式由宽高反推 */
  ratio: string
  /** 最终宽高；auto 模式为 undefined（交给接口决定） */
  width?: number
  height?: number
  /** 展示文案：2:3 · 1440x2160 / 自动 */
  label: string
  /** 自定义宽高是否被规整过 */
  normalized: boolean
  /** 规整说明，例如「宽 1500 已对齐到 1504」 */
  note?: string
}

/** 自定义尺寸的安全边界（主流中转站/gpt-image 类模型都可接受） */
export const SIZE_LIMITS = {
  minLongEdge: 512,
  maxLongEdge: 6144,
  maxPixels: 20_000_000,
  step: 16,
} as const

/** 基准分辨率 → 长边像素（2K 与参考项目一致：2:3 时为 1440x2160） */
export const PRESET_LONG_EDGE: Record<string, number> = {
  '1K': 1088,
  '2K': 2160,
  '4K': 4320,
}

/** 没有模型配置时的兜底预设 */
export const DEFAULT_PRESETS = ['1K', '2K', '4K']

/** 没有模型配置时的兜底比例（与参考项目的比例网格一致） */
export const DEFAULT_RATIOS = ['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4', '21:9']

/** 逗号/空格分隔的配置字符串 → 列表（模型配置里 resolutions / aspectRatios 就是这种格式） */
export function parseOptionList(value?: string): string[] {
  if (!value) return []
  return value
    .split(/[,，\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

/** 解析比例字符串，非法时回退 1:1 */
export function parseRatio(ratio?: string): { rw: number; rh: number } {
  const match = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(ratio?.trim() || '')
  if (!match) return { rw: 1, rh: 1 }
  const rw = Number(match[1])
  const rh = Number(match[2])
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
    return { rw: 1, rh: 1 }
  }
  return { rw, rh }
}

/** 根据宽高反推最简比例，如 1440x2160 → 2:3 */
export function ratioFromSize(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '1:1'
  const divisor = gcd(Math.round(width), Math.round(height))
  return `${Math.round(width) / divisor}:${Math.round(height) / divisor}`
}

/** 预设 → 最接近的长边像素；未知预设按 2K 处理 */
function presetLongEdge(preset?: string): number {
  if (!preset) return PRESET_LONG_EDGE['2K']
  return PRESET_LONG_EDGE[preset.toUpperCase()] ?? PRESET_LONG_EDGE['2K']
}

/** 宽高比 → 指定长边的像素（长边由比例中较大的一边承担） */
function sizeFromRatio(ratio: string, longEdge: number): { width: number; height: number } {
  const { rw, rh } = parseRatio(ratio)
  if (rw >= rh) {
    return { width: longEdge, height: (longEdge * rh) / rw }
  }
  return { width: (longEdge * rw) / rh, height: longEdge }
}

/** 对齐到 step 的倍数 */
function alignToStep(value: number, step: number): number {
  return Math.max(step, Math.round(value / step) * step)
}

/** 按安全范围缩放，保证长边/总像素都不越界 */
function clampToLimits(width: number, height: number): { width: number; height: number } {
  let w = width
  let h = height
  const limits = SIZE_LIMITS

  const longEdge = Math.max(w, h)
  if (longEdge > limits.maxLongEdge) {
    const scale = limits.maxLongEdge / longEdge
    w *= scale
    h *= scale
  } else if (longEdge < limits.minLongEdge) {
    const scale = limits.minLongEdge / longEdge
    w *= scale
    h *= scale
  }

  const pixels = w * h
  if (pixels > limits.maxPixels) {
    const scale = Math.sqrt(limits.maxPixels / pixels)
    w *= scale
    h *= scale
  }
  return { width: w, height: h }
}

/**
 * 计算最终尺寸。
 *
 * @param config.mode 尺寸模式
 * @param config.preset 基准分辨率（1K/2K/4K）
 * @param config.ratio 比例
 * @param config.customWidth 自定义宽度
 * @param config.customHeight 自定义高度
 * @returns 规整后的尺寸与展示文案
 */
export function resolveSize(config: {
  mode: SizeMode
  preset?: string
  ratio?: string
  customWidth?: number
  customHeight?: number
}): ResolvedSize {
  const mode = config.mode

  if (mode === 'auto') {
    return {
      mode,
      preset: undefined,
      ratio: config.ratio || '1:1',
      label: '自动（由模型决定）',
      normalized: false,
    }
  }

  if (mode === 'custom') {
    const inputWidth = Math.max(SIZE_LIMITS.step, Math.round(config.customWidth || 0))
    const inputHeight = Math.max(SIZE_LIMITS.step, Math.round(config.customHeight || 0))
    const clamped = clampToLimits(inputWidth, inputHeight)
    const width = alignToStep(clamped.width, SIZE_LIMITS.step)
    const height = alignToStep(clamped.height, SIZE_LIMITS.step)
    const normalized = width !== inputWidth || height !== inputHeight
    return {
      mode,
      preset: presetForLongEdge(Math.max(width, height)),
      ratio: ratioFromSize(width, height),
      width,
      height,
      label: `${width}x${height}`,
      normalized,
      note: normalized
        ? `已从 ${inputWidth}x${inputHeight} 规整为 ${width}x${height}（16 的倍数、受长边与总像素限制）`
        : undefined,
    }
  }

  const ratio = config.ratio || '1:1'
  const preset = config.preset || DEFAULT_PRESETS[1]
  const raw = sizeFromRatio(ratio, presetLongEdge(preset))
  const clamped = clampToLimits(raw.width, raw.height)
  const width = alignToStep(clamped.width, SIZE_LIMITS.step)
  const height = alignToStep(clamped.height, SIZE_LIMITS.step)
  return {
    mode,
    preset,
    ratio,
    width,
    height,
    label: `${ratio} · ${width}x${height}`,
    normalized: Math.abs(width - raw.width) > 1 || Math.abs(height - raw.height) > 1,
  }
}

/** 长边像素 → 最接近的预设名（自定义宽高时用来提示基准分辨率） */
export function presetForLongEdge(longEdge: number): string {
  let best = DEFAULT_PRESETS[0]
  let bestDiff = Infinity
  for (const preset of DEFAULT_PRESETS) {
    const diff = Math.abs(PRESET_LONG_EDGE[preset] - longEdge)
    if (diff < bestDiff) {
      best = preset
      bestDiff = diff
    }
  }
  return best
}

/** 最大公约数 */
function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y) {
    const temp = y
    y = x % y
    x = temp
  }
  return x || 1
}
