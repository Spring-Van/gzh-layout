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

/**
 * 自定义尺寸的安全边界（按生图接口约定）。
 *
 * 宽高必须是 16 的倍数；最长边 ≤ 3840；长宽比 ≤ 3:1；
 * 总像素在 655,360（约 1024×640）到 8,294,400（3840×2160）之间。
 */
export const SIZE_LIMITS = {
  /** 宽高步进：必须是 16 的倍数 */
  step: 16,
  /** 绝对下限，防止极小值 */
  minLongEdge: 512,
  /** 最长边上限 */
  maxLongEdge: 3840,
  /** 最小总像素 */
  minPixels: 655_360,
  /** 最大总像素 */
  maxPixels: 8_294_400,
  /** 长宽比上限（3:1） */
  maxAspectRatio: 3,
} as const

/**
 * 常用比例 × 基准分辨率的推荐像素。
 *
 * 直接用查表值，而不是「长边换算」，避免 16:9 / 4:3 等比例出现 4096x2304、
 * 4320x3240 这类非标尺寸被接口拒绝或二次缩放。
 */
export const RATIO_PRESET_SIZES: Record<string, Record<string, { width: number; height: number }>> = {
  '1:1': {
    '1K': { width: 1024, height: 1024 },
    '2K': { width: 2048, height: 2048 },
    '4K': { width: 2880, height: 2880 },
  },
  '16:9': {
    '1K': { width: 1280, height: 720 },
    '2K': { width: 2560, height: 1440 },
    '4K': { width: 3840, height: 2160 },
  },
  '9:16': {
    '1K': { width: 720, height: 1280 },
    '2K': { width: 1440, height: 2560 },
    '4K': { width: 2160, height: 3840 },
  },
  '3:2': {
    '1K': { width: 1536, height: 1024 },
    '2K': { width: 2160, height: 1440 },
    '4K': { width: 3456, height: 2304 },
  },
  '2:3': {
    '1K': { width: 1024, height: 1536 },
    '2K': { width: 1440, height: 2160 },
    '4K': { width: 2304, height: 3456 },
  },
  '4:3': {
    '1K': { width: 1024, height: 768 },
    '2K': { width: 2048, height: 1536 },
    '4K': { width: 3200, height: 2400 },
  },
  // 表格未列 3:4，按 4:3 的镜像补齐，保证默认竖版封面有标准尺寸
  '3:4': {
    '1K': { width: 768, height: 1024 },
    '2K': { width: 1536, height: 2048 },
    '4K': { width: 2400, height: 3200 },
  },
  '21:9': {
    '1K': { width: 1280, height: 544 },
    '2K': { width: 2560, height: 1088 },
    '4K': { width: 3840, height: 1600 },
  },
}

/** 未命中比例表时的兜底长边（1K/2K/4K） */
export const PRESET_LONG_EDGE: Record<string, number> = {
  '1K': 1024,
  '2K': 2048,
  '4K': 3840,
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

/** 对齐到 16 后再次校正总像素，避免四舍五入刚好越界 */
function alignWithLimits(width: number, height: number): { width: number; height: number } {
  const step = SIZE_LIMITS.step
  let w = alignToStep(width, step)
  let h = alignToStep(height, step)

  for (let i = 0; i < 8 && w * h < SIZE_LIMITS.minPixels; i++) {
    if (w >= h) w += step
    else h += step
  }
  for (let i = 0; i < 8 && w * h > SIZE_LIMITS.maxPixels; i++) {
    if (w >= h) w -= step
    else h -= step
  }

  return { width: w, height: h }
}

/** 把比例收敛到 3:1 以内（超宽/超高时压缩短边） */
function clampAspectRatio(width: number, height: number): { width: number; height: number } {
  const maxRatio = SIZE_LIMITS.maxAspectRatio
  if (width > height * maxRatio) return { width: height * maxRatio, height }
  if (height > width * maxRatio) return { width, height: width * maxRatio }
  return { width, height }
}

/** 按边界缩放，保证比例/长边/总像素都在允许范围内 */
function clampToLimits(width: number, height: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: SIZE_LIMITS.minLongEdge, height: SIZE_LIMITS.minLongEdge }
  }

  let { width: w, height: h } = clampAspectRatio(width, height)
  const limits = SIZE_LIMITS

  // 长边上下限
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

  // 总像素上下限
  const pixels = w * h
  if (pixels > limits.maxPixels) {
    const scale = Math.sqrt(limits.maxPixels / pixels)
    w *= scale
    h *= scale
  } else if (pixels < limits.minPixels) {
    const scale = Math.sqrt(limits.minPixels / pixels)
    w *= scale
    h *= scale
  }

  // 缩放后极端比例仍可能越界，再兜一次比例约束
  ;({ width: w, height: h } = clampAspectRatio(w, h))
  return { width: w, height: h }
}

/** 比例字符串归一化：6:9 → 2:3，便于命中推荐尺寸表 */
function normalizeRatioKey(ratio?: string): string {
  const { rw, rh } = parseRatio(ratio)
  if (Number.isInteger(rw) && Number.isInteger(rh)) {
    const divisor = gcd(rw, rh)
    return `${rw / divisor}:${rh / divisor}`
  }
  return `${rw}:${rh}`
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
    const { width, height } = alignWithLimits(clamped.width, clamped.height)
    const normalized = width !== inputWidth || height !== inputHeight
    return {
      mode,
      preset: presetForSize(width, height),
      ratio: ratioFromSize(width, height),
      width,
      height,
      label: `${width}x${height}`,
      normalized,
      note: normalized
        ? `已从 ${inputWidth}x${inputHeight} 规整为 ${width}x${height}（16 的倍数、比例 ≤ 3:1、长边与总像素受限）`
        : undefined,
    }
  }

  const ratioInput = (config.ratio || '1:1').trim()
  // 先按原文命中（21:9 约分后是 7:3，不能直接归一化掉），再退回归一化比例
  const ratio = RATIO_PRESET_SIZES[ratioInput] ? ratioInput : normalizeRatioKey(ratioInput)
  const preset = (config.preset || DEFAULT_PRESETS[1]).toUpperCase()

  // 常用比例直接查表，得到接口推荐的标尺寸
  const recommended = RATIO_PRESET_SIZES[ratio]?.[preset]
  if (recommended) {
    return {
      mode,
      preset,
      ratio,
      width: recommended.width,
      height: recommended.height,
      label: `${ratio} · ${recommended.width}x${recommended.height}`,
      normalized: false,
    }
  }

  // 自定义比例：按预设长边换算后，再套用统一安全边界
  const raw = sizeFromRatio(ratio, presetLongEdge(preset))
  const clamped = clampToLimits(raw.width, raw.height)
  const { width, height } = alignWithLimits(clamped.width, clamped.height)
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

/** 长边像素 → 最接近的预设名（按方形像素量估算，兼容调用方只拿到长边的场景） */
export function presetForLongEdge(longEdge: number): string {
  return presetForSize(longEdge, longEdge)
}

/** 各预设的参考像素量，用于把自定义尺寸吸附到最近的 1K/2K/4K */
const PRESET_PIXEL_REFERENCE: Record<string, number> = {
  '1K': 1024 * 1024,
  '2K': 2048 * 2048,
  '4K': 3840 * 2160,
}

/** 宽高 → 最接近的预设名（按总像素量比较） */
function presetForSize(width: number, height: number): string {
  const pixels = Math.max(1, width * height)
  let best = DEFAULT_PRESETS[0]
  let bestDiff = Infinity
  for (const preset of DEFAULT_PRESETS) {
    const diff = Math.abs(pixels - PRESET_PIXEL_REFERENCE[preset])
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
