/**
 * 长篇导出：单张成图的渲染管线（纹理 → 水印/页码 → 物理清洗 → 编码）。
 *
 * 只做「一张图进、一张图出」，不碰文件系统 —— 批量调度、命名、写盘时间戳都在
 * `comic-long-export.service.ts`。这样预览接口可以复用同一条管线（不落盘）。
 *
 * 管线顺序是刻意的：
 * 1. 纹理压在原图上（先压纹理，再叠字，水印才不会被纹理糊掉）；
 * 2. 水印 / 页码（SVG 由前端的同一套纯函数生成，预览所见即导出所得）；
 * 3. 物理清洗放在**最后**：噪声与微旋转要盖到水印上，否则水印区是一块「过分干净」的
 *    矩形，反而成了破绽；重编码则顺带把整张图的量化表打散。
 */

import sharp from 'sharp'
import {
  buildExportOverlaySvg,
  resolveCanvasLayout,
  type LongExportSettings,
  type LongExportTexture,
} from '../../src/modules/comic/utils/longExport'

export interface RenderLongImageOptions {
  settings: LongExportSettings
  /** 已按页码模板格式化好的文字（空串 = 不画页码） */
  pageText: string
  /** 每张图不同的随机种子：纹理、噪声、微旋转、抖动都跟着它变 */
  seed: number
  /** 预览模式：长边压到该像素以内（渲染快，观感一致） */
  previewMaxSize?: number
  /**
   * `base` = 只压纹理（预览用，水印/页码留给前端 DOM 层实时拖动）；
   * `final` = 全流程（真导出走这条）。
   */
  stage?: 'base' | 'final'
  /** 跳过水印/页码叠加：封面已经是成品，只做格式/清洗等通用处理 */
  skipOverlays?: boolean
  /** 写入 EXIF 的拍摄时间（毫秒）；不传则不写 */
  exifTime?: number
  /** 写入 EXIF 的设备信息；不传则只写时间 */
  /** 伪装机型画像（Make/Model/Software + 镜头与曝光规格）；见 `EXPORT_DEVICES` */
  exifDevice?: ExportDeviceProfile
}

export interface RenderedLongImage {
  data: Buffer
  width: number
  height: number
  /** 实际编码格式（jpg / png） */
  format: 'jpg' | 'png'
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

function mulberry32(seed: number): () => number {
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
 * 暗部手绘纹理：在原图的 raw 像素上直接算排线 + 颗粒。
 *
 * 为什么不用贴图合成：手绘感来自「线条随位置轻微抖动、暗部才压、亮部留白」，
 * 一张固定贴图铺上去会在大面积留白处露出明显的机械重复。直接按像素算，
 * 每张图的抖动相位也不同（seed 不同），同一批图看不出同一个模子。
 */
function applyHandTexture(
  data: Buffer,
  width: number,
  height: number,
  channels: number,
  texture: LongExportTexture,
  seed: number,
): void {
  const strength = clamp01(texture.strength)
  if (strength <= 0) return

  const angle = (texture.angle * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // 线距：按图宽千分比，最小 3px，避免小图上糊成一片
  const period = Math.max(3, (texture.density / 1000) * width)
  const darkOnly = texture.darkOnly
  const grain = clamp01(texture.grain)
  const random = mulberry32(seed * 2654435761)

  // 低频抖动表：让排线不是机器直线（每行/每列各一个 sin，避免逐像素三角函数）
  const wobbleX = new Float32Array(width)
  const wobbleY = new Float32Array(height)
  const phaseX = random() * Math.PI * 2
  const phaseY = random() * Math.PI * 2
  for (let x = 0; x < width; x += 1) wobbleX[x] = Math.sin(x * 0.037 + phaseX) * 1.6 + Math.sin(x * 0.011) * 2.2
  for (let y = 0; y < height; y += 1) wobbleY[y] = Math.sin(y * 0.029 + phaseY) * 1.6 + Math.sin(y * 0.008) * 2.2

  let noiseState = (seed * 1103515245 + 12345) >>> 0 || 1

  /**
   * 整数哈希 → 0~1。用来给每一小段排线一个稳定的「断线 / 变粗」随机值：
   * 全部连续不断的线看起来就是网点，断断续续才像手绘。
   */
  const hash = (a: number, b: number): number => {
    let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  for (let y = 0; y < height; y += 1) {
    const baseV = y * sin + wobbleY[y]
    const rowOffset = y * width * channels
    const seg = y >> 3
    for (let x = 0; x < width; x += 1) {
      const index = rowOffset + x * channels
      const r = data[index]
      const g = data[index + 1] ?? r
      const b = data[index + 2] ?? r
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      // 暗部权重：0.62 以上（中间调偏亮）完全不压，0.12 以下（深黑）吃满
      const mask = darkOnly ? Math.min(1, Math.max(0, (0.62 - luminance) / 0.5)) : 1
      if (mask <= 0.002) continue

      const u = (x * cos + baseV + wobbleX[x]) / period
      const cell = Math.floor(u)
      // 断线与粗细都按「格 + 行段」取随机：同一格内保持一致，跨格才不会是一条噪声
      const jitter = hash(cell, seg)
      let frac = u - cell + (jitter - 0.5) * 0.34
      if (frac < 0) frac += 1
      else if (frac >= 1) frac -= 1
      let stroke = 1 - Math.abs(frac - 0.5) * 4.2
      if (stroke < 0) stroke = 0
      // 约 1/5 的格子里线是断的 —— 手绘排线不会笔笔到底
      if (hash(cell * 7 + 13, seg * 3 + 5) < 0.2) stroke *= 0.2
      // 越暗线越粗
      stroke *= 0.62 + mask * 0.55

      // 更深的暗部再加一层交叉排线（方向 +63°），模拟手绘叠线
      let cross = 0
      if (mask > 0.55) {
        const u2 = (x * Math.cos(angle + 1.1) + y * Math.sin(angle + 1.1)) / (period * 1.45)
        const cell2 = Math.floor(u2)
        let frac2 = u2 - cell2 + (hash(cell2 * 3 + 1, seg * 5 + 2) - 0.5) * 0.3
        if (frac2 < 0) frac2 += 1
        else if (frac2 >= 1) frac2 -= 1
        let stroke2 = 1 - Math.abs(frac2 - 0.5) * 4.2
        if (stroke2 < 0) stroke2 = 0
        if (hash(cell2 * 11 + 7, seg * 9 + 3) < 0.28) stroke2 *= 0.2
        cross = stroke2 * (mask - 0.55) * 1.8
      }

      noiseState ^= noiseState << 13
      noiseState ^= noiseState >>> 17
      noiseState ^= noiseState << 5
      const grainValue = ((noiseState >>> 0) % 1024) / 1024

      const ink = stroke * 0.7 + cross * 0.26 + grainValue * grain * 0.5
      // 最深压到 52%，再深就成一块黑斑
      const factor = 1 - strength * mask * Math.min(1, ink) * 0.52
      data[index] = Math.min(255, Math.max(0, r * factor))
      if (channels > 1) data[index + 1] = Math.min(255, Math.max(0, g * factor))
      if (channels > 2) data[index + 2] = Math.min(255, Math.max(0, b * factor))
    }
  }
}

/** 非均匀噪声：破坏「同一模型出的图」在频域与量化表上的共性 */
function applyNoise(data: Buffer, channels: number, strength: number, seed: number): void {
  const amount = clamp01(strength) * 24
  if (amount <= 0) return
  let state = (seed * 1664525 + 1013904223) >>> 0 || 1
  for (let i = 0; i < data.length; i += channels) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    // 两个均匀数相加近似正态，避免纯白/纯黑处出现均匀噪点
    const n1 = ((state >>> 0) % 2048) / 2048
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    const n2 = ((state >>> 0) % 2048) / 2048
    const delta = (n1 + n2 - 1) * amount
    for (let c = 0; c < Math.min(3, channels); c += 1) {
      const value = data[i + c] + delta
      data[i + c] = value < 0 ? 0 : value > 255 ? 255 : value
    }
  }
}

/**
 * 一组看起来像「几台不同手机拍的」设备信息（同批次内按序循环取）。
 *
 * 光写 Make / Model / Software 是不够的：真手机照片的 EXIF 里还有镜头与曝光参数，
 * 只有 6 个字段的 EXIF 比没有更扎眼（1~3KB 才是常态）。这里的 `lens` / `exposure`
 * 是各机型主摄的真实规格，渲染时再按种子挑一档 ISO / 快门 —— 同一台机器不同帧曝光不同才像真的。
 */
export const EXPORT_DEVICES = [
  {
    make: 'samsung',
    model: 'SM-G9910',
    software: 'G9910ZHU3CVK1',
    lens: 'Samsung Galaxy S21 Back Camera 5.4mm f/1.8',
    exposure: { fNumber: 1.8, focalMm: 5.4, isos: [100, 125, 160, 200, 250, 320], shutters: [120, 160, 250, 320] },
  },
  {
    make: 'Xiaomi',
    model: '2211133C',
    software: 'MIUI/V14.0.6.0.TMBCNXM',
    lens: 'Xiaomi 13 back camera 5.26mm f/1.7',
    exposure: { fNumber: 1.7, focalMm: 5.26, isos: [125, 160, 200, 250, 320, 400], shutters: [100, 160, 200, 250] },
  },
  {
    make: 'HUAWEI',
    model: 'ALN-AL00',
    software: 'ALN-AL00 4.2.0.168',
    lens: 'HUAWEI Mate 60 Back Camera 5.6mm f/1.4',
    exposure: { fNumber: 1.4, focalMm: 5.6, isos: [80, 100, 125, 160, 200, 250], shutters: [160, 250, 320, 400] },
  },
  {
    make: 'OPPO',
    model: 'PGFM10',
    software: 'PGFM10_13.1.0.130',
    lens: 'OPPO Find X6 Back Camera 5.6mm f/1.8',
    exposure: { fNumber: 1.8, focalMm: 5.6, isos: [100, 125, 160, 200, 250, 320], shutters: [120, 200, 250, 320] },
  },
  {
    make: 'vivo',
    model: 'V2219A',
    software: 'V2219A_A_13.1.7.7',
    lens: 'vivo V2219A Back Camera 4.5mm f/1.8',
    exposure: { fNumber: 1.8, focalMm: 4.5, isos: [125, 160, 200, 250, 320, 400], shutters: [100, 160, 250, 320] },
  },
  {
    make: 'Apple',
    model: 'iPhone 14',
    software: '17.4.1',
    lens: 'iPhone 14 back camera 5.7mm f/1.5',
    exposure: { fNumber: 1.5, focalMm: 5.7, isos: [64, 80, 100, 125, 160, 200], shutters: [120, 180, 240, 320] },
  },
] as const

/** `EXPORT_DEVICES` 里的一项（渲染时按序取一台） */
export type ExportDeviceProfile = (typeof EXPORT_DEVICES)[number]

/** `#rgb` / `#rrggbb` → sharp 的 rgb 对象（非法值按白色） */
function parseHexColor(value: string): { r: number; g: number; b: number } {
  const hex = (value || '').replace('#', '').trim()
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex.padEnd(6, '0')
  const int = Number.parseInt(full.slice(0, 6), 16)
  if (!Number.isFinite(int)) return { r: 255, g: 255, b: 255 }
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 }
}

/**
 * 圆角遮罩：用 SVG 圆角矩形当蒙版，`dest-in` 只保留矩形内的像素。
 *
 * 不用 `sharp.composite` 直接叠一个圆角背景色 —— 那样圆角外会被涂成背景色，
 * 而不是透明，图片压到底色上时圆角外侧那一圈会露出硬边。
 */
async function roundCorners(
  buffer: Buffer,
  width: number,
  height: number,
  radius: number,
): Promise<Buffer> {
  const mask = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
    + `<rect width="${width}" height="${height}" rx="${radius}" ry="${radius}" fill="#ffffff"/></svg>`
  return sharp(buffer)
    .ensureAlpha()
    .composite([{ input: Buffer.from(mask), blend: 'dest-in' }])
    .png()
    .toBuffer()
}

/** 图片描边：画一个比图片大 `borderWidth` 的圆角矩形当相框，图片叠在正中 */
async function frameBorder(
  buffer: Buffer,
  width: number,
  height: number,
  radius: number,
  borderWidth: number,
  color: string,
): Promise<Buffer> {
  const outerWidth = width + borderWidth * 2
  const outerHeight = height + borderWidth * 2
  const rgb = parseHexColor(color)
  const hex = `rgb(${rgb.r},${rgb.g},${rgb.b})`
  // 外圆角 = 内圆角 + 描边宽：同心圆角，内侧边缘才不会和图片的圆角错开
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outerWidth}" height="${outerHeight}">`
    + `<rect width="${outerWidth}" height="${outerHeight}" rx="${radius + borderWidth}" ry="${radius + borderWidth}" fill="${hex}"/></svg>`
  return sharp(Buffer.from(svg))
    .png()
    .composite([{ input: buffer, left: borderWidth, top: borderWidth }])
    .png()
    .toBuffer()
}

/** 把一层贴到「画布尺寸的透明底」上：后续合成全部用 top/left = 0，不用再算偏移 */
async function placeOnCanvas(
  layer: Buffer,
  left: number,
  top: number,
  width: number,
  height: number,
): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: layer, left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) }])
    .png()
    .toBuffer()
}

/** 竖直平移：保持画布尺寸，多出来的部分补透明（负偏移也能处理） */
async function shiftVertically(
  buffer: Buffer,
  width: number,
  height: number,
  offsetY: number,
): Promise<Buffer> {
  const shift = Math.round(offsetY)
  if (!shift) return buffer
  if (shift > 0) {
    const keep = Math.max(1, height - shift)
    return sharp(buffer)
      .extract({ left: 0, top: 0, width, height: keep })
      .extend({ bottom: Math.min(shift, height - 1), background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer()
  }
  const cut = Math.min(-shift, height - 1)
  return sharp(buffer)
    .extract({ left: 0, top: cut, width, height: Math.max(1, height - cut) })
    .extend({ bottom: cut, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
}

/**
 * 图片投影：**剪影法**。
 *
 * 黑底（alpha = 浓度）+ 图片的 alpha 做 `dest-in` → 得到与图片形状完全一致的纯黑剪影，
 * 再模糊、再竖直平移。这样圆角、描边、旋转都天然跟着走。
 *
 * 旧做法是「按 rect 画一个圆角矩形 SVG 再 blur」——图片一旦旋转，投影还是个直角方块，
 * 一眼假；加描边后影子也比图片小一圈。
 */
async function silhouetteShadow(
  layer: Buffer,
  width: number,
  height: number,
  opacity: number,
  offsetY: number,
  blur: number,
): Promise<Buffer> {
  const solid = await sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: Math.min(1, Math.max(0, opacity)) } },
  })
    .png()
    .toBuffer()
  let shadow = await sharp(solid).composite([{ input: layer, blend: 'dest-in' }]).png().toBuffer()
  if (blur >= 0.3) shadow = await sharp(shadow).blur(Math.min(60, blur)).png().toBuffer()
  return shiftVertically(shadow, width, height, offsetY)
}

/**
 * 渲染一张。
 *
 * @throws 读不出尺寸 / 解码失败时抛错，由调用方记录到 `failed` 并继续处理下一张 ——
 *         一张坏图不该让整批导出中断。
 */
export async function renderLongExportImage(
  input: Buffer,
  options: RenderLongImageOptions,
): Promise<RenderedLongImage> {
  const { settings, seed } = options
  const stage = options.stage ?? 'final'
  const format: 'jpg' | 'png' = settings.format === 'png' ? 'png' : 'jpg'
  const canvasConfig = settings.canvas
  const canvasEnabled = !!canvasConfig?.enabled
  // 未启用画布时用白色：旋转补边与原来一致，不会突然带上一层用户设的底色
  const canvasColor = parseHexColor(canvasEnabled ? (canvasConfig?.color ?? '#ffffff') : '#ffffff')

  const source = sharp(input, { failOnError: false, limitInputPixels: 268402689 }).rotate()
  const meta = await source.metadata()
  const orientation = meta.orientation ?? 1
  const swapped = orientation >= 5 && orientation <= 8
  const srcWidth = Math.round((swapped ? meta.height : meta.width) ?? 0)
  const srcHeight = Math.round((swapped ? meta.width : meta.height) ?? 0)
  if (!srcWidth || !srcHeight) throw new Error('无法读取图片尺寸')

  // 输出尺寸 = 画布尺寸（未启用画布时等于原图），再按预览上限整体缩一次
  const layout = resolveCanvasLayout(srcWidth, srcHeight, canvasConfig)
  const limit = options.previewMaxSize
  const shrink = limit && Math.max(layout.width, layout.height) > limit
    ? limit / Math.max(layout.width, layout.height)
    : 1
  const width = Math.max(1, Math.round(layout.width * shrink))
  const height = Math.max(1, Math.round(layout.height * shrink))
  const rect = {
    x: Math.round(layout.image.x * shrink),
    y: Math.round(layout.image.y * shrink),
    width: Math.max(1, Math.round(layout.image.width * shrink)),
    height: Math.max(1, Math.round(layout.image.height * shrink)),
  }
  const radius = Math.max(0, layout.radius * shrink)

  // ---- 1. 图片层：缩放 → 暗部纹理 ----
  // 先缩到画布里的尺寸再压纹理：纹理周期按图宽千分比算，缩小后线条跟着变细、视觉一致，
  // 而且比「先按原图逐像素算纹理再缩」快一个数量级（大图逐像素很贵）。
  let image = sharp(await source.png().toBuffer()).resize(rect.width, rect.height, { fit: 'fill' })
  if (settings.texture.enabled) {
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
    applyHandTexture(data, info.width, info.height, info.channels, settings.texture, seed)
    image = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
  }
  let imageBuffer = await image.png().toBuffer()

  // ---- 2. 合成到画布：底色 → 投影 → 圆角/描边/旋转后的图片 ----
  if (canvasEnabled) {
    if (radius >= 0.5) imageBuffer = await roundCorners(imageBuffer, rect.width, rect.height, radius)

    // 描边画在圆角之外（相框式），所以必须在圆角裁切之后、旋转之前
    const borderWidth = Math.round(layout.borderWidth * shrink)
    if (borderWidth >= 1) {
      imageBuffer = await frameBorder(
        imageBuffer,
        rect.width,
        rect.height,
        radius,
        borderWidth,
        canvasConfig.borderColor,
      )
    }

    // 旋转放在最后一层做：`.rotate()` 会按外接盒扩大输出，所以叠放位置用 bounds（含旋转/描边）
    if (layout.rotation) {
      imageBuffer = await sharp(imageBuffer)
        .rotate(layout.rotation, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer()
    }

    const placed = await placeOnCanvas(
      imageBuffer,
      layout.bounds.x * shrink,
      layout.bounds.y * shrink,
      width,
      height,
    )

    const layers: Array<{ input: Buffer; top: number; left: number }> = []
    if (canvasConfig.shadow && canvasConfig.shadowOpacity > 0) {
      layers.push({
        input: await silhouetteShadow(
          placed,
          width,
          height,
          Math.min(1, Math.max(0, canvasConfig.shadowOpacity)),
          layout.shadowOffsetY * shrink,
          layout.shadowBlur * shrink,
        ),
        top: 0,
        left: 0,
      })
    }
    layers.push({ input: placed, top: 0, left: 0 })
    const composed = await sharp({
      create: { width, height, channels: 4, background: { ...canvasColor, alpha: 1 } },
    }).composite(layers).png().toBuffer()
    image = sharp(composed)
  } else {
    image = sharp(imageBuffer)
  }

  // ---- 2. 水印 / 页码（与预览同一段 SVG） ----
  if (stage === 'final' && !options.skipOverlays) {
    const svg = buildExportOverlaySvg(settings, { width, height }, options.pageText)
    if (svg) {
      const overlay = await sharp(Buffer.from(svg)).png().toBuffer()
      image = image.composite([{ input: overlay, top: 0, left: 0 }])
    }
  }

  // ---- 3. 物理清洗 ----
  if (settings.sanitize.enabled && stage === 'final') {
    if (settings.sanitize.noise > 0) {
      const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
      applyNoise(data, info.channels, settings.sanitize.noise, seed)
      image = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    }

    const random = mulberry32(seed + 991)
    if (settings.sanitize.microRotate) {
      // ±0.3°：肉眼看不出，但足以打乱像素网格与 PRNU 指纹
      const angle = (random() - 0.5) * 0.6
      const jitter = settings.sanitize.resizeJitterPct / 100
      const scale = 1 + (random() - 0.5) * 2 * jitter
      const rotated = await image
        .rotate(angle, { background: { ...canvasColor, alpha: 1 } })
        .png()
        .toBuffer()
      // 旋转后四角会带白边：放大一点点再按原尺寸裁中（cover），白边被裁掉
      image = sharp(rotated).resize(Math.round(width * scale), Math.round(height * scale), { fit: 'cover' })
    } else if (settings.sanitize.resizeJitterPct > 0) {
      const jitter = settings.sanitize.resizeJitterPct / 100
      const scale = 1 + (random() - 0.5) * 2 * jitter
      image = image.resize(Math.round(width * scale), Math.round(height * scale), { fit: 'cover' })
    }
  }

  // ---- 4. 编码 + EXIF ----
  const exif = options.exifTime
    ? buildExif(options.exifDevice, options.exifTime, width, height, seed)
    : undefined

  let pipeline = image
  if (exif) {
    // 🔴 `withMetadata` 同时保住 ICC：删掉它 sharp 会剥 profile，P3 源图直接偏色
    pipeline = pipeline.withMetadata({ exif })
  }

  // 一批图的 quality / 编码方式完全一致，本身就是「批量产物」的指纹：
  // 真照片的量化表各不相同。开启清洗后每张在 ±2 内浮动（实测 ±4 会让同一批图的
  // 体积差到 5 倍 —— 漫画大面积平色对 quality 特别敏感，太散反而像参数没统一），
  // 偶尔给一张渐进式（手机直出几乎都是 baseline，所以渐进只是少数）。
  const encodeRandom = mulberry32(seed + 7717)
  // 回落值跟「视觉无损」档一致（100）：调用方没填时不要凭空把质量降下来。
  let quality = Math.min(100, Math.max(60, Math.round(settings.sanitize.quality || 100)))
  let progressive = true
  if (settings.sanitize.enabled) {
    quality = Math.min(100, Math.max(60, quality + Math.round((encodeRandom() - 0.5) * 4)))
    progressive = encodeRandom() < 0.15
  }

  const data = format === 'png'
    ? await pipeline.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
    : await pipeline.jpeg({
      quality,
      // 4:2:0 / 4:4:4 由独立字段决定，不再跟着清洗开关走
      chromaSubsampling: settings.sanitize.chromaSubsample ? '4:2:0' : '4:4:4',
      progressive,
    }).toBuffer({ resolveWithObject: true })

  // 尺寸抖动 / 旋转裁切后实际尺寸会跟原图差几个像素，这里报**真实输出尺寸**
  return {
    data: data.data,
    width: data.info.width,
    height: data.info.height,
    format,
  }
}

/**
 * 组装要写进 JPEG 的 EXIF。
 *
 * 只写时间 + Make/Model/Software 是不够的：真手机照片 1~3KB，带镜头与曝光参数，
 * 一张只有 6 个字段的 EXIF 比没有更扎眼。这里补齐主摄规格，并按种子挑一档 ISO / 快门
 * —— 同一台机器不同帧曝光不同才像真的，全部固定反而像模板。
 *
 * 分辨率写**真实输出尺寸**：和 PixelXDimension 对不上的 EXIF 是一眼假。
 */
function buildExif(
  device: ExportDeviceProfile | undefined,
  time: number,
  width: number,
  height: number,
  seed: number,
): Record<string, Record<string, string>> {
  const stamp = formatExifStamp(time)
  const ifd0: Record<string, string> = {
    DateTime: stamp,
    Orientation: '1',
    XResolution: '72',
    YResolution: '72',
    ResolutionUnit: '2',
  }
  const ifd2: Record<string, string> = {
    DateTimeOriginal: stamp,
    DateTimeDigitized: stamp,
    PixelXDimension: String(width),
    PixelYDimension: String(height),
  }
  if (device) {
    ifd0.Make = device.make
    ifd0.Model = device.model
    ifd0.Software = device.software
    const random = mulberry32(seed + 5171)
    const iso = device.exposure.isos[Math.floor(random() * device.exposure.isos.length)]
    const shutter = device.exposure.shutters[Math.floor(random() * device.exposure.shutters.length)]
    ifd2.LensModel = device.lens
    ifd2.ExposureTime = `1/${shutter}`
    ifd2.FNumber = `${Math.round(device.exposure.fNumber * 10)}/10`
    ifd2.ISOSpeedRatings = String(iso)
    ifd2.FocalLength = `${Math.round(device.exposure.focalMm * 100)}/100`
    ifd2.WhiteBalance = '0'
    ifd2.Flash = '16'
    ifd2.MeteringMode = '5'
    ifd2.ExposureProgram = '2'
  }
  return { IFD0: ifd0, IFD2: ifd2 }
}

/** EXIF 时间格式：`YYYY:MM:DD HH:mm:ss`（本地时间） */
function formatExifStamp(ms: number): string {
  const date = new Date(ms)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}:${two(date.getMonth() + 1)}:${two(date.getDate())} `
    + `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}
