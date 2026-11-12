import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { renderLongExportImage, EXPORT_DEVICES } from '../../electron/services/comic-export-render'
import { defaultLongExportSettings } from '../../src/modules/comic/utils/longExport'
import type { LongExportSettings } from '../../src/modules/comic/types'

/**
 * 主进程渲染管线的集成测试（不需要 Electron：只用到 sharp）。
 *
 * 覆盖的都是「肉眼看不出但会出事」的点：尺寸被悄悄改掉、纹理压到亮部、
 * 清洗后元数据反而带上了、EXIF 时间没写进去。
 */

/** 左半黑右半白的测试图：黑区应该吃到纹理，白区一点都不能动 */
async function makeHalfDark(width = 240, height = 320): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="#ffffff"/>
    <rect x="0" y="0" width="${Math.round(width / 2)}" height="${height}" fill="#141418"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

/** 纯色测试图：旋转 / 描边的像素断言用纯色最不容易误判 */
async function makeSolid(width: number, height: number, color: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="${color}"/></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

function withSettings(patch: (settings: LongExportSettings) => void): LongExportSettings {  const settings = defaultLongExportSettings()
  patch(settings)
  return settings
}

async function rawPixels(buffer: Buffer) {
  const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, info }
}

/** JPEG 的 SOF 标记：0xC0 = baseline，0xC2 = progressive（按段跳，不受熵编码数据干扰） */
function jpegFrameMarker(buffer: Buffer): number {
  let offset = 2
  while (offset < buffer.length - 1) {
    if (buffer[offset] !== 0xff) return 0
    const marker = buffer[offset + 1]
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) return marker
    offset += 2 + buffer.readUInt16BE(offset + 2)
  }
  return 0
}

/**
 * JPEG 第一个分量（亮度 Y）的采样因子。
 *
 * SOF 段结构：marker(2) len(2) precision(1) height(2) width(2) nComp(1) [compId(1) sampling(1) quant(1)]…
 * 0x22 = 水平/垂直各采 2 次 → 4:2:0（色度减半）；0x11 = 4:4:4。
 */
function jpegLumaSampling(buffer: Buffer): number {
  let offset = 2
  while (offset < buffer.length - 1) {
    if (buffer[offset] !== 0xff) return 0
    const marker = buffer[offset + 1]
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) return buffer[offset + 11]
    offset += 2 + buffer.readUInt16BE(offset + 2)
  }
  return 0
}

/** 读 JPEG 第一张量化表（DQT，Pq=0 时 64 个 8bit 值）；q100 的标准行为是 64 个值全为 1 */
function jpegQuantTable(buffer: Buffer): number[] {
  let offset = 2
  while (offset < buffer.length - 1) {
    if (buffer[offset] !== 0xff) return []
    const marker = buffer[offset + 1]
    if (marker === 0xdb) {
      const wide = (buffer[offset + 4] >> 4) === 1
      const table: number[] = []
      for (let i = 0; i < 64; i += 1) {
        table.push(wide ? buffer.readUInt16BE(offset + 5 + i * 2) : buffer[offset + 5 + i])
      }
      return table
    }
    offset += 2 + buffer.readUInt16BE(offset + 2)
  }
  return []
}

/** 极简 TIFF 解析：只取 IFD0 / ExifIFD 的 tag id 与单值数字标签（够验「写进去了没」） */
function readExifTags(buffer: Buffer): { ifd0: number[]; exif: number[]; numbers: Record<number, number> } {
  let start = 0
  for (let i = 0; i < Math.min(buffer.length - 8, 64); i += 1) {
    if (buffer[i] === 0x49 && buffer[i + 1] === 0x49 && buffer[i + 2] === 0x2a) { start = i; break }
    if (buffer[i] === 0x4d && buffer[i + 1] === 0x4d && buffer[i + 2] === 0x00 && buffer[i + 3] === 0x2a) { start = i; break }
  }
  const le = buffer[start] === 0x49
  const u16 = (offset: number) => (le ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset))
  const u32 = (offset: number) => (le ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset))
  const numbers: Record<number, number> = {}
  const walk = (ifdOffset: number): { tags: number[]; exifPointer: number } => {
    const abs = start + ifdOffset
    const count = u16(abs)
    const tags: number[] = []
    let exifPointer = 0
    for (let i = 0; i < count; i += 1) {
      const entry = abs + 2 + i * 12
      const tag = u16(entry)
      const type = u16(entry + 2)
      tags.push(tag)
      if (tag === 0x8769) exifPointer = u32(entry + 8)
      if (type === 3) numbers[tag] = u16(entry + 8)
      else if (type === 4) numbers[tag] = u32(entry + 8)
    }
    return { tags, exifPointer }
  }
  const ifd0 = walk(u32(start + 4))
  const exif = ifd0.exifPointer ? walk(ifd0.exifPointer).tags : []
  return { ifd0: ifd0.tags, exif, numbers }
}

describe('长篇导出渲染管线', () => {
  it('全部关掉时保持原尺寸、输出 JPG、不写 EXIF（baseline 基准）', async () => {
    const input = await makeHalfDark()
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'jpg'
        s.sanitize.enabled = false
      }),
      pageText: '',
      seed: 1,
    })
    expect(result.format).toBe('jpg')
    expect(result.width).toBe(240)
    expect(result.height).toBe(320)
    const meta = await sharp(result.data).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.exif).toBeUndefined()
  })

  it('默认设置就是 PNG + 视觉无损：像素尺寸不变、带上相机 EXIF', async () => {
    const input = await makeHalfDark()
    const result = await renderLongExportImage(input, {
      settings: defaultLongExportSettings(),
      pageText: '',
      seed: 1,
      exifTime: new Date('2025-05-01T10:00:00').getTime(),
    })
    expect(result.format).toBe('png')
    expect(result.width).toBe(240)
    expect(result.height).toBe(320)
    const meta = await sharp(result.data).metadata()
    expect(meta.format).toBe('png')
    expect(meta.exif).toBeDefined()
  })

  it('纹理只压暗部：黑区变暗、白区像素不变', async () => {
    const input = await makeHalfDark()
    const plain = await renderLongExportImage(input, {
      settings: defaultLongExportSettings(),
      pageText: '',
      seed: 7,
    })
    const textured = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.texture.enabled = true
        s.texture.strength = 0.9
        s.texture.density = 12
      }),
      pageText: '',
      seed: 7,
    })
    const before = await rawPixels(plain.data)
    const after = await rawPixels(textured.data)

    const sample = (pixels: { data: Buffer; info: sharp.OutputInfo }, x: number, y: number) => {
      const index = (y * pixels.info.width + x) * 3
      return (pixels.data[index] + pixels.data[index + 1] + pixels.data[index + 2]) / 3
    }

    // 黑区：整块要明显变暗（单点采样会被「正好落在断线处」影响，改用平均 + 占比）
    let darkSum = 0
    let darkPoints = 0
    let darkCount = 0
    for (let y = 40; y < 280; y += 4) {
      const drop = sample(before, 40, y) - sample(after, 40, y)
      darkSum += drop
      if (drop > 3) darkPoints += 1
      darkCount += 1
    }
    expect(darkSum / darkCount).toBeGreaterThan(2)
    expect(darkPoints).toBeGreaterThan(darkCount / 3)

    // 白区：一点都不能被压（0.62 以上不参与）
    for (let y = 40; y < 280; y += 20) {
      expect(sample(after, 200, y)).toBe(sample(before, 200, y))
    }
  })

  it('叠加水印会改变指定区域的像素', async () => {
    const input = await makeHalfDark()
    const base = await renderLongExportImage(input, {
      settings: defaultLongExportSettings(),
      pageText: '',
      seed: 3,
    })
    const withMark = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.watermark.enabled = true
        s.watermark.layers[0].text = '水印测试'
        s.watermark.layers[0].fontSizePct = 8
        s.watermark.layers[0].color = '#000000'
        s.watermark.layers[0].anchor = 'middle-center'
        s.watermark.layers[0].shadowEnabled = false
      }),
      pageText: '',
      seed: 3,
    })
    const a = await rawPixels(base.data)
    const b = await rawPixels(withMark.data)
    let diff = 0
    for (let i = 0; i < a.data.length; i += 1) {
      if (Math.abs(a.data[i] - b.data[i]) > 12) diff += 1
    }
    expect(diff).toBeGreaterThan(100)
  })

  it('物理清洗后尺寸只允许小幅抖动，且不带任何元数据', async () => {
    const input = await makeHalfDark(300, 400)
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.sanitize.enabled = true
        s.sanitize.noise = 0.4
        s.sanitize.microRotate = true
        s.sanitize.resizeJitterPct = 0.6
      }),
      pageText: '',
      seed: 5,
    })
    expect(Math.abs(result.width - 300)).toBeLessThanOrEqual(3)
    expect(Math.abs(result.height - 400)).toBeLessThanOrEqual(4)
    const meta = await sharp(result.data).metadata()
    expect(meta.exif).toBeUndefined()
    expect(meta.iptc).toBeUndefined()
  })

  it('🔴 设备信息要带曝光组：只有型号和时间的 EXIF 比没有更假', async () => {
    const input = await makeHalfDark(240, 320)
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => { s.format = 'jpg' }),
      pageText: '',
      seed: 4,
      exifTime: new Date('2025-03-14T18:22:03').getTime(),
      exifDevice: EXPORT_DEVICES[1],
    })
    const meta = await sharp(result.data).metadata()
    expect(meta.exif).toBeTruthy()
    const tags = readExifTags(meta.exif as Buffer)
    // IFD0：厂牌 / 型号 / 固件 / 时间 / 方向
    expect(tags.ifd0).toEqual(expect.arrayContaining([0x10f, 0x110, 0x131, 0x132, 0x112]))
    // ExifIFD：原始时间 / 快门 / 光圈 / ISO / 焦距 / 镜头 / 分辨率
    expect(tags.exif).toEqual(expect.arrayContaining([
      0x9003, 0x829a, 0x829d, 0x8827, 0x920a, 0xa434, 0xa002, 0xa003,
    ]))
    // 真实手机照片 1~3KB；360B 那种「只有 6 个字段的 EXIF」一眼假
    expect((meta.exif as Buffer).length).toBeGreaterThan(450)
    // 分辨率必须等于真实输出尺寸，对不上就是模板痕迹
    expect(tags.numbers[0xa002]).toBe(result.width)
    expect(tags.numbers[0xa003]).toBe(result.height)
    // ISO / 焦距要落在设备画像范围内，不是随手编的数
    expect(EXPORT_DEVICES[1].exposure.isos).toContain(tags.numbers[0x8827])
  })

  it('同一 seed 编码结果完全一致（预览反复刷不会闪）', async () => {
    const input = await makeHalfDark(240, 320)
    const run = () => renderLongExportImage(input, {
      settings: withSettings((s) => { s.format = 'jpg'; s.sanitize.enabled = true }),
      pageText: '',
      seed: 11,
      exifTime: new Date('2025-03-14T18:22:03').getTime(),
      exifDevice: EXPORT_DEVICES[0],
    })
    const [a, b] = await Promise.all([run(), run()])
    expect(a.data.equals(b.data)).toBe(true)
  })

  it('开启清洗后编码方式不再千篇一律（以 baseline 为主，偶尔渐进）', async () => {
    const input = await makeHalfDark(240, 320)
    const settings = withSettings((s) => { s.format = 'jpg'; s.sanitize.enabled = true })
    const markers: number[] = []
    for (let seed = 1; seed <= 24; seed += 1) {
      const result = await renderLongExportImage(input, { settings, pageText: '', seed })
      markers.push(jpegFrameMarker(result.data))
    }
    // 手机直出几乎都是 baseline：一批图全是 progressive 本身就是批量指纹
    expect(markers.filter((m) => m === 0xc0).length).toBeGreaterThan(markers.length / 2)
    expect(markers.every((m) => m === 0xc0 || m === 0xc2)).toBe(true)
  })

  it('关闭清洗时保持确定性（quality / 编码方式都不随机）', async () => {
    const input = await makeHalfDark(240, 320)
    const settings = withSettings((s) => { s.format = 'jpg'; s.sanitize.enabled = false })
    for (let seed = 1; seed <= 4; seed += 1) {
      const result = await renderLongExportImage(input, { settings, pageText: '', seed })
      expect(jpegFrameMarker(result.data)).toBe(0xc2)
    }
  })

  it('🔴 色度子采样由独立字段决定，不再跟清洗开关绑死', async () => {
    const input = await makeHalfDark(240, 320)
    const run = (patch: Record<string, unknown>) => renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'jpg'
        Object.assign(s.sanitize, patch)
      }),
      pageText: '',
      seed: 3,
    })

    // 清洗开着，也能单独要 4:4:4 —— 以前这里一定是 4:2:0
    const half = await run({ enabled: true, chromaSubsample: true })
    const full = await run({ enabled: true, chromaSubsample: false })
    expect(jpegLumaSampling(half.data)).toBe(0x22)
    expect(jpegLumaSampling(full.data)).toBe(0x11)

    // 清洗关掉时同样听字段的（以前这条路恒 4:4:4，改不了）
    const offHalf = await run({ enabled: false, chromaSubsample: true })
    expect(jpegLumaSampling(offHalf.data)).toBe(0x22)
  })

  it('质量上限到 100（以前被夹在 98）', async () => {
    const input = await makeHalfDark(240, 320)
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'jpg'
        s.sanitize.enabled = false
        s.sanitize.quality = 100
      }),
      pageText: '',
      seed: 3,
    })
    // q100 的量化表几乎全 1，同样画质下体积应明显大于 q94
    const q94 = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'jpg'
        s.sanitize.enabled = false
        s.sanitize.quality = 94
      }),
      pageText: '',
      seed: 3,
    })
    // q100 的量化表全为 1（libjpeg 的标准行为）；q94 一定带大于 1 的量化步长
    expect(Math.max(...jpegQuantTable(result.data))).toBe(1)
    expect(Math.max(...jpegQuantTable(q94.data))).toBeGreaterThan(1)
  })

  it('给了拍摄时间就写进 EXIF（相册里才像真拍的）', async () => {
    const input = await makeHalfDark()
    const time = new Date('2025-03-14T18:22:03').getTime()
    const result = await renderLongExportImage(input, {
      settings: defaultLongExportSettings(),
      pageText: '',
      seed: 2,
      exifTime: time,
      exifDevice: EXPORT_DEVICES[0],
    })
    const meta = await sharp(result.data).metadata()
    expect(meta.exif).toBeDefined()
    const exifText = meta.exif!.toString('latin1')
    expect(exifText).toContain('2025:03:14 18:22:03')
    expect(exifText).toContain(EXPORT_DEVICES[0].make)
  })

  it('PNG 格式按设置输出 png', async () => {
    const input = await makeHalfDark()
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => { s.format = 'png' }),
      pageText: '',
      seed: 4,
    })
    expect(result.format).toBe('png')
    expect((await sharp(result.data).metadata()).format).toBe('png')
  })

  it('预览走 base 阶段时只压纹理、不画水印', async () => {
    const input = await makeHalfDark()
    const settings = withSettings((s) => {
      s.texture.enabled = true
      s.watermark.enabled = true
      s.watermark.layers[0].text = '不该出现'
      s.watermark.layers[0].fontSizePct = 12
    })
    const base = await renderLongExportImage(input, { settings, pageText: '第1页', seed: 8, stage: 'base' })
    const full = await renderLongExportImage(input, { settings, pageText: '第1页', seed: 8, stage: 'final' })
    const a = await rawPixels(base.data)
    const b = await rawPixels(full.data)
    let diff = 0
    for (let i = 0; i < a.data.length; i += 1) {
      if (Math.abs(a.data[i] - b.data[i]) > 10) diff += 1
    }
    expect(diff).toBeGreaterThan(100)
  })

  it('预览按 maxSize 降采样，长边不超过上限', async () => {
    const input = await makeHalfDark(400, 600)
    const result = await renderLongExportImage(input, {
      settings: defaultLongExportSettings(),
      pageText: '',
      seed: 6,
      previewMaxSize: 200,
    })
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(200)
    expect(result.width / result.height).toBeCloseTo(400 / 600, 1)
  })

  it('启用画布背景后输出尺寸变成画布尺寸，四周填底色', async () => {
    const input = await makeHalfDark(300, 400)
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'png'
        s.canvas.enabled = true
        s.canvas.ratio = '1:1'
        s.canvas.color = '#ff0000'
        s.canvas.imageScale = 0.6
        s.canvas.shadow = false
        // 像素断言要求纯色，噪点会把它推到 254
        s.sanitize.enabled = false
      }),
      pageText: '',
      seed: 9,
    })
    // 1:1 + 长边 400 → 400×400；图片 0.6 缩成 180×240 居中（x=110, y=80）
    expect(result.width).toBe(400)
    expect(result.height).toBe(400)

    const { data, info } = await sharp(result.data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const index = (y * info.width + x) * 3
      return [data[index], data[index + 1], data[index + 2]]
    }
    // 四角与图片上方都是底色
    expect(pixel(2, 2)).toEqual([255, 0, 0])
    expect(pixel(397, 397)).toEqual([255, 0, 0])
    expect(pixel(200, 20)).toEqual([255, 0, 0])
    // 图片区域内：左半是原图的深色，右半是白色
    expect(pixel(120, 200)[0]).toBeLessThan(60)
    expect(pixel(280, 200)[0]).toBeGreaterThan(230)
  })

  it('未启用画布时尺寸与像素都不受影响（回归）', async () => {
    const input = await makeHalfDark(300, 400)
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => { s.format = 'png'; s.canvas.imageScale = 0.5 }),
      pageText: '',
      seed: 10,
    })
    expect(result.width).toBe(300)
    expect(result.height).toBe(400)
  })

  it('图片旋转 45°：四角仍是底色，图片完整落在画布内', async () => {
    const input = await makeSolid(300, 400, '#00ff00')
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'png'
        s.canvas.enabled = true
        s.canvas.ratio = '1:1'
        s.canvas.color = '#ff0000'
        s.canvas.imageScale = 1
        s.canvas.rotation = 45
        s.canvas.shadow = false
        s.sanitize.enabled = false
      }),
      pageText: '',
      seed: 11,
    })
    expect(result.width).toBe(400)
    expect(result.height).toBe(400)

    const { data, info } = await sharp(result.data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const index = (y * info.width + x) * 3
      return [data[index], data[index + 1], data[index + 2]]
    }
    // 外接盒刚好贴住画布，四个角的空白三角仍然是底色
    expect(pixel(2, 2)).toEqual([255, 0, 0])
    expect(pixel(397, 397)).toEqual([255, 0, 0])
    expect(pixel(397, 2)).toEqual([255, 0, 0])
    expect(pixel(200, 200)).toEqual([0, 255, 0])

    // 绿色像素占比 ≈ 图片面积 / 画布面积（45° 时约 49%）：低于 40% 说明被裁了
    let green = 0
    for (let i = 0; i < data.length; i += 3) {
      if (data[i] < 40 && data[i + 1] > 200 && data[i + 2] < 40) green += 1
    }
    const ratio = green / (info.width * info.height)
    expect(ratio).toBeGreaterThan(0.4)
    expect(ratio).toBeLessThan(0.6)
  })

  it('图片描边：外侧一圈是边框色，内侧仍是图片', async () => {
    const input = await makeSolid(300, 400, '#00ff00')
    const result = await renderLongExportImage(input, {
      settings: withSettings((s) => {
        s.format = 'png'
        s.canvas.enabled = true
        s.canvas.ratio = '1:1'
        s.canvas.color = '#ff0000'
        s.canvas.imageScale = 0.6
        s.canvas.radiusPct = 0
        s.canvas.border = true
        s.canvas.borderColor = '#0000ff'
        s.canvas.borderWidthPct = 5
        s.canvas.shadow = false
        s.sanitize.enabled = false
      }),
      pageText: '',
      seed: 12,
    })
    // 1:1 长边 400 → 画布 400；图片 180×240 居中（x=110, y=80）；描边 5% ≈ 9px
    const { data, info } = await sharp(result.data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const index = (y * info.width + x) * 3
      return [data[index], data[index + 1], data[index + 2]]
    }
    expect(pixel(105, 200)).toEqual([0, 0, 255])
    expect(pixel(295, 200)).toEqual([0, 0, 255])
    expect(pixel(200, 75)).toEqual([0, 0, 255])
    expect(pixel(200, 200)).toEqual([0, 255, 0])
    // 描边外侧回到底色
    expect(pixel(92, 200)).toEqual([255, 0, 0])
    expect(pixel(200, 62)).toEqual([255, 0, 0])
  })
})
