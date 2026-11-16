/**
 * 长篇「导出发布」的纯函数层：设置归一化、叠加层几何、叠加层 SVG、时间戳与文件名规划。
 *
 * 🔴 这个文件**只放纯函数**（不 import 任何渲染层东西），因为主进程的导出渲染器也 import 它 ——
 * 预览时浏览器画的 SVG 与导出时 sharp 栅格化的是**同一段 SVG**，两边坐标才能严格对齐。
 * 唯一的依赖是类型（`import type`，编译后擦除）。
 *
 * 所有尺寸都是**相对图片宽度**的百分比：同一批成图分辨率可能不同，写死像素会让水印在大图上变小、
 * 小图上变大。这里统一在「图片像素空间」里算绝对值，再由调用方按原始分辨率栅格化 / 按显示尺寸缩放。
 */

import type {
  LongExportAnchor,
  LongExportCanvas,
  LongExportCanvasRatio,
  LongExportCover,
  LongExportPageNumber,
  LongExportPosition,
  LongExportSanitize,
  LongExportSanitizeProfile,
  LongExportSettings,
  LongExportTextLayer,
  LongExportTexture,
  LongExportWatermark,
  LongExportWatermarkRandom,
} from '../types'
import { isCoverRatio } from './coverLayoutTemplates'

/**
 * 类型从这里再导出一遍：主进程与组件都只需 import 这一个模块，
 * 不必同时记住「类型在 types、函数在 utils」。
 */
export type {
  LongExportAnchor,
  LongExportCanvas,
  LongExportCanvasRatio,
  LongExportCover,
  LongExportCoverRatio,
  LongExportPageNumber,
  LongExportPosition,
  LongExportSanitize,
  LongExportSanitizeProfile,
  LongExportSettings,
  LongExportTextLayer,
  LongExportTexture,
  LongExportWatermark,
  LongExportWatermarkRandom,
} from '../types'

/** 行高（相对字号） */
export const EXPORT_LINE_HEIGHT = 1.32

/**
 * 字形墨迹高度 ÷ 字号。
 *
 * 汉字字面（em 框里的实际墨迹）大约占 0.88~0.9em，留 0.92 让框比墨迹略松一点点。
 * 拉丁字母 / 符号（© 之类）比这矮，但混排时以汉字为准才不会把字切掉。
 */
export const EXPORT_INK_RATIO = 0.92

/**
 * 字形墨迹高度（**不含行高留白**）。
 *
 * 文字块高度 = 行高 1.32em × 行数，首末行上下各留 0.16em 的空气。
 * 底衬与选中框若照文字块画，上下留白就会比左右多 0.16em —— 框看着是「扁的、上下特别松」；
 * 而左右只是底衬内距。改用墨迹高度算，四边留白才一致。
 */
export function textInkHeight(lineCount: number, fontSize: number, lineHeight: number): number {
  const n = Math.max(1, Math.floor(lineCount))
  return fontSize * EXPORT_INK_RATIO + (n - 1) * lineHeight
}

/**
 * 字形墨迹宽度（给估算值补一点余量）。
 *
 * `estimateTextWidth` 按字宽表累加 advance，但**字形墨迹会略微超出 advance**
 * （`©` 这类宽符号尤其明显）：`© 作者名` 实测墨迹 4.0em 左右，advance 合计 4.1em 已经够，
 * 但仍补 0.08em（左右各 0.04em）压住其余字体的零头 —— 宁可框松一点，也不能切进字形。
 */
export function textInkWidth(blockWidth: number, fontSize: number): number {
  return blockWidth + fontSize * 0.08
}

/**
 * 字体度量表（**实测值**，em = 100px 量出来的宽度 ÷ 100）。
 *
 * 为什么不再用「字符类别 × 一个统一系数」：中文字体里的半角字形并不按拉丁比例排版 ——
 * 雅黑数字统一 0.586em，而旧模型把 `1` 归进窄字符算 0.3em；一段 20 位数字的版权水印，
 * 估算比实际窄 6em，框就明显框不住字（用户看到的「文字顶出选中框」）。
 * 逐字宽表只对比例字体（雅黑 / 衬线）需要；黑体、宋体、楷体、仿宋的半角一律 0.5em，
 * 等宽一律 0.55em，用一个常数就够。
 */
export interface ExportFontAdvances {
  /** 全角字符（汉字 / 全角标点 / 破折号 / 省略号）宽度，em */
  full: number
  /** 半角 ASCII 兜底宽度（`asciiTable` 没覆盖时用），em */
  ascii: number
  /** 半角 ASCII（0x20~0x7E）逐字宽度，千分之一 em；比例字体必须逐字才准 */
  asciiTable?: number[]
  /** 非 ASCII 的半角符号（© ® ★ ● ¥）宽度，em */
  symbol: number
  /** 加粗后**半角**字符的放大系数（全角汉字加粗基本不变宽） */
  bold: number
}

/**
 * 可选字体。
 *
 * `stack` 是给 SVG 的 font-family —— 🔴 必须**单引号包**属性，里面的双引号是给 CSS 的回退列表。
 * `advances` 决定底衬色块宽度、选中框、折行宽度与左右对齐基准：估窄了字顶出框，
 * 估宽了框松垮垮，所以按实测表算。
 */
export interface ExportFontOption {
  id: string
  label: string
  stack: string
  advances: ExportFontAdvances
}

/** 雅黑半角逐字宽（0x20~0x7E）：比例字母 + 统一 0.586 的数字 */
const YAHEI_ASCII = [
  296, 313, 436, 638, 586, 890, 870, 256, 334, 334, 455, 742, 241, 433, 241, 427,
  586, 586, 586, 586, 586, 586, 586, 586, 586, 586, 241, 241, 742, 742, 742, 483,
  1031, 704, 627, 669, 762, 550, 531, 744, 773, 294, 396, 635, 513, 977, 813, 815,
  612, 815, 653, 577, 573, 747, 676, 1018, 645, 604, 620, 334, 416, 334, 742, 448,
  295, 553, 639, 501, 640, 567, 347, 640, 616, 266, 267, 544, 266, 937, 616, 636,
  639, 640, 382, 463, 373, 616, 525, 790, 507, 529, 492, 334, 269, 334, 742,
]

/** Georgia 半角逐字宽（0x20~0x7E）：数字不等宽（1 = 0.43，0 = 0.61），必须逐字 */
const GEORGIA_ASCII = [
  241, 331, 412, 643, 610, 817, 710, 215, 375, 375, 472, 643, 270, 374, 270, 469,
  614, 430, 559, 552, 565, 528, 566, 502, 596, 566, 313, 313, 643, 643, 643, 479,
  929, 671, 654, 642, 749, 653, 599, 725, 815, 390, 518, 694, 604, 927, 767, 744,
  610, 744, 702, 561, 619, 756, 667, 976, 710, 615, 602, 375, 469, 375, 643, 643,
  500, 504, 560, 454, 574, 483, 325, 509, 582, 293, 292, 536, 286, 881, 591, 539,
  571, 560, 410, 432, 345, 575, 497, 737, 505, 492, 444, 430, 375, 430, 643,
]

export const EXPORT_FONT_OPTIONS: ExportFontOption[] = [
  {
    id: 'yahei',
    label: '微软雅黑',
    stack: '"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif',
    advances: { full: 1, ascii: 0.586, asciiTable: YAHEI_ASCII, symbol: 0.8, bold: 1.05 },
  },
  {
    id: 'heiti',
    label: '黑体',
    stack: '"SimHei","Heiti SC","Microsoft YaHei",sans-serif',
    advances: { full: 1, ascii: 0.5, symbol: 0.92, bold: 1 },
  },
  {
    id: 'yuanti',
    label: '圆体',
    stack: '"Yuanti SC","YouYuan","Microsoft YaHei",sans-serif',
    advances: { full: 1, ascii: 0.55, symbol: 0.86, bold: 1.03 },
  },
  {
    id: 'smiley',
    label: '得意黑',
    stack: '"Smiley Sans","Source Han Sans SC","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
    advances: { full: 1, ascii: 0.52, symbol: 0.8, bold: 1 },
  },
  {
    id: 'sourcehan',
    label: '思源黑体',
    stack: '"Source Han Sans SC","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
    advances: { full: 1, ascii: 0.55, symbol: 0.8, bold: 1.03 },
  },
  {
    id: 'songti',
    label: '宋体',
    stack: '"SimSun","Songti SC","Noto Serif SC",serif',
    advances: { full: 1, ascii: 0.5, symbol: 0.8, bold: 1.04 },
  },
  {
    id: 'notoserif',
    label: '思源宋体',
    stack: '"Source Han Serif SC","Noto Serif SC","Songti SC","SimSun",serif',
    advances: { full: 1, ascii: 0.55, symbol: 0.8, bold: 1.06 },
  },
  {
    id: 'kaiti',
    label: '楷体',
    stack: '"KaiTi","Kaiti SC","STKaiti",serif',
    advances: { full: 1, ascii: 0.5, symbol: 0.9, bold: 1 },
  },
  {
    id: 'xingkai',
    label: '行楷',
    stack: '"Xingkai SC","STXingkai","Hanzipen SC","KaiTi",cursive',
    advances: { full: 1, ascii: 0.5, symbol: 0.9, bold: 1 },
  },
  {
    id: 'fangsong',
    label: '仿宋',
    stack: '"FangSong","STFangsong",serif',
    advances: { full: 1, ascii: 0.5, symbol: 0.9, bold: 1 },
  },
  {
    id: 'serif',
    label: '衬线',
    stack: 'Georgia,"Times New Roman",serif',
    advances: { full: 1, ascii: 0.55, asciiTable: GEORGIA_ASCII, symbol: 0.74, bold: 1.12 },
  },
  {
    id: 'mono',
    label: '等宽',
    stack: 'Consolas,"Courier New",monospace',
    advances: { full: 1, ascii: 0.55, symbol: 0.63, bold: 1 },
  },
]

/**
 * 自定义字体 id 前缀，例如 `custom:霞鹜文楷`。
 *
 * 存的是**本机字体名**，不做任何下载：预览由 Chromium 解析，
 * 最终成图由主进程的 sharp 解析，两边都只认系统已安装的字体。
 */
export const EXPORT_CUSTOM_FONT_PREFIX = 'custom:'

/**
 * 自定义字体的通用字宽估算。
 *
 * 任意字体都可能被填进来，拿不到实测表，只能按常见中文黑体/圆体的比例给一组温和估值。
 * 宁可估宽一点（框略松），也不能估窄 —— 估窄会让文字顶出底衬和选中框。
 */
const GENERIC_FONT_ADVANCES: ExportFontAdvances = { full: 1, ascii: 0.55, symbol: 0.82, bold: 1.04 }

/**
 * 字体名净化。
 *
 * SVG 的 `font-family` 用单引号包属性，名字里一旦出现引号 / 尖括号 / `&` / 反斜杠，
 * 属性会被提前截断，导出的整段 SVG 直接失效。顺带压掉连续空白并限长。
 */
export function sanitizeFontFamilyName(raw: string): string {
  return raw.replace(/["'<>&\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48)
}

/** 字体名 → 自定义字体 id（空名返回空串） */
export function customFontId(name: string): string {
  const clean = sanitizeFontFamilyName(name)
  return clean ? `${EXPORT_CUSTOM_FONT_PREFIX}${clean}` : ''
}

/** 自定义字体 id → 字体名（不是自定义字体时返回空串） */
export function customFontName(id?: string): string {
  if (!id?.startsWith(EXPORT_CUSTOM_FONT_PREFIX)) return ''
  return sanitizeFontFamilyName(id.slice(EXPORT_CUSTOM_FONT_PREFIX.length))
}

/** 自定义字体 → 渲染项。后面挂系统兜底：只带拉丁字形的字体遇到汉字时不会掉成方框 */
function customFontOption(name: string): ExportFontOption {
  const clean = sanitizeFontFamilyName(name)
  return {
    id: `${EXPORT_CUSTOM_FONT_PREFIX}${clean}`,
    label: clean,
    stack: `"${clean}","Microsoft YaHei","PingFang SC",sans-serif`,
    advances: GENERIC_FONT_ADVANCES,
  }
}

/** 默认字体栈（等于第一项，留给老代码 / 单测直接用） */
export const EXPORT_FONT_STACK = EXPORT_FONT_OPTIONS[0].stack

// ============================================================
// 画布背景：输出尺寸 + 图片位置
// ============================================================

export interface ExportCanvasRatioOption {
  value: LongExportCanvasRatio
  label: string
  /** 宽 ÷ 高；`original` 为 null（跟随原图） */
  ratio: number | null
}

export const EXPORT_CANVAS_RATIOS: ExportCanvasRatioOption[] = [
  { value: 'original', label: '跟随原图', ratio: null },
  { value: '3:4', label: '3 : 4 竖版', ratio: 3 / 4 },
  { value: '4:3', label: '4 : 3 横版', ratio: 4 / 3 },
  { value: '1:1', label: '1 : 1 方图', ratio: 1 },
  { value: '9:16', label: '9 : 16 长图', ratio: 9 / 16 },
  { value: '16:9', label: '16 : 9 宽屏', ratio: 16 / 9 },
]

export function canvasRatioOption(ratio: LongExportCanvasRatio): ExportCanvasRatioOption {
  return EXPORT_CANVAS_RATIOS.find((item) => item.value === ratio) ?? EXPORT_CANVAS_RATIOS[0]
}

export interface LongExportCanvasLayout {
  /** 输出画布尺寸（= 导出图的最终尺寸） */
  width: number
  height: number
  /** 图片**未旋转**时的矩形（左上角 + 尺寸）——CSS 用它定位，再绕中心转 */
  image: { x: number; y: number; width: number; height: number }
  /** 图片中心（旋转轴心 / 拖动与命中基准） */
  centerX: number
  centerY: number
  /** 实际生效的旋转角度（画布未启用时恒为 0） */
  rotation: number
  /** 旋转后外接盒（左上角 + 尺寸）：夹边、命中、缩放上限都按它算 */
  bounds: { x: number; y: number; width: number; height: number }
  /** 图片圆角（像素） */
  radius: number
  /** 描边宽度（像素，沿圆角外扩一圈） */
  borderWidth: number
  /** 投影模糊半径（像素，sigma） */
  shadowBlur: number
  /** 投影纵向偏移（像素） */
  shadowOffsetY: number
}

/** 角度归一到 -180~180（180 与 -180 等价，取正例） */
export function normalizeRotation(value: number): number {
  if (!Number.isFinite(value)) return 0
  let next = value % 360
  if (next > 180) next -= 360
  if (next < -180) next += 360
  return Math.round(next)
}

/** 矩形绕中心旋转后的外接盒尺寸 */
export function rotatedImageBox(width: number, height: number, rotation: number): { width: number; height: number } {
  const rad = (rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  return {
    width: width * cos + height * sin,
    height: width * sin + height * cos,
  }
}

/** 输出画布尺寸：与 imageScale / 旋转无关，只由原图和比例决定 */
export function resolveCanvasSize(
  srcWidth: number,
  srcHeight: number,
  canvas: LongExportCanvas | undefined,
): { width: number; height: number } {
  const w = Math.max(1, Math.round(srcWidth))
  const h = Math.max(1, Math.round(srcHeight))
  let width = w
  let height = h
  const ratio = canvas ? canvasRatioOption(canvas.ratio).ratio : null
  if (canvas?.enabled && ratio) {
    const longSide = Math.max(w, h)
    if (ratio <= 1) {
      height = longSide
      width = Math.max(1, Math.round(longSide * ratio))
    } else {
      width = longSide
      height = Math.max(1, Math.round(longSide / ratio))
    }
  }
  return { width, height }
}

/**
 * 原图尺寸 + 画布设置 → 输出尺寸与图片位置。
 *
 * 🔴 **输出尺寸以原图长边为基准**：比例窄（3:4）时按高度定、比例宽（16:9）时按宽度定，
 * 保证「图片 100%」时至少有一个方向铺满且**不放大像素**（放大只会变糊）。
 *
 * 图片本身用 `contain + imageScale`：任何比例都不会裁掉画面内容，只会留底色。
 * ⚠️ 等比缩放下留白按画布宽/高各自算，3:4 画布的上下留白会是左右的 4/3 倍 ——
 * 这是几何必然（同比例的图想四边等宽只能变形或裁边），别当 bug 去「修」。
 * 未启用或比例选「跟随原图」时，输出就是原图尺寸，缩小图片后四周露底色 —— 这是
 * 「我只是想给图加个白边」的用法，与选固定比例等价但不多一层换算。
 *
 * 🔴 旋转后还要按**外接盒**再压一次（只缩不放）：转 45° 时外接盒是原来的 1.41 倍，
 * 不压就直接溢到画布外 —— 肉眼看是「转一下就出血」，实际上是被裁了。
 */
export function resolveCanvasLayout(
  srcWidth: number,
  srcHeight: number,
  canvas: LongExportCanvas | undefined,
): LongExportCanvasLayout {
  const w = Math.max(1, Math.round(srcWidth))
  const h = Math.max(1, Math.round(srcHeight))
  const { width, height } = resolveCanvasSize(w, h, canvas)
  const enabled = !!canvas?.enabled

  // 未启用画布时这些参数一律不生效：没有底色，缩小只会露出「无」，等于没意义
  const scale = enabled ? clamp(canvas!.imageScale, 0.3, 1) : 1
  const rotation = enabled ? normalizeRotation(canvas!.rotation ?? 0) : 0
  const borderPct = enabled && canvas!.border ? clamp(canvas!.borderWidthPct, 0, 6) / 100 : 0

  let fit = Math.min(width / w, height / h) * scale
  // 旋转和描边都会撑大外接盒，一起按外接盒压（只缩不放）。
  // 描边是沿四周外扩，所以外框 = 图宽 × (1 + 2 × 百分比)，可以直接乘进尺寸里，不必迭代。
  const framed = 1 + borderPct * 2
  const raw = rotatedImageBox(w * fit * framed, h * fit * framed, rotation)
  const room = Math.min(1, width / Math.max(1, raw.width), height / Math.max(1, raw.height))
  fit *= room

  const imageWidth = Math.max(1, Math.round(w * fit))
  const imageHeight = Math.max(1, Math.round(h * fit))
  // 描边宽度 = 图宽 × 百分比（外扩，不占图片本身）
  const borderWidth = Math.min(borderPct * imageWidth, imageWidth * 0.1)
  const framedWidth = imageWidth + borderWidth * 2
  const framedHeight = imageHeight + borderWidth * 2
  // 外接盒按「含描边」算：选中框、夹边、投影范围都要把相框那一圈包进去
  const box = rotation === 0
    ? { width: framedWidth, height: framedHeight }
    : rotatedImageBox(framedWidth, framedHeight, rotation)

  const offsetX = clamp(enabled ? (canvas!.offsetX ?? 0) : 0, -0.4, 0.4) * width
  const offsetY = clamp(enabled ? (canvas!.offsetY ?? 0) : 0, -0.4, 0.4) * height
  // 先把中心夹进画布，再四舍五入：偏移拉满也不会让图片一半跑出画外
  const centerX = clampCenter(width / 2 + offsetX, box.width, width)
  const centerY = clampCenter(height / 2 + offsetY, box.height, height)

  const x = Math.round(centerX - imageWidth / 2)
  const y = Math.round(centerY - imageHeight / 2)
  const bounds = {
    x: Math.round(centerX - box.width / 2),
    y: Math.round(centerY - box.height / 2),
    width: Math.max(1, Math.round(box.width)),
    height: Math.max(1, Math.round(box.height)),
  }

  // 圆角不能超过短边一半，否则 sharp 的 rx 会把圆角算成畸形
  const radius = enabled
    ? Math.min((clamp(canvas!.radiusPct, 0, 12) / 100) * imageWidth, imageWidth / 2, imageHeight / 2)
    : 0
  const shadowBlur = canvas?.shadow && enabled
    ? (clamp(canvas.shadowBlurPct, 0, 8) / 100) * imageWidth * 0.5
    : 0
  const shadowOffsetY = canvas?.shadow && enabled
    ? (clamp(canvas.shadowOffsetYPct, -4, 8) / 100) * imageWidth
    : 0

  return {
    width,
    height,
    image: { x, y, width: imageWidth, height: imageHeight },
    centerX,
    centerY,
    rotation,
    bounds,
    radius,
    borderWidth,
    shadowBlur,
    shadowOffsetY,
  }
}

/**
 * 图片能放大到多大（imageScale 上限）。
 *
 * `resolveCanvasLayout` 内部会用外接盒把越界部分压回去，所以拖角放大时如果只夹 1，
 * 会出现「拖了但大小不变」的卡顿感。这里先算出真正的上限，拖角时按它夹。
 */
export function maxCanvasImageScale(
  srcWidth: number,
  srcHeight: number,
  canvas: LongExportCanvas | undefined,
): number {
  const w = Math.max(1, Math.round(srcWidth))
  const h = Math.max(1, Math.round(srcHeight))
  const { width, height } = resolveCanvasSize(w, h, canvas)
  const contain = Math.min(width / w, height / h)
  const rotation = canvas?.enabled ? normalizeRotation(canvas.rotation ?? 0) : 0
  const box = rotatedImageBox(w * contain, h * contain, rotation)
  return clamp(Math.min(1, width / Math.max(1, box.width), height / Math.max(1, box.height)), 0.3, 1)
}

/**
 * 把图片偏移夹到合法范围（旋转后外接盒不出画布）。
 * 松手时写回一次就行 —— 拖动过程中不夹，才能跟手。
 */
export function clampImageOffset(
  srcWidth: number,
  srcHeight: number,
  canvas: LongExportCanvas | undefined,
): { offsetX: number; offsetY: number } {
  if (!canvas?.enabled) return { offsetX: 0, offsetY: 0 }
  const layout = resolveCanvasLayout(srcWidth, srcHeight, canvas)
  if (!layout.width || !layout.height) return { offsetX: 0, offsetY: 0 }
  return {
    offsetX: clamp((layout.centerX - layout.width / 2) / layout.width, -0.4, 0.4),
    offsetY: clamp((layout.centerY - layout.height / 2) / layout.height, -0.4, 0.4),
  }
}

/**
 * 图片拖动的中心吸附：偏移落在阈值内就归零（= 图片中心与画布中心重合）。
 *
 * 🔴 判 `offset` 而不是判矩形：旋转绕图片中心，外接盒中心恒等于图片中心，
 * 所以转 45° 之后照样能吸上，不需要额外算外接盒。
 */
export function snapImageOffset(
  offsetX: number,
  offsetY: number,
  thresholdX: number,
  thresholdY: number,
): { offsetX: number; offsetY: number; snappedX: boolean; snappedY: boolean } {
  const snappedX = Math.abs(offsetX) < thresholdX
  const snappedY = Math.abs(offsetY) < thresholdY
  return {
    offsetX: snappedX ? 0 : offsetX,
    offsetY: snappedY ? 0 : offsetY,
    snappedX,
    snappedY,
  }
}

export function fontOption(id?: string): ExportFontOption {
  const custom = customFontName(id)
  if (custom) return customFontOption(custom)
  return EXPORT_FONT_OPTIONS.find((item) => item.id === id) ?? EXPORT_FONT_OPTIONS[0]
}

/**
 * 拖动的「整数停顿」：接近 step 的整数倍时磁吸过去。
 *
 * 所有参数都是百分比（字号 6.7%、缩放 87%、偏移 -12%），拖的时候很难正好停在整数上，
 * 想设 7% 得到 7.04% 很难受。这里在**离整数一步之内**把它吸过去，其余位置保持连续 ——
 * 手感是「经过整数时咔哒一下」，而不是只能按格跳。
 *
 * 返回值按 step 的小数位收口，避免 0.30000000000000004 这类浮点尾巴被写进库里。
 */
export function snapToStep(value: number, step: number, threshold: number): number {
  if (!(step > 0)) return value
  const target = Math.round(value / step) * step
  if (Math.abs(value - target) > threshold) return value
  const digits = Math.max(0, Math.min(6, -Math.floor(Math.log10(step))))
  // `-0` 要收成 `0`：它会被原样写进 JSON、也会显示成「-0%」
  return Number(target.toFixed(digits)) || 0
}

/**
 * 角度吸附：15° → 5° → 1° 三级。
 *
 * 15° 是「摆正/斜 45°」这类常用角度，阈值放宽一点（2.5°）；
 * 5° 是次级刻度（1.2°）；最后一律取整到 1°，保证面板上不会出现 37.4°。
 */
export function snapAngle(angle: number): number {
  const coarse = Math.round(angle / 15) * 15
  if (Math.abs(angle - coarse) < 2.5) return coarse || 0
  const fine = Math.round(angle / 5) * 5
  if (Math.abs(angle - fine) < 1.2) return fine || 0
  return Math.round(angle) || 0
}
/** 九宫格顺序（面板上按这个顺序摆按钮） */
export const EXPORT_ANCHORS: LongExportAnchor[] = [
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
]

export const EXPORT_ANCHOR_LABELS: Record<LongExportAnchor, string> = {
  'top-left': '左上',
  'top-center': '上中',
  'top-right': '右上',
  'middle-left': '左中',
  'middle-center': '居中',
  'middle-right': '右中',
  'bottom-left': '左下',
  'bottom-center': '下中',
  'bottom-right': '右下',
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

/** 规范颜色：只接受 `#rgb` / `#rrggbb`，其余回落 */
function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)
    ? value
    : fallback
}

function anchor(value: unknown, fallback: LongExportAnchor): LongExportAnchor {
  return EXPORT_ANCHORS.includes(value as LongExportAnchor) ? (value as LongExportAnchor) : fallback
}

let layerSeq = 0
/** 图层 id：同一次会话内唯一即可（只用于列表 key 与「当前编辑哪一层」） */
export function createLayerId(): string {
  layerSeq += 1
  return `layer-${Date.now().toString(36)}-${layerSeq}`
}

// ============================================================
// 默认值
// ============================================================

/** 一层文字的默认外观（水印 / 页码的差异只改几个字段） */
export function defaultTextLayer(patch: Partial<LongExportTextLayer> = {}): LongExportTextLayer {
  return {
    id: createLayerId(),
    text: '© 作者名',
    fontFamily: 'yahei',
    fontSizePct: 3,
    color: '#ffffff',
    opacity: 1,
    bold: false,
    strokeEnabled: false,
    strokeColor: '#000000',
    strokeOpacity: 0.85,
    strokeWidthPct: 0.08,
    shadowEnabled: true,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowOffsetPct: 0.055,
    shadowBlurPct: 0,
    bgEnabled: false,
    bgColor: '#000000',
    bgOpacity: 0.35,
    bgPaddingPct: 0.5,
    bgRadiusPct: 0.28,
    rotation: 0,
    mode: 'anchor',
    anchor: 'bottom-center',
    marginXPct: 4,
    marginYPct: 3,
    freeX: 0.5,
    freeY: 0.94,
    ...patch,
  }
}

/**
 * 物理清洗的两档预设参数（`enabled` 不在这里：那是独立开关）。
 *
 * 取值来自实测（`topics/export-publish.md` §4.1，900×1200 图与源图逐像素比）：
 * - `invisible`：噪声 0.08（±2 灰阶，PSNR ≈49dB，肉眼看不出、体积也不涨）+ 不旋转 + 不改尺寸
 *   → 只动编码层与元数据层，画面与原图无差；
 * - `strong`：噪声 0.35 + ±0.3° 微旋转 + 0.6% 尺寸抖动 → 打更多指纹，但浅色区能看到颗粒、
 *   边界位移 2~4px、输出尺寸会变（这是用户明确说「不要」的那档）。
 */
export type ExportSanitizeTuning = Pick<
  LongExportSanitize,
  'noise' | 'microRotate' | 'resizeJitterPct' | 'quality' | 'chromaSubsample'
  | 'spoofTime' | 'spoofDevice' | 'randomFileName' | 'timeSpanDays'
>

export const EXPORT_SANITIZE_PROFILES: Record<'invisible' | 'strong', ExportSanitizeTuning> = {
  invisible: {
    noise: 0.08,
    microRotate: false,
    resizeJitterPct: 0,
    // 视觉无损档质量拉满：JPG 也当「能不丢就不丢」处理，配合 4:4:4 才真的只差重编码
    quality: 100,
    // 视觉无损档：色度也保真，彩色细线边缘不溢出
    chromaSubsample: false,
    spoofTime: true,
    spoofDevice: true,
    randomFileName: true,
    timeSpanDays: 21,
  },
  strong: {
    noise: 0.35,
    microRotate: true,
    resizeJitterPct: 0.6,
    quality: 92,
    // 强清洗档：4:2:0 是手机直出的常态，图像素之外再改一层编码参数
    chromaSubsample: true,
    spoofTime: true,
    spoofDevice: true,
    randomFileName: true,
    timeSpanDays: 21,
  },
}

/** 一组参数与某档是否逐项一致（浮点按容差比） */
function tuningMatches(sanitize: LongExportSanitize, tuning: ExportSanitizeTuning): boolean {
  return (Object.keys(tuning) as Array<keyof ExportSanitizeTuning>).every((key) => {
    const a = sanitize[key]
    const b = tuning[key]
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6
    return a === b
  })
}

/**
 * 当前参数对应哪一档。
 *
 * 档位**不落库**，由参数反推：改了任何一个滑块立刻变 `custom`，改回原值又能自己认回来。
 * 存下来的话只会跟参数打架（显示「视觉无损」但参数其实是强清洗）。
 */
export function matchSanitizeProfile(sanitize: LongExportSanitize): LongExportSanitizeProfile {
  if (tuningMatches(sanitize, EXPORT_SANITIZE_PROFILES.invisible)) return 'invisible'
  if (tuningMatches(sanitize, EXPORT_SANITIZE_PROFILES.strong)) return 'strong'
  return 'custom'
}

/** 套用一档参数（返回新对象，调用方自己 `Object.assign` 到设置上） */
export function applySanitizeProfile(
  sanitize: LongExportSanitize,
  profile: 'invisible' | 'strong',
): LongExportSanitize {
  return { ...sanitize, ...EXPORT_SANITIZE_PROFILES[profile] }
}

export function defaultLongExportSettings(): LongExportSettings {
  return {
    version: 4,
    canvas: {
      enabled: false,
      ratio: '3:4',
      color: '#ffffff',
      imageScale: 0.92,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      radiusPct: 1.6,
      shadow: true,
      shadowOpacity: 0.26,
      shadowBlurPct: 2.4,
      shadowOffsetYPct: 0.8,
      border: false,
      borderColor: '#ffffff',
      borderWidthPct: 1.2,
    },
    watermark: {
      enabled: false,
      random: {
        enabled: false,
        count: 12,
        angleMin: -24,
        angleMax: 24,
        fontSizeMinPct: 1.4,
        fontSizeMaxPct: 3.4,
        opacityMin: 0.12,
        opacityMax: 0.4,
        perPage: true,
        seed: 1,
      },
      layers: [
        defaultTextLayer({
          text: '© 作者名',
          opacity: 0.55,
          anchor: 'bottom-center',
          freeY: 0.94,
        }),
      ],
    },
    pageNumber: {
      enabled: false,
      template: '第{n}页',
      startAt: 1,
      step: 1,
      layers: [
        defaultTextLayer({
          text: '',
          fontSizePct: 2.6,
          color: '#111111',
          bold: true,
          shadowEnabled: false,
          bgEnabled: true,
          bgColor: '#ffffff',
          bgOpacity: 0.86,
          bgPaddingPct: 0.7,
          anchor: 'bottom-right',
          marginXPct: 3.5,
          marginYPct: 3,
          freeX: 0.9,
          freeY: 0.95,
        }),
      ],
    },
    texture: {
      enabled: false,
      strength: 0.5,
      density: 10,
      angle: 38,
      darkOnly: true,
      grain: 0.3,
    },
    sanitize: {
      // 默认就开着、且是「视觉无损」档：去掉元数据 / 编码指纹，但画面不动。
      // 用户要的是「原样输出 + 别留批量痕迹」，不是「换画风」，所以颗粒、旋转、改尺寸一律关。
      enabled: true,
      ...EXPORT_SANITIZE_PROFILES.invisible,
    },
    // 默认 PNG：无损、平色线稿往往比 JPG 还小；要「像手机拍的」再手动切 JPG
    format: 'png',
    output: 'folder',
    namePrefix: '',
  }
}

/** 一层文字的归一化（旧数据的 root 字段也能吃进来，见 `legacyLayer`） */
function normalizeLayer(input: unknown, fallback: LongExportTextLayer): LongExportTextLayer {
  const raw = (input ?? {}) as Partial<LongExportTextLayer>
  return {
    id: str(raw.id, '') || createLayerId(),
    text: str(raw.text, fallback.text).slice(0, 120),
    fontFamily: fontOption(str(raw.fontFamily, fallback.fontFamily)).id,
    fontSizePct: num(raw.fontSizePct, 0.6, 20, fallback.fontSizePct),
    color: color(raw.color, fallback.color),
    opacity: num(raw.opacity, 0.02, 1, fallback.opacity),
    bold: bool(raw.bold, fallback.bold),
    strokeEnabled: bool(raw.strokeEnabled, fallback.strokeEnabled),
    strokeColor: color(raw.strokeColor, fallback.strokeColor),
    strokeOpacity: num(raw.strokeOpacity, 0.05, 1, fallback.strokeOpacity),
    strokeWidthPct: num(raw.strokeWidthPct, 0, 0.4, fallback.strokeWidthPct),
    shadowEnabled: bool(raw.shadowEnabled, fallback.shadowEnabled),
    shadowColor: color(raw.shadowColor, fallback.shadowColor),
    shadowOpacity: num(raw.shadowOpacity, 0.02, 1, fallback.shadowOpacity),
    shadowOffsetPct: num(raw.shadowOffsetPct, 0, 0.6, fallback.shadowOffsetPct),
    shadowBlurPct: num(raw.shadowBlurPct, 0, 0.8, fallback.shadowBlurPct),
    bgEnabled: bool(raw.bgEnabled, fallback.bgEnabled),
    bgColor: color(raw.bgColor, fallback.bgColor),
    bgOpacity: num(raw.bgOpacity, 0, 1, fallback.bgOpacity),
    bgPaddingPct: num(raw.bgPaddingPct, 0, 2, fallback.bgPaddingPct),
    bgRadiusPct: num(raw.bgRadiusPct, 0, 1.5, fallback.bgRadiusPct),
    rotation: num(raw.rotation, -180, 180, fallback.rotation),
    mode: raw.mode === 'free' ? 'free' : 'anchor',
    anchor: anchor(raw.anchor, fallback.anchor),
    marginXPct: num(raw.marginXPct, 0, 45, fallback.marginXPct),
    marginYPct: num(raw.marginYPct, 0, 45, fallback.marginYPct),
    freeX: num(raw.freeX, 0, 1, fallback.freeX),
    freeY: num(raw.freeY, 0, 1, fallback.freeY),
  }
}

/**
 * v1 的旧字段挂在 watermark / pageNumber 的**根上**（text / color / anchor / shadow…），
 * v2 起改成 `layers: []`。老项目读出来要能直接用，不能因为改版把用户的水印全丢了。
 *
 * 判定只看「有没有 layers 数组」：v2 一定有一层，没有就是老数据（或损坏数据）。
 * 缺的字段由 `normalizeLayer` 用对应类型的默认层补齐 —— 页码层的默认外观与
 * 水印层不同（白底黑字、粗体），所以 fallback 必须传对应那一类的默认层。
 */
function legacyLayer(raw: Record<string, unknown>, fallback: LongExportTextLayer): LongExportTextLayer {
  return normalizeLayer(
    {
      ...raw,
      // 老字段名与新字段名的唯一差异：shadow 布尔 → shadowEnabled（v2 已有 shadowEnabled 时不要覆盖它）
      shadowEnabled: typeof raw.shadow === 'boolean'
        ? raw.shadow
        : (raw.shadowEnabled ?? fallback.shadowEnabled),
    } as Partial<LongExportTextLayer>,
    fallback,
  )
}

function normalizeLayers(raw: unknown, legacyRoot: Record<string, unknown>, fallback: LongExportTextLayer): LongExportTextLayer[] {
  if (Array.isArray(raw)) {
    // 空数组 = 用户主动把图层删光了，**不能补一层回来**。
    // 否则「删掉之后重新进画布又出现」—— 用户会以为删除功能是坏的。
    if (!raw.length) return []
    return raw.slice(0, 8).map((item) => normalizeLayer(item, fallback))
  }
  // 没有 layers：要么是 v1 老数据（根上有字段），要么什么都没存
  return [legacyLayer(legacyRoot, fallback)]
}

/** 随机散落参数：区间反了就交换，越界夹回，种子取正整数 */
function normalizeWatermarkRandom(raw: unknown, fallback: LongExportWatermarkRandom): LongExportWatermarkRandom {
  const input = (raw ?? {}) as Partial<LongExportWatermarkRandom>
  const angleA = num(input.angleMin, -180, 180, fallback.angleMin)
  const angleB = num(input.angleMax, -180, 180, fallback.angleMax)
  const sizeA = num(input.fontSizeMinPct, 0.4, 20, fallback.fontSizeMinPct)
  const sizeB = num(input.fontSizeMaxPct, 0.4, 20, fallback.fontSizeMaxPct)
  const alphaA = num(input.opacityMin, 0.02, 1, fallback.opacityMin)
  const alphaB = num(input.opacityMax, 0.02, 1, fallback.opacityMax)
  return {
    enabled: bool(input.enabled, fallback.enabled),
    count: Math.round(num(input.count, 1, 60, fallback.count)),
    angleMin: Math.min(angleA, angleB),
    angleMax: Math.max(angleA, angleB),
    fontSizeMinPct: Math.min(sizeA, sizeB),
    fontSizeMaxPct: Math.max(sizeA, sizeB),
    opacityMin: Math.min(alphaA, alphaB),
    opacityMax: Math.max(alphaA, alphaB),
    perPage: bool(input.perPage, fallback.perPage),
    seed: Math.round(num(input.seed, 1, 2_147_483_647, fallback.seed)),
  }
}

/**
 * 封面归一化：只认合法比例与字符串字段。
 *
 * 返回 `undefined` 表示「这份设置里没有封面」。调用方据此判断要不要写回 ——
 * 套用导出方案时 `Object.assign` 不能被一个空的 `cover` 把当前章节的封面清掉。
 */
export function normalizeLongExportCover(input: unknown): LongExportCover | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Partial<LongExportCover>
  const coverImage = typeof raw.coverImage === 'string' ? raw.coverImage : ''
  const images = (value: unknown): string[] =>
    Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && !!item))] : []
  const uploadedImages = images(raw.uploadedImages)
  const aiImages = images(raw.aiImages)
  if (!coverImage && !bool(raw.enabled, false) && !uploadedImages.length && !aiImages.length) return undefined
  return {
    enabled: bool(raw.enabled, !!coverImage),
    ratio: isCoverRatio(raw.ratio) ? raw.ratio : '3:4',
    coverImage,
    design: typeof raw.design === 'string' && raw.design ? raw.design : undefined,
    uploadedImages: uploadedImages.length ? uploadedImages : undefined,
    aiImages: aiImages.length ? aiImages : undefined,
    aiRatio: typeof raw.aiRatio === 'string' && /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(raw.aiRatio) ? raw.aiRatio : undefined,
    updatedAt: Math.round(num(raw.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now())),
  }
}

/**
 * 把库里读出来的（可能是旧版本 / 手改坏的）设置补齐成合法值。
 * 缺字段一律补默认、越界一律夹回 —— 导出页任何一处输入都不该让主进程崩掉。
 */
export function normalizeLongExportSettings(input?: Partial<LongExportSettings> | null): LongExportSettings {
  const base = defaultLongExportSettings()
  if (!input || typeof input !== 'object') return base

  const wm = (input.watermark ?? {}) as Record<string, unknown>
  const pn = (input.pageNumber ?? {}) as Record<string, unknown>
  const cv = (input.canvas ?? {}) as Record<string, unknown>
  const tex = (input.texture ?? {}) as Partial<LongExportTexture>
  const san = (input.sanitize ?? {}) as Partial<LongExportSettings['sanitize']>

  const result: LongExportSettings = {
    version: 4,
    canvas: {
      enabled: bool(cv.enabled, base.canvas.enabled),
      ratio: (EXPORT_CANVAS_RATIOS.some((item) => item.value === cv.ratio)
        ? cv.ratio
        : base.canvas.ratio) as LongExportSettings['canvas']['ratio'],
      color: color(cv.color, base.canvas.color),
      imageScale: num(cv.imageScale, 0.3, 1, base.canvas.imageScale),
      offsetX: num(cv.offsetX, -0.4, 0.4, base.canvas.offsetX),
      offsetY: num(cv.offsetY, -0.4, 0.4, base.canvas.offsetY),
      rotation: normalizeRotation(num(cv.rotation, -180, 180, base.canvas.rotation)),
      radiusPct: num(cv.radiusPct, 0, 12, base.canvas.radiusPct),
      shadow: bool(cv.shadow, base.canvas.shadow),
      shadowOpacity: num(cv.shadowOpacity, 0, 1, base.canvas.shadowOpacity),
      shadowBlurPct: num(cv.shadowBlurPct, 0, 8, base.canvas.shadowBlurPct),
      shadowOffsetYPct: num(cv.shadowOffsetYPct, -4, 8, base.canvas.shadowOffsetYPct),
      border: bool(cv.border, base.canvas.border),
      borderColor: color(cv.borderColor, base.canvas.borderColor),
      borderWidthPct: num(cv.borderWidthPct, 0, 6, base.canvas.borderWidthPct),
    },
    watermark: {
      enabled: bool(wm.enabled, base.watermark.enabled),
      random: normalizeWatermarkRandom(wm.random, base.watermark.random),
      layers: normalizeLayers(wm.layers, wm, base.watermark.layers[0]),
    },
    pageNumber: {
      enabled: bool(pn.enabled, base.pageNumber.enabled),
      template: str(pn.template, base.pageNumber.template).slice(0, 40),
      startAt: Math.round(num(pn.startAt, 0, 99999, base.pageNumber.startAt)),
      step: Math.round(num(pn.step, 1, 100, base.pageNumber.step)),
      layers: normalizeLayers(pn.layers, pn, base.pageNumber.layers[0]),
    },
    texture: {
      ...base.texture,
      enabled: bool(tex.enabled, base.texture.enabled),
      strength: num(tex.strength, 0, 1, base.texture.strength),
      density: num(tex.density, 2, 40, base.texture.density),
      angle: num(tex.angle, -180, 180, base.texture.angle),
      darkOnly: bool(tex.darkOnly, base.texture.darkOnly),
      grain: num(tex.grain, 0, 1, base.texture.grain),
    },
    sanitize: {
      ...base.sanitize,
      enabled: bool(san.enabled, base.sanitize.enabled),
      noise: num(san.noise, 0, 1, base.sanitize.noise),
      microRotate: bool(san.microRotate, base.sanitize.microRotate),
      resizeJitterPct: num(san.resizeJitterPct, 0, 1.5, base.sanitize.resizeJitterPct),
      quality: Math.round(num(san.quality, 60, 100, base.sanitize.quality)),
      chromaSubsample: bool(san.chromaSubsample, base.sanitize.chromaSubsample),
      spoofTime: bool(san.spoofTime, base.sanitize.spoofTime),
      spoofDevice: bool(san.spoofDevice, base.sanitize.spoofDevice),
      timeSpanDays: num(san.timeSpanDays, 1, 365, base.sanitize.timeSpanDays),
      randomFileName: bool(san.randomFileName, base.sanitize.randomFileName),
    },
    // 显式存过格式就尊重用户的选择，没存过才用当前默认（PNG）。
    // 写成 `=== 'png' ? 'png' : 'jpg'` 会把「缺字段」误判成「明确选了 JPG」。
    format: input.format === 'jpg' || input.format === 'png' ? input.format : base.format,
    output: input.output === 'zip' || input.output === 'folder' ? input.output : base.output,
    namePrefix: str(input.namePrefix, '').slice(0, 40),
  }
  const cover = normalizeLongExportCover(input.cover)
  if (cover) result.cover = cover
  return result
}

// ============================================================
// 文案
// ============================================================

/**
 * 页码文案：`{n}` → 页码，`{total}` → 总页数。
 *
 * 模板里没写 `{n}` 时**补在后面**而不是原样返回 —— 否则用户输个「第页」就整批没有页码，
 * 导出完才发现，白跑一遍。
 */
export function formatPageNumber(template: string, pageNumber: number, total: number): string {
  const tpl = (template ?? '').trim() || '{n}'
  const text = tpl
    .replace(/\{n\}/g, String(pageNumber))
    .replace(/\{total\}/g, String(total))
  return tpl.includes('{n}') ? text : `${text} ${pageNumber}`
}

// ============================================================
// 文字几何
// ============================================================

/** 字体 id / 字体对象 → 字体选项（未知 id 回落默认，别让老数据炸掉布局） */
function resolveFont(font: ExportFontOption | string): ExportFontOption {
  if (typeof font === 'string') return fontOption(font)
  if (font && typeof font === 'object' && font.advances) return font
  return fontOption()
}

/** 全角字符（汉字 / 全角标点 / 假名 / 韩文）：宽度与字号 1:1 */
function isFullWidth(code: number): boolean {
  return (code >= 0x2e80 && code <= 0x9fff)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe30 && code <= 0xfe4f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
}

/** 单个字符的宽度（相对字号），按字体实测表算 */
function charWidth(ch: string, font: ExportFontOption): number {
  const code = ch.codePointAt(0) ?? 0
  if (isFullWidth(code)) return font.advances.full
  if (code >= 0x20 && code <= 0x7e && font.advances.asciiTable) {
    return font.advances.asciiTable[code - 0x20] / 1000
  }
  if (code >= 0x20 && code <= 0x7e) return font.advances.ascii
  return font.advances.symbol
}

/**
 * 估算一行文字的宽度（像素）。
 *
 * 🔴 必须和真实字形对得上：它是底衬宽度、选中框、折行宽度、左右对齐基准的唯一来源。
 * 中文字体的半角字形并不按拉丁比例排版（雅黑数字 0.586em、黑体一律 0.5em），
 * 所以按字体实测表逐字累加，只有加粗对**半角**字符做放大（汉字加粗不变宽）。
 */
export function estimateTextWidth(
  text: string,
  fontSize: number,
  bold = false,
  font: ExportFontOption | string = 'yahei',
): number {
  const option = resolveFont(font)
  let sum = 0
  for (const ch of text) {
    const em = charWidth(ch, option)
    sum += bold && !isFullWidth(ch.codePointAt(0) ?? 0) ? em * option.advances.bold : em
  }
  return sum * fontSize
}

/** 文字块尺寸（取最宽的一行） */
export function measureTextBlock(
  lines: string[],
  fontSize: number,
  bold = false,
  font: ExportFontOption | string = 'yahei',
): { width: number; height: number; lineHeight: number } {
  const lineHeight = fontSize * EXPORT_LINE_HEIGHT
  const width = lines.reduce((max, line) => Math.max(max, estimateTextWidth(line, fontSize, bold, font)), 0)
  return { width, height: lineHeight * Math.max(1, lines.length), lineHeight }
}

/**
 * 图层绘制时**超出文字块**的外扩量（左右 / 上下各一份）。
 *
 * 文字块的度量只到字形行高，但真正画出来的东西比它大一圈：
 * 底衬有一圈内距、描边以轮廓为中线向两侧展开、阴影还会再偏出去。
 * 选中框必须按「文字块 + 这个外扩」来画，否则框会切进底衬里；
 * 夹边也必须按这个盒子算，否则贴边时底衬会被图片边缘切掉一半。
 *
 * 没开底衬时也给一圈最小呼吸空间（10% 字号），
 * 不然框会紧贴字形，看上去「左右一点内边距都没有」。
 */
export function layerVisualPadding(layer: LongExportTextLayer, fontSize: number): { x: number; y: number } {
  const bgPad = layer.bgEnabled ? clamp(layer.bgPaddingPct, 0, 2) * fontSize : 0
  const base = Math.max(bgPad, fontSize * 0.1)
  const strokeHalf = layer.strokeEnabled && layer.strokeWidthPct > 0
    ? clamp(layer.strokeWidthPct, 0, 0.4) * fontSize * 0.5
    : 0
  // 柔边阴影再往外糊一段，按模糊量的一半算（全算会把框撑得比看到的阴影大一圈）
  const shadowSpread = layer.shadowEnabled
    ? clamp(layer.shadowOffsetPct, 0, 0.6) * fontSize + clamp(layer.shadowBlurPct, 0, 0.8) * fontSize * 0.5
    : 0
  const pad = base + strokeHalf + shadowSpread
  return { x: pad, y: pad }
}

/**
 * 旋转后的外接矩形（AABB）。
 *
 * 拖动时「不能超出图片边缘」按这个盒子算，而不是按未旋转的文字块 ——
 * 45° 斜着的水印按原尺寸判断会有一半露在画外。
 */
export function rotatedBoxSize(blockWidth: number, blockHeight: number, rotation: number): { width: number; height: number } {
  const rad = (clamp(rotation, -180, 180) * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  return {
    width: blockWidth * cos + blockHeight * sin,
    height: blockWidth * sin + blockHeight * cos,
  }
}

export interface ResolvedTextGeometry {
  /** 文字块**中心** X（像素） */
  x: number
  /** 文字块**中心** Y（像素） */
  y: number
  /** 多行文字的对齐方向（left = 各行左边界对齐） */
  align: 'left' | 'center' | 'right'
}

/**
 * 位置 → 绝对坐标（返回**中心点**，并且**夹在图内**）。
 *
 * `anchor` 模式下边距从**图片边缘**算到文字外接盒（用户理解的是「离边 4%」）；
 * `free` 模式下直接就是文字块中心（预览拖动时写进 freeX/freeY）。
 *
 * 🔴 返回前一定按旋转后的外接盒把中心夹进 `[half, size-half]`：
 * 位置由文字几何统一决定，预览层与 SVG 才不可能一边在图内一边在图外。
 *
 * `padding` 是绘制外扩（底衬 / 描边 / 阴影，见 `layerVisualPadding`）：
 * 夹边必须连它一起算，否则开了底衬的水印贴边时，色块会被图片边缘切掉一半。
 */
export function resolveTextGeometry(
  position: LongExportPosition,
  layout: { width: number; height: number; blockWidth: number; blockHeight: number },
  rotation = 0,
  padding: { x: number; y: number } = { x: 0, y: 0 },
): ResolvedTextGeometry {
  const { width, height, blockWidth, blockHeight } = layout
  const box = rotatedBoxSize(blockWidth + padding.x * 2, blockHeight + padding.y * 2, rotation)
  const mx = clamp(position.marginXPct, 0, 45) / 100 * width
  const my = clamp(position.marginYPct, 0, 45) / 100 * height
  const [vertical, horizontal] = position.anchor.split('-') as ['top' | 'middle' | 'bottom', 'left' | 'center' | 'right']

  let cx: number
  let cy: number
  let align: 'left' | 'center' | 'right' = 'center'
  if (position.mode === 'free') {
    cx = clamp(position.freeX, 0, 1) * width
    cy = clamp(position.freeY, 0, 1) * height
  } else {
    align = horizontal
    cx = horizontal === 'left' ? mx + box.width / 2 : horizontal === 'right' ? width - mx - box.width / 2 : width / 2
    cy = vertical === 'top' ? my + box.height / 2 : vertical === 'bottom' ? height - my - box.height / 2 : height / 2
  }

  return {
    x: clampCenter(cx, box.width, width),
    y: clampCenter(cy, box.height, height),
    align,
  }
}

/** 把中心夹进图内：盒子比图还大时（超大字号）只能居中 */
function clampCenter(center: number, boxSize: number, canvasSize: number): number {
  const half = boxSize / 2
  if (boxSize >= canvasSize) return canvasSize / 2
  return clamp(center, half, canvasSize - half)
}

/** 自由坐标 → 最近的九宫格（预览里松手时给面板一个可读的位置名） */
export function nearestAnchor(freeX: number, freeY: number): LongExportAnchor {
  const col = freeX < 1 / 3 ? 'left' : freeX > 2 / 3 ? 'right' : 'center'
  const row = freeY < 1 / 3 ? 'top' : freeY > 2 / 3 ? 'bottom' : 'middle'
  return `${row}-${col}` as LongExportAnchor
}

// ============================================================
// 叠加层（统一成「已解析好的绘制指令」，预览与导出共用）
// ============================================================

export interface OverlayPaint {
  color: string
  opacity: number
}

export interface OverlayTextLayer {
  lines: string[]
  fontSize: number
  bold: boolean
  fontStack: string
  /** 字体 id：底衬与对齐基准要和几何计算用同一张字宽表，否则色块会窄一截 */
  fontId: string
  /** 文字块中心（像素） */
  x: number
  y: number
  align: 'left' | 'center' | 'right'
  rotation: number
  color: string
  opacity: number
  /** 描边：轮廓画在填充下面，宽度以像素计 */
  stroke?: { color: string; opacity: number; width: number } | null
  /** 阴影：偏移副本 + 由细到粗的多层描边模拟柔边 */
  shadow?: { color: string; opacity: number; offset: number; blur: number } | null
  background?: { color: string; opacity: number; padding: number; radius: number } | null
}

/**
 * 用户输入 → 行数组。
 *
 * 🔴 **保留中间的空行**：`\n\n` 是「空一行分段」，filter 掉就变成上下两行紧贴，
 * 用户按两次回车发现没用。只去掉末尾多余空行（否则结尾多一个回车会让整块文字往上跳半行）。
 */
function toLines(text: string): string[] {
  const lines = text.split('\n').map((line) => line.trimEnd())
  while (lines.length > 1 && !lines[lines.length - 1]) lines.pop()
  return lines.length ? lines : ['']
}

/**
 * 折行时分词的粒度。
 *
 * 汉字/标点/符号**逐字**断（中文本来就可以在任意字间断），
 * 拉丁字母与数字连成一个词 —— 否则「Chapter」会被切成「Chapt / er」。
 */
function tokenize(line: string): string[] {
  const tokens: string[] = []
  let buffer = ''
  for (const ch of line) {
    if (/[A-Za-z0-9@#$&%+'’_\-]/.test(ch)) {
      buffer += ch
      continue
    }
    if (buffer) {
      tokens.push(buffer)
      buffer = ''
    }
    tokens.push(ch)
  }
  if (buffer) tokens.push(buffer)
  return tokens
}

/**
 * 按最大宽度自动折行（超长文字**不会**再横着长到画外）。
 *
 * 规则：
 * - 已有的手动换行（`\n`）先保留，逐行再折；
 * - 单个词本身就超宽时单独占一行（宁可这一行溢出，也不把单词切开）；
 * - 断行处的行尾空格去掉，下一行不留行首空格。
 *
 * 折行后的行数会改变文字块高度，调用方必须用返回的 lines 重新量尺寸 ——
 * 预览的选中框与导出的 SVG 一定要走同一个函数，否则框和字会错位。
 */
export function wrapLines(
  lines: string[],
  fontSize: number,
  bold: boolean,
  font: ExportFontOption | string,
  maxWidth: number,
): string[] {
  if (!(maxWidth > 0) || !(fontSize > 0)) return lines
  const out: string[] = []
  for (const line of lines) {
    if (!line.trim()) {
      out.push('')
      continue
    }
    if (estimateTextWidth(line, fontSize, bold, font) <= maxWidth) {
      out.push(line)
      continue
    }
    let current = ''
    for (const token of tokenize(line)) {
      if (current && estimateTextWidth(current + token, fontSize, bold, font) > maxWidth) {
        out.push(current.replace(/\s+$/, ''))
        current = token.trim() ? token : ''
      } else {
        current += token
      }
    }
    if (current.trim()) out.push(current.replace(/\s+$/, ''))
  }
  return out.length ? out : ['']
}

/** 一层的文字度量结果（预览选中框 / SVG 绘制 / 拖角上限三处共用） */
export interface ResolvedTextBlock {
  /** 最终要画的行（已自动折行） */
  lines: string[]
  lineCount: number
  fontSize: number
  lineHeight: number
  /** 文字块宽（未含外扩） */
  blockWidth: number
  /** 墨迹尺寸：底衬、选中框、夹边全用它 */
  inkWidth: number
  inkHeight: number
  /** 底衬内距 + 描边 + 阴影的外扩量 */
  padding: { x: number; y: number }
  /** 含外扩的盒子（未旋转） */
  width: number
  height: number
  /** 是否触发了自动折行 */
  wrapped: boolean
}

/**
 * 一层文字的真实度量（含自动折行）。
 *
 * 🔴 这是**唯一口径**：预览的 `layerBox`、拖动缩放的上限、导出 SVG 的 `layerToOverlay`
 * 都必须调它。以前各自 `measureTextBlock(text.split('\n'))`，一旦引入折行，
 * 两处算出的行数不同就会出现「框比字窄」「框框不住第二行」。
 */
export function resolveTextBlock(
  layer: LongExportTextLayer,
  text: string,
  canvasWidth: number,
): ResolvedTextBlock {
  const w = Math.max(1, canvasWidth)
  const fontSize = (clamp(layer.fontSizePct, 0.2, 40) / 100) * w
  const font = fontOption(layer.fontFamily)
  const padding = layerVisualPadding(layer, fontSize)
  // 可折行宽度 = 画布宽 - 左右各 1% 安全边 - 左右外扩。单字再宽也不会画到画外。
  const maxWidth = Math.max(fontSize * 2, w - (padding.x + w * 0.01) * 2)
  const source = toLines(text)
  const lines = wrapLines(source, fontSize, layer.bold, font, maxWidth)
  const block = measureTextBlock(lines, fontSize, layer.bold, font)
  const inkHeight = textInkHeight(lines.length, fontSize, block.lineHeight)
  const inkWidth = textInkWidth(block.width, fontSize)
  return {
    lines,
    lineCount: lines.length,
    fontSize,
    lineHeight: block.lineHeight,
    blockWidth: block.width,
    inkWidth,
    inkHeight,
    padding,
    width: inkWidth + padding.x * 2,
    height: inkHeight + padding.y * 2,
    wrapped: lines.length > source.length,
  }
}

/** 一层设置 → 绘制指令（页码与多行水印都走这里，平铺另有算法） */
function layerToOverlay(
  layer: LongExportTextLayer,
  text: string,
  width: number,
  height: number,
): OverlayTextLayer {
  const res = resolveTextBlock(layer, text, width)
  const font = fontOption(layer.fontFamily)
  const fontSize = res.fontSize
  // 底衬/描边/阴影会画出文字块之外，夹边要连它们一起算 —— 贴边时色块才不会被切掉。
  // 竖向按**墨迹高度**（去掉行高留白），横向补估宽误差，与底衬矩形、预览选中框同一个盒子。
  const geo = resolveTextGeometry(
    layer,
    { width, height, blockWidth: res.inkWidth, blockHeight: res.inkHeight },
    layer.rotation,
    res.padding,
  )
  return {
    lines: res.lines,
    fontSize: res.fontSize,
    bold: layer.bold,
    fontStack: font.stack,
    fontId: font.id,
    x: geo.x,
    y: geo.y,
    align: geo.align,
    rotation: layer.rotation,
    color: layer.color,
    opacity: layer.opacity,
    stroke: layer.strokeEnabled && layer.strokeWidthPct > 0
      ? { color: layer.strokeColor, opacity: layer.strokeOpacity, width: layer.strokeWidthPct * fontSize }
      : null,
    shadow: layer.shadowEnabled
      ? {
        color: layer.shadowColor,
        opacity: layer.shadowOpacity,
        offset: layer.shadowOffsetPct * fontSize,
        blur: layer.shadowBlurPct * fontSize,
      }
      : null,
    background: layer.bgEnabled
      ? {
        color: layer.bgColor,
        opacity: layer.bgOpacity,
        padding: layer.bgPaddingPct * fontSize,
        radius: layer.bgRadiusPct * fontSize,
      }
      : null,
  }
}

/**
 * 水印 → 图层（普通模式一层一条；随机散落模式按种子生成一批）。
 *
 * `pageKey` 是当前页的页码文案（预览传当前页，导出传每页各自的文本）：
 * 开了「每页随机」时用它混出新种子，同一页反复渲染仍是同一批位置。
 */
export function watermarkLayers(
  wm: LongExportWatermark,
  width: number,
  height: number,
  pageKey = '',
): OverlayTextLayer[] {
  if (!wm.enabled) return []
  const layers = wm.layers.filter((layer) => layer.text.trim())
  if (!wm.random.enabled) {
    return layers.map((layer) => layerToOverlay(layer, layer.text, width, height))
  }
  // 随机散落只用第 1 个有字的层当模板：位置/角度/字号/透明度都由参数重新摇
  const template = layers[0]
  if (!template) return []
  const seed = wm.random.perPage ? mixSeed(wm.random.seed, pageKey) : wm.random.seed
  return scatterWatermarkLayers(template, wm.random, width, height, seed)
}

/** 把页码文本混进种子：同一页固定、不同页不同（FNV-1a 哈希，跨机器一致） */
function mixSeed(seed: number, pageKey: string): number {
  let hash = 2166136261
  for (let i = 0; i < pageKey.length; i += 1) {
    hash ^= pageKey.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (((seed * 31) ^ hash) >>> 0) || 1
}

/** 在一段区间里按 0~1 的比例取值（min/max 已保证顺序） */
function lerpRange(min: number, max: number, t: number): number {
  return min + (max - min) * t
}

/**
 * 随机散落：把模板层复制 `count` 份，位置按「网格 + 抖动」铺开。
 *
 * 用网格抖动而不是纯随机：纯随机会扎堆、留大片空白，看着不像水印而像误操作。
 * 每个格子内再随机偏移，仍然不规则，但整张图分布均匀。
 *
 * 🔴 必须纯函数：预览与真实导出各调一次，`seed` 相同就必须算出同一批坐标，
 * 否则「预览里在这、导出后跑到那」。
 */
export function scatterWatermarkLayers(
  template: LongExportTextLayer,
  random: LongExportWatermarkRandom,
  width: number,
  height: number,
  seed = random.seed,
): OverlayTextLayer[] {
  const text = template.text.trim()
  if (!text || width <= 0 || height <= 0) return []

  const count = Math.round(clamp(random.count, 1, 60))
  const rng = createRandom(Math.max(1, Math.round(seed)))
  // 格子按画布比例排：竖图列少行多，横图反过来
  const cols = Math.max(1, Math.ceil(Math.sqrt(count * Math.max(0.2, width / height))))
  const rows = Math.ceil(count / cols)

  const angleMin = Math.min(random.angleMin, random.angleMax)
  const angleMax = Math.max(random.angleMin, random.angleMax)
  const sizeMin = Math.min(random.fontSizeMinPct, random.fontSizeMaxPct)
  const sizeMax = Math.max(random.fontSizeMinPct, random.fontSizeMaxPct)
  const alphaMin = Math.min(random.opacityMin, random.opacityMax)
  const alphaMax = Math.max(random.opacityMin, random.opacityMax)

  const layers: OverlayTextLayer[] = []
  for (let i = 0; i < count; i += 1) {
    const col = i % cols
    const row = Math.floor(i / cols)
    // 格子内抖到 0.15~0.85：既不贴格线，也不会越过格子去挤邻居
    const cx = (col + 0.15 + rng() * 0.7) / cols
    const cy = (row + 0.15 + rng() * 0.7) / rows
    const jittered: LongExportTextLayer = {
      ...template,
      id: `${template.id}-r${i}`,
      mode: 'free',
      // 留 4% 安全边：散落也要保证字不贴着画布边
      freeX: 0.04 + cx * 0.92,
      freeY: 0.04 + cy * 0.92,
      rotation: lerpRange(angleMin, angleMax, rng()),
      fontSizePct: lerpRange(sizeMin, sizeMax, rng()),
      opacity: lerpRange(alphaMin, alphaMax, rng()),
    }
    layers.push(layerToOverlay(jittered, text, width, height))
  }
  return layers
}

/** 页码 → 图层（同一页码可以出现在多个位置） */
export function pageNumberLayers(
  pn: LongExportPageNumber,
  text: string,
  width: number,
  height: number,
): OverlayTextLayer[] {
  if (!pn.enabled || !text.trim()) return []
  return pn.layers.map((layer) => layerToOverlay(layer, text, width, height))
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * 图层 → 完整 SVG（透明底，尺寸 = 图片像素尺寸）。
 *
 * 预览把它当 `<img>` 盖在图上（按显示宽度等比缩放），导出交给 sharp 原尺寸栅格化 ——
 * 同一段字符串，两边落点一致。用 `<text>` 而不是 `<image>` 里的字形路径，
 * 是因为 librsvg 与 Chrome 都能命中系统字体，且文字仍然可以任意长度。
 *
 * 绘制顺序（上层压下层）：底衬 → 阴影 → 描边 → 填充。
 * 描边画在填充**下面**、用 `fill=none`：SVG 的 stroke 以轮廓为中线向两侧展开，
 * 若画在填充之上会把字压瘦；先描边后填充，留在外面的那半圈正好是轮廓。
 */
export function buildOverlaySvg(width: number, height: number, layers: OverlayTextLayer[]): string {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const body = layers.map((layer) => {
    const { fontSize, bold, fontStack } = layer
    const block = measureTextBlock(layer.lines, fontSize, bold, fontOption(layer.fontId))
    const align = layer.align
    const anchorAttr = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle'
    // 文字块左边界（底衬 + tspan 的 x 都用它，多行左对齐才不会各行错位）
    const left = layer.x - block.width / 2
    const firstBaseline = layer.y - (block.height - block.lineHeight) / 2 + fontSize * 0.36
    const textX = align === 'left' ? left : align === 'right' ? left + block.width : layer.x

    const spans = layer.lines.map((line, index) => {
      const dy = index === 0 ? 0 : round(block.lineHeight)
      return `<tspan x="${round(textX)}" dy="${dy}">${escapeXml(line)}</tspan>`
    }).join('')

    const baseAttrs = `font-family='${fontStack}' font-size="${round(fontSize)}" font-weight="${bold ? 700 : 400}" `
      + `text-anchor="${anchorAttr}" xml:space="preserve"`
    const textElement = (paint: string) => `<text x="${round(textX)}" y="${round(firstBaseline)}" ${baseAttrs} ${paint}>${spans}</text>`

    const parts: string[] = []

    // 1) 底衬
    if (layer.background) {
      const pad = layer.background.padding
      // 高度按**字形墨迹**（不是文字块的行高）：上下留白才和左右一样宽，
      // 否则 1.32 倍行高会在首末行各多出 0.16em，底衬看着「上下特别松」。
      const inkH = textInkHeight(layer.lines.length, fontSize, block.lineHeight)
      const inkW = textInkWidth(block.width, fontSize)
      parts.push(
        `<rect x="${round(layer.x - inkW / 2 - pad)}" y="${round(layer.y - inkH / 2 - pad)}" `
        + `width="${round(inkW + pad * 2)}" height="${round(inkH + pad * 2)}" `
        + `rx="${round(layer.background.radius)}" ry="${round(layer.background.radius)}" `
        + `fill="${layer.background.color}" fill-opacity="${round(layer.background.opacity)}"/>`,
      )
    }

    // 2) 阴影：偏移副本 + 可选柔边（由粗到细的多层描边近似高斯模糊，librsvg 对 filter 的支持看版本）
    if (layer.shadow) {
      const { color: shadowColor, opacity: shadowOpacity, offset, blur } = layer.shadow
      const paint = `fill="${shadowColor}" fill-opacity="${round(shadowOpacity)}"`
      if (blur <= 0.5) {
        parts.push(`<g transform="translate(${round(offset)} ${round(offset)})">${textElement(paint)}</g>`)
      } else {
        const rings = [1.6, 1.1, 0.65]
        const blurParts = rings.map((scale, index) => textElement(
          `${paint} stroke="${shadowColor}" stroke-opacity="${round(shadowOpacity * (0.5 - index * 0.12))}" `
          + `stroke-width="${round(blur * scale)}" stroke-linejoin="round"`,
        )).join('')
        parts.push(
          `<g transform="translate(${round(offset)} ${round(offset)})">${blurParts}`
          + `${textElement(paint)}</g>`,
        )
      }
    }

    // 3) 描边（轮廓） + 4) 填充
    if (layer.stroke) {
      parts.push(textElement(
        `fill="none" stroke="${layer.stroke.color}" stroke-opacity="${round(layer.stroke.opacity)}" `
        + `stroke-width="${round(layer.stroke.width)}" stroke-linejoin="round" stroke-linecap="round"`,
      ))
    }
    parts.push(textElement(`fill="${layer.color}" fill-opacity="${round(layer.opacity)}"`))

    const rotate = layer.rotation
      ? ` transform="rotate(${round(layer.rotation)} ${round(layer.x)} ${round(layer.y)})"`
      : ''
    // 各组已各自带 fill-opacity / stroke-opacity，外层不再叠整体透明度（否则「底色 50% + 文字 100%」做不出来）
    return `<g${rotate}>${parts.join('')}</g>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`
}

function round(value: number): string {
  return (Math.round(value * 100) / 100).toString()
}

/**
 * 设置 → 叠加层 SVG（预览与导出的唯一入口）。
 * 没有启用水印也没有页码时返回空串，调用方跳过合成。
 */
export function buildExportOverlaySvg(
  settings: LongExportSettings,
  size: { width: number; height: number },
  pageText: string,
): string {
  const layers = [
    ...watermarkLayers(settings.watermark, size.width, size.height, pageText),
    ...pageNumberLayers(settings.pageNumber, pageText, size.width, size.height),
  ]
  if (!layers.length) return ''
  return buildOverlaySvg(size.width, size.height, layers)
}

/** SVG → data URL（预览层直接当 src 用） */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

// ============================================================
// 导出计划：页码 / 文件名 / 时间
// ============================================================

export interface LongExportSourceRow {
  panelId: string
  chapterId: string
  chapterName: string
  imageUrl: string
}

export interface LongExportItem extends LongExportSourceRow {
  /** 第几张（从 0 开始，用于进度与文件名） */
  index: number
  /** 页码（模板里的 {n}） */
  pageNumber: number
  /** 导出文件名（含扩展名，去重后） */
  fileName: string
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

function formatDateParts(ms: number): { y: number; m: number; d: number; hh: number; mm: number; ss: number } {
  const date = new Date(ms)
  return {
    y: date.getFullYear(),
    m: date.getMonth() + 1,
    d: date.getDate(),
    hh: date.getHours(),
    mm: date.getMinutes(),
    ss: date.getSeconds(),
  }
}

/** EXIF 时间格式：`YYYY:MM:DD HH:mm:ss`（本地时间，和相机一致） */
export function formatExifDate(ms: number): string {
  const { y, m, d, hh, mm, ss } = formatDateParts(ms)
  return `${y}:${pad(m, 2)}:${pad(d, 2)} ${pad(hh, 2)}:${pad(mm, 2)}:${pad(ss, 2)}`
}

/** 文件名时间片段：`YYYYMMDD_HHmmss` */
export function formatFileStamp(ms: number): string {
  const { y, m, d, hh, mm, ss } = formatDateParts(ms)
  return `${y}${pad(m, 2)}${pad(d, 2)}_${pad(hh, 2)}${pad(mm, 2)}${pad(ss, 2)}`
}

/** mulberry32：小而稳的可重复随机（同 seed 同序列，重跑一遍导出文件名与时间不会乱跳） */
export function createRandom(seed: number): () => number {
  let state = (seed >>> 0) || 1
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 规划「拍摄时间」：把 N 张图摊到过去 `spanDays` 天里，**每张都不同、整体递增**。
 *
 * 为什么要递增：相册/文件管理默认按时间排序，若时间乱序，成图顺序就和分镜顺序对不上。
 * 为什么要有间隔：同一秒连出几十张，一眼就能看出是批量导出。
 */
export function planSpoofTimes(
  count: number,
  options: { now?: number; spanDays?: number; seed?: number; minGapMinutes?: number } = {},
): number[] {
  const total = Math.max(0, Math.round(count))
  if (!total) return []
  const now = options.now ?? Date.now()
  const spanDays = clamp(options.spanDays ?? 21, 0.05, 3650)
  const minGapMs = clamp(options.minGapMinutes ?? 37, 1, 24 * 60) * 60_000
  const random = createRandom(options.seed ?? 20261110)
  const span = spanDays * 86_400_000
  // 最近 1 小时留白：刚导出完就「10 秒前拍的」太假
  const end = now - 3_600_000
  const start = end - span

  const times = Array.from({ length: total }, () => start + random() * (end - start)).sort((a, b) => a - b)
  for (let i = 1; i < times.length; i += 1) {
    if (times[i] - times[i - 1] < minGapMs) {
      times[i] = times[i - 1] + minGapMs + Math.floor(random() * minGapMs)
    }
  }
  return times.map((time) => Math.min(time, end))
}

/**
 * 文件名清单。
 *
 * 顺序编号（`001.jpg`）看起来最整齐，但也最像批量产物；随机模式下用拍摄时间拼成
 * `IMG_20250314_182203.jpg`，与 EXIF 时间同源，相册里排序也自然。
 */
export function buildExportFileNames(
  count: number,
  options: {
    prefix?: string
    ext: string
    random: boolean
    times?: number[]
    seed?: number
  },
): string[] {
  const total = Math.max(0, Math.round(count))
  const ext = options.ext.startsWith('.') ? options.ext : `.${options.ext}`
  const prefix = (options.prefix ?? '').replace(/[\\/:*?"<>|]/g, '').slice(0, 24)
  const currentRandom = createRandom(options.seed ?? 7)
  const used = new Set<string>()
  const names: string[] = []

  for (let i = 0; i < total; i += 1) {
    let name: string
    if (options.random) {
      const stamp = formatFileStamp(options.times?.[i] ?? Date.now())
      const suffix = pad(Math.floor(currentRandom() * 100), 2)
      name = `IMG_${stamp}${suffix}${ext}`
    } else {
      name = `${prefix}${pad(i + 1, 3)}${ext}`
    }
    // 同一秒 + 同一后缀可能撞名（随机模式在密集时间里），撞了往后顺延
    let attempt = 0
    while (used.has(name)) {
      attempt += 1
      const base = name.replace(new RegExp(`(${ext.replace('.', '\\.')})$`), '')
      name = `${base}_${attempt}${ext}`
    }
    used.add(name)
    names.push(name)
  }
  return names
}

/** 章序 / 镜序 → 带页码与文件名的导出计划 */
export function buildExportItems(
  rows: LongExportSourceRow[],
  settings: Pick<LongExportSettings, 'pageNumber' | 'format' | 'sanitize' | 'namePrefix'>,
  options: { seed?: number; now?: number } = {},
): LongExportItem[] {
  const total = rows.length
  const times = planSpoofTimes(total, {
    now: options.now,
    spanDays: settings.sanitize.timeSpanDays,
    seed: options.seed,
  })
  const names = buildExportFileNames(total, {
    prefix: settings.namePrefix,
    ext: settings.format === 'png' ? '.png' : '.jpg',
    random: settings.sanitize.randomFileName,
    times,
    seed: options.seed,
  })
  return rows.map((row, index) => ({
    ...row,
    index,
    pageNumber: settings.pageNumber.startAt + index * settings.pageNumber.step,
    fileName: names[index],
  }))
}

/** 导出结果里给用户看的一句话摘要 */
export function summarizeExportSettings(settings: LongExportSettings): string[] {
  const parts: string[] = []
  if (settings.canvas?.enabled) {
    const option = canvasRatioOption(settings.canvas.ratio)
    const scale = Math.round(clamp(settings.canvas.imageScale, 0.3, 1) * 100)
    const extra: string[] = []
    if (settings.canvas.rotation) extra.push(`${Math.round(settings.canvas.rotation)}°`)
    if (settings.canvas.border) extra.push('边框')
    parts.push(
      `画布底 ${option.ratio ? option.label.replace(/\s/g, '') : '跟随原图'} · 图片 ${scale}%`
      + (extra.length ? ` · ${extra.join(' · ')}` : ''),
    )
  }
  const wm = settings.watermark
  // 开关开着但一层都不剩 = 用户把水印删掉了，摘要里不该冒出「水印「（空）」」
  if (wm.enabled && wm.layers.length) {
    const first = wm.layers[0]
    const text = first?.text?.trim() || '（空）'
    const extra = wm.random.enabled
      ? ` 随机 ×${Math.round(wm.random.count)}`
      : (wm.layers.length > 1 ? ` ×${wm.layers.length}` : '')
    parts.push(`水印「${text}」${extra}`)
  }
  if (settings.pageNumber.enabled && settings.pageNumber.layers.length) {
    const extra = settings.pageNumber.layers.length > 1 ? ` ×${settings.pageNumber.layers.length}` : ''
    parts.push(`页码「${settings.pageNumber.template || '{n}'}」从 ${settings.pageNumber.startAt} 起${extra}`)
  }
  if (settings.texture.enabled) parts.push('暗部手绘纹理')
  if (settings.sanitize.enabled) {
    const flags: string[] = []
    if (settings.sanitize.noise > 0) flags.push('噪声')
    if (settings.sanitize.microRotate) flags.push('微旋转')
    if (settings.sanitize.spoofTime) flags.push('时间重写')
    if (settings.sanitize.spoofDevice) flags.push('设备信息')
    if (settings.sanitize.randomFileName) flags.push('随机文件名')
    parts.push(`物理清洗${flags.length ? `（${flags.join(' / ')}）` : ''}`)
  }
  return parts
}

/**
 * 导出设置的**内容签名**：键序无关，只比内容。
 *
 * 用来判断「当前设置是否还等于正在套用的那个方案」——
 * 两边分别是 `normalizeLongExportSettings()` 新建的对象和页面上的 reactivity 代理，
 * 字段值一样但键序可能不同，直接 `JSON.stringify` 会「明明没改却判成改动」，
 * 下拉就一路跳回「本章自定义」。
 *
 * 数组顺序**有意义**（图层顺序、页码顺序），保持原样不排序。
 *
 * 🔴 **跳过 `id`**：图层 id 是 `createLayerId()` 每次新建都换的随机串，
 * `normalizeLongExportSettings()` 给缺图层的设置补默认层时也会现生成一个。
 * id 参与比较的话，「刚套用的方案」会立刻被判成「已经改过了」——
 * 下拉一路跳回自定义，回落逻辑形同虚设（e2e 抓到的就是这个）。
 */
export function settingsSignature(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(settingsSignature).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const body = Object.keys(record)
      // undefined 与「没有这个键」等价：老方案缺新字段时不该被判成不同
      .filter((key) => key !== 'id' && record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${settingsSignature(record[key])}`)
      .join(',')
    return `{${body}}`
  }
  return JSON.stringify(value) ?? 'null'
}
