import { describe, expect, it } from 'vitest'
import {
  buildExportFileNames,
  buildExportItems,
  buildExportOverlaySvg,
  clampImageOffset,
  applySanitizeProfile,
  buildOverlaySvg,
  defaultLongExportSettings,
  defaultTextLayer,
  estimateTextWidth,
  EXPORT_SANITIZE_PROFILES,
  matchSanitizeProfile,
  formatExifDate,
  formatFileStamp,
  formatPageNumber,
  layerVisualPadding,
  maxCanvasImageScale,
  measureTextBlock,
  nearestAnchor,
  normalizeLongExportSettings,
  normalizeRotation,
  pageNumberLayers,
  planSpoofTimes,
  resolveCanvasLayout,
  resolveTextBlock,
  resolveTextGeometry,
  rotatedBoxSize,
  snapAngle,
  snapImageOffset,
  settingsSignature,
  snapToStep,
  summarizeExportSettings,
  textInkHeight,
  textInkWidth,
  watermarkLayers,
  wrapLines,
  type LongExportSettings,
} from '../../src/modules/comic/utils/longExport'

function withSettings(patch: (settings: LongExportSettings) => void): LongExportSettings {
  const settings = defaultLongExportSettings()
  patch(settings)
  return settings
}

describe('长篇导出设置：归一化', () => {
  it('空输入给出完整默认值（v4 起画布可编辑图片，水印/页码按层存）', () => {
    const settings = normalizeLongExportSettings(null)
    expect(settings.version).toBe(4)
    expect(settings.canvas.enabled).toBe(false)
    expect(settings.canvas.ratio).toBe('3:4')
    expect(settings.canvas.offsetX).toBe(0)
    expect(settings.canvas.rotation).toBe(0)
    expect(settings.canvas.border).toBe(false)
    expect(settings.canvas.borderWidthPct).toBe(1.2)
    expect(settings.watermark.enabled).toBe(false)
    expect(settings.watermark.layers).toHaveLength(1)
    expect(settings.pageNumber.layers).toHaveLength(1)
    expect(settings.pageNumber.template).toBe('第{n}页')
    expect(settings.format).toBe('png')
    expect(settings.output).toBe('folder')
    // 默认要「原样输出」：画布与纹理都关，清洗开着但停在视觉无损档
    expect(settings.texture.enabled).toBe(false)
    expect(settings.sanitize.enabled).toBe(true)
    expect(settings.sanitize.noise).toBe(0.08)
    expect(settings.sanitize.microRotate).toBe(false)
    expect(settings.sanitize.resizeJitterPct).toBe(0)
    expect(settings.sanitize.quality).toBe(100)
    expect(settings.sanitize.chromaSubsample).toBe(false)
    expect(settings.sanitize.spoofTime).toBe(true)
    expect(settings.sanitize.spoofDevice).toBe(true)
    expect(settings.sanitize.timeSpanDays).toBe(21)
  })

  it('缺 format 字段用当前默认（PNG），明确存过 JPG 的保持 JPG', () => {
    expect(normalizeLongExportSettings({}).format).toBe('png')
    expect(normalizeLongExportSettings({ format: 'jpg' }).format).toBe('jpg')
    expect(normalizeLongExportSettings({ format: 'png' }).format).toBe('png')
  })

  it('越界数值被夹回范围，非法颜色回落默认', () => {
    const settings = normalizeLongExportSettings({
      watermark: { layers: [{ fontSizePct: 999, opacity: -1, color: 'red', marginXPct: 90 }] } as never,
      pageNumber: { startAt: -5, step: 0 } as never,
      texture: { strength: 5, density: 999 } as never,
      sanitize: { quality: 10, noise: 8, timeSpanDays: 9999 } as never,
    })
    const layer = settings.watermark.layers[0]
    expect(layer.fontSizePct).toBe(20)
    expect(layer.opacity).toBe(0.02)
    expect(layer.color).toBe('#ffffff')
    expect(layer.marginXPct).toBe(45)
    expect(settings.pageNumber.startAt).toBe(0)
    expect(settings.pageNumber.step).toBe(1)
    expect(settings.texture.strength).toBe(1)
    expect(settings.texture.density).toBe(40)
    expect(settings.sanitize.quality).toBe(60)
    expect(settings.sanitize.noise).toBe(1)
    expect(settings.sanitize.timeSpanDays).toBe(365)
  })

  it('非法位置模式回落到九宫格', () => {
    const settings = normalizeLongExportSettings({ watermark: { layers: [{ mode: 'weird' }] } as never })
    expect(settings.watermark.layers[0].mode).toBe('anchor')
  })

  it('非法字体回落第一项，合法字体保留', () => {
    expect(normalizeLongExportSettings({ watermark: { layers: [{ fontFamily: 'comic-sans' }] } as never })
      .watermark.layers[0].fontFamily).toBe('yahei')
    expect(normalizeLongExportSettings({ watermark: { layers: [{ fontFamily: 'songti' }] } as never })
      .watermark.layers[0].fontFamily).toBe('songti')
  })

  it('v1 老数据（字段挂在根上）能迁成一层，水印不丢', () => {
    // v1 的存储形态：watermark: { enabled, text, color, fontSizePct, shadow, anchor, … }
    const settings = normalizeLongExportSettings({
      watermark: {
        enabled: true,
        text: '© 苏梨',
        color: '#ff0000',
        fontSizePct: 4.2,
        opacity: 0.4,
        shadow: false,
        rotation: -12,
        mode: 'anchor',
        anchor: 'top-right',
        marginXPct: 6,
        marginYPct: 5,
      } as never,
      pageNumber: { enabled: true, template: '{n}', startAt: 3, color: '#000000' } as never,
    })
    const layer = settings.watermark.layers[0]
    expect(settings.watermark.layers).toHaveLength(1)
    expect(layer.text).toBe('© 苏梨')
    expect(layer.color).toBe('#ff0000')
    expect(layer.fontSizePct).toBe(4.2)
    expect(layer.opacity).toBe(0.4)
    expect(layer.shadowEnabled).toBe(false)
    expect(layer.rotation).toBe(-12)
    expect(layer.anchor).toBe('top-right')
    expect(layer.marginXPct).toBe(6)
    expect(settings.pageNumber.layers[0].color).toBe('#000000')
    expect(settings.pageNumber.startAt).toBe(3)
  })

  it('多层设置原样保留（最多 8 层）', () => {
    const layers = Array.from({ length: 10 }, (_item, index) => ({ text: `层${index}`, freeX: 0.1 * index }))
    const settings = normalizeLongExportSettings({ watermark: { layers } as never })
    expect(settings.watermark.layers).toHaveLength(8)
    expect(settings.watermark.layers[2].text).toBe('层2')
  })

  it('图层被删光后不会自动补回来（否则「删了重进又出现」）', () => {
    const settings = normalizeLongExportSettings({
      watermark: { enabled: true, layers: [] } as never,
      pageNumber: { enabled: true, layers: [] } as never,
    })
    expect(settings.watermark.layers).toHaveLength(0)
    expect(settings.pageNumber.layers).toHaveLength(0)
    // 一个字段都没存（v1 老数据）才补默认层
    expect(normalizeLongExportSettings({ watermark: { enabled: true } as never }).watermark.layers).toHaveLength(1)
  })

  it('删光图层后不画水印、摘要里也不出现「（空）」', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers = []
      s.pageNumber.enabled = true
      s.pageNumber.layers = []
    })
    expect(watermarkLayers(settings.watermark, 1000, 1400)).toHaveLength(0)
    expect(summarizeExportSettings(settings)).not.toContain('水印')
    expect(summarizeExportSettings(settings)).not.toContain('页码')
  })
})

describe('页码文案', () => {
  it('替换 {n} 与 {total}', () => {
    expect(formatPageNumber('第{n}页', 3, 40)).toBe('第3页')
    expect(formatPageNumber('{n}/{total}', 3, 40)).toBe('3/40')
  })

  it('模板里没有 {n} 时把页码补在后面（否则整批没有页码）', () => {
    expect(formatPageNumber('页码', 7, 10)).toBe('页码 7')
  })

  it('空模板退回纯页码', () => {
    expect(formatPageNumber('   ', 5, 10)).toBe('5')
  })
})

describe('文字几何', () => {
  it('中文比同字号拉丁字母宽', () => {
    const cjk = estimateTextWidth('作者名', 30)
    const latin = estimateTextWidth('abc', 30)
    expect(cjk).toBeGreaterThan(latin * 1.5)
  })

  it('字体不同时估算宽度不同（按字体实测字宽表算）', () => {
    // 等宽字体每个半角字 0.55em；雅黑的 H/e/l/o 是比例宽（l 只有 0.266em），整体更窄
    expect(estimateTextWidth('Hello', 30, false, 'mono')).toBeGreaterThan(estimateTextWidth('Hello', 30, false, 'yahei'))
    // 雅黑的 @ 是 1.03em（比汉字还宽），黑体一律半角 0.5em
    expect(estimateTextWidth('@', 30, false, 'yahei')).toBeGreaterThan(estimateTextWidth('@', 30, false, 'heiti'))
  })

  it('🔴 长串数字不会被算窄（雅黑数字 0.586em，旧模型把 1 当 0.3em → 框框不住字）', () => {
    const fontSize = 40
    const text = '作者名11111111111111111111'
    // 3 个汉字 + 20 个数字 = 3 + 20 × 0.586 = 14.72em
    expect(estimateTextWidth(text, fontSize) / fontSize).toBeCloseTo(14.72, 1)
    // 补完估宽误差后整块一定比字宽，框才不会切进字形
    expect(textInkWidth(estimateTextWidth(text, fontSize), fontSize)).toBeGreaterThan(14.72 * fontSize)
  })

  it('文字块高度按行数叠加，行高恒定', () => {
    const block = measureTextBlock(['一', '二', '三'], 20)
    expect(block.lineHeight).toBeCloseTo(20 * 1.32, 5)
    expect(block.height).toBeCloseTo(block.lineHeight * 3, 5)
  })

  it('九宫格：返回文字块中心，左右按边距+半块宽', () => {
    const layout = { width: 1000, height: 1500, blockWidth: 200, blockHeight: 40 }
    const left = resolveTextGeometry(
      { mode: 'anchor', anchor: 'top-left', marginXPct: 5, marginYPct: 2, freeX: 0.5, freeY: 0.5 },
      layout,
    )
    expect(left.x).toBe(150)
    expect(left.align).toBe('left')
    expect(left.y).toBe(30 + 20)

    const right = resolveTextGeometry(
      { mode: 'anchor', anchor: 'bottom-right', marginXPct: 5, marginYPct: 2, freeX: 0.5, freeY: 0.5 },
      layout,
    )
    expect(right.x).toBe(850)
    expect(right.align).toBe('right')
    expect(right.y).toBe(1500 - 30 - 20)

    const center = resolveTextGeometry(
      { mode: 'anchor', anchor: 'middle-center', marginXPct: 5, marginYPct: 2, freeX: 0.5, freeY: 0.5 },
      layout,
    )
    expect(center.x).toBe(500)
    expect(center.y).toBe(750)
    expect(center.align).toBe('center')
  })

  it('自由位置直接按比例取中心点', () => {
    const geometry = resolveTextGeometry(
      { mode: 'free', anchor: 'bottom-center', marginXPct: 0, marginYPct: 0, freeX: 0.25, freeY: 0.75 },
      { width: 800, height: 1200, blockWidth: 100, blockHeight: 30 },
    )
    expect(geometry.x).toBe(200)
    expect(geometry.y).toBe(900)
    expect(geometry.align).toBe('center')
  })

  it('拖动不能超出图片边缘：贴边时按半块宽/高夹回', () => {
    const layout = { width: 1000, height: 1000, blockWidth: 200, blockHeight: 100 }
    const topLeft = resolveTextGeometry(
      { mode: 'free', anchor: 'middle-center', marginXPct: 0, marginYPct: 0, freeX: 0, freeY: 0 },
      layout,
    )
    expect(topLeft.x).toBe(100)
    expect(topLeft.y).toBe(50)
    const bottomRight = resolveTextGeometry(
      { mode: 'free', anchor: 'middle-center', marginXPct: 0, marginYPct: 0, freeX: 1, freeY: 1 },
      layout,
    )
    expect(bottomRight.x).toBe(900)
    expect(bottomRight.y).toBe(950)
  })

  it('斜着的文字按旋转后外接盒夹取（不会有一半露在画外）', () => {
    const box = rotatedBoxSize(200, 100, 90)
    expect(box.width).toBeCloseTo(100, 5)
    expect(box.height).toBeCloseTo(200, 5)
    const geometry = resolveTextGeometry(
      { mode: 'free', anchor: 'middle-center', marginXPct: 0, marginYPct: 0, freeX: 0, freeY: 0.5 },
      { width: 1000, height: 1000, blockWidth: 200, blockHeight: 100 },
      90,
    )
    // 转 90° 后横向外接盒只有 100px → 中心最小只能到 50
    expect(geometry.x).toBeCloseTo(50, 5)
  })

  it('盒子比图还大时居中（超大字号不越界）', () => {
    const geometry = resolveTextGeometry(
      { mode: 'free', anchor: 'middle-center', marginXPct: 0, marginYPct: 0, freeX: 0, freeY: 0 },
      { width: 400, height: 400, blockWidth: 900, blockHeight: 900 },
    )
    expect(geometry.x).toBe(200)
    expect(geometry.y).toBe(200)
  })

  it('自由坐标能反查最近的九宫格', () => {
    expect(nearestAnchor(0.1, 0.1)).toBe('top-left')
    expect(nearestAnchor(0.5, 0.5)).toBe('middle-center')
    expect(nearestAnchor(0.95, 0.8)).toBe('bottom-right')
  })
})

describe('绘制外扩：选中框与夹边用同一个盒子', () => {
  it('没开底衬也给一圈呼吸空间，左右上下一致', () => {
    const pad = layerVisualPadding(defaultTextLayer({ bgEnabled: false, strokeEnabled: false, shadowEnabled: false }), 30)
    // 框不能贴着字形：左右必须和上下一样有留白（否则看起来「左右内边距是 0」）
    expect(pad.x).toBeCloseTo(3, 5)
    expect(pad.x).toBe(pad.y)
  })

  it('底衬内距调大，外扩跟着变大（框随设置变）', () => {
    const small = layerVisualPadding(defaultTextLayer({ bgEnabled: true, bgPaddingPct: 0.4, shadowEnabled: false }), 30)
    const big = layerVisualPadding(defaultTextLayer({ bgEnabled: true, bgPaddingPct: 1.6, shadowEnabled: false }), 30)
    expect(small.x).toBeCloseTo(12, 5)
    expect(big.x).toBeCloseTo(48, 5)
    expect(big.x).toBeGreaterThan(small.x)
  })

  it('描边与阴影都会把外扩推大', () => {
    const plain = layerVisualPadding(
      defaultTextLayer({ bgEnabled: false, strokeEnabled: false, shadowEnabled: false }),
      40,
    )
    const stroked = layerVisualPadding(
      defaultTextLayer({ bgEnabled: false, strokeEnabled: true, strokeWidthPct: 0.2, shadowEnabled: false }),
      40,
    )
    const shadowed = layerVisualPadding(
      defaultTextLayer({ bgEnabled: false, strokeEnabled: false, shadowEnabled: true, shadowOffsetPct: 0.2, shadowBlurPct: 0.4 }),
      40,
    )
    expect(stroked.x).toBeGreaterThan(plain.x)
    expect(shadowed.x).toBeGreaterThan(plain.x)
  })

  it('带外扩夹边：贴边时中心向内推，盒子恰好贴在图边', () => {
    const layout = { width: 1000, height: 1000, blockWidth: 200, blockHeight: 100 }
    const free = { mode: 'free' as const, anchor: 'middle-center' as const, marginXPct: 0, marginYPct: 0, freeX: 0, freeY: 0.5 }
    expect(resolveTextGeometry(free, layout).x).toBe(100)
    const padded = resolveTextGeometry(free, layout, 0, { x: 20, y: 20 })
    expect(padded.x).toBe(120)
    // 含外扩的盒子左边缘 = 0：底衬不会被图片边缘切掉
    expect(padded.x - (layout.blockWidth / 2 + 20)).toBe(0)
  })

  it('水印图层走同一套外扩：开底衬后贴边的文字会往里收', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers = [
        defaultTextLayer({
          text: '测试',
          fontSizePct: 4,
          bgEnabled: true,
          bgPaddingPct: 1,
          shadowEnabled: false,
          mode: 'free',
          freeX: 0,
          freeY: 0.5,
        }),
      ]
    })
    const [layer] = watermarkLayers(settings.watermark, 1000, 1000)
    // 字号 40 → 两字宽 80（+估宽余量 3.2）、底衬内距 40 → 盒子半宽 81.6，中心只能到 81.6
    expect(layer.x).toBeCloseTo(81.6, 4)
  })
})

describe('底衬与选中框按墨迹高度算（上下留白 == 左右留白）', () => {
  it('墨迹高度不含行高留白，多行只加行距', () => {
    const single = textInkHeight(1, 40, 40 * 1.32)
    expect(single).toBeCloseTo(40 * 0.92, 5)
    const two = textInkHeight(2, 40, 40 * 1.32)
    expect(two - single).toBeCloseTo(40 * 1.32, 5)
    // 比文字块矮：差出来的正是首末行各 0.2em 的空气
    expect(single).toBeLessThan(40 * 1.32)
  })

  it('底衬矩形上下内距 == 左右内距（用户口径：以左右为准）', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers = [
        defaultTextLayer({
          text: '© 作者名',
          fontSizePct: 3,
          bgEnabled: true,
          bgPaddingPct: 0.35,
          shadowEnabled: false,
          strokeEnabled: false,
        }),
      ]
    })
    const [layer] = watermarkLayers(settings.watermark, 1086, 1448)
    const block = measureTextBlock(layer.lines, layer.fontSize, layer.bold, layer.fontId)
    const inkH = textInkHeight(1, layer.fontSize, block.lineHeight)
    const pad = layer.fontSize * 0.35

    const svg = buildOverlaySvg(1086, 1448, [layer])
    const rect = svg.match(/<rect[^>]*width="([\d.]+)" height="([\d.]+)"/)
    expect(rect).not.toBeNull()
    const [, rectW, rectH] = rect as RegExpMatchArray
    // 左右留白与上下留白都正好是一个内距
    expect(Number(rectW) - textInkWidth(block.width, layer.fontSize)).toBeCloseTo(pad * 2, 1)
    expect(Number(rectH) - inkH).toBeCloseTo(pad * 2, 1)
  })

  it('宽度补一点估宽误差：宽符号（©）不会被算窄到切进字形', () => {
    const fontSize = 32.58
    // `© 作者名` 实测约 3.93em；雅黑符号按 0.8em 估、汉字 1em，合计 4.1em，再补 0.08em 余量
    const estimated = estimateTextWidth('© 作者名', fontSize)
    expect(textInkWidth(estimated, fontSize)).toBeGreaterThan(estimated)
    expect(textInkWidth(estimated, fontSize) / fontSize).toBeGreaterThan(3.88)
  })
})

describe('叠加层 SVG', () => {
  it('尺寸与 viewBox 用图片原始像素，透明底', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = '© 作者名'
    })
    const svg = buildExportOverlaySvg(settings, { width: 1024, height: 1536 }, '')
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('width="1024"')
    expect(svg).toContain('height="1536"')
    expect(svg).toContain('viewBox="0 0 1024 1536"')
    expect(svg).toContain('© 作者名')
    // 不给背景色时不该出现 rect
    expect(svg).not.toContain('<rect')
  })

  it('没启用任何一层时返回空串（调用方据此跳过合成）', () => {
    const settings = defaultLongExportSettings()
    expect(buildExportOverlaySvg(settings, { width: 800, height: 1200 }, '第1页')).toBe('')
  })

  it('XML 特殊字符被转义（水印文字里带 & < > 也不会破坏 SVG）', () => {
    const svg = buildOverlaySvg(800, 1200, [{
      lines: ['A & B <角色>'],
      fontSize: 30,
      bold: false,
      fontStack: 'sans-serif',
      fontId: 'yahei',
      rotation: 0,
      x: 400,
      y: 600,
      align: 'center',
      color: '#ffffff',
      opacity: 1,
      background: null,
    }])
    expect(svg).toContain('A &amp; B &lt;角色&gt;')
    expect(svg).not.toContain('<角色>')
  })

  it('背景开启时输出带圆角与透明度的 rect', () => {
    const settings = withSettings((s) => {
      s.pageNumber.enabled = true
      s.pageNumber.layers[0].bgEnabled = true
      s.pageNumber.layers[0].bgOpacity = 0.8
      s.pageNumber.layers[0].bgRadiusPct = 0.4
    })
    const svg = buildExportOverlaySvg(settings, { width: 800, height: 1200 }, '第2页')
    expect(svg).toContain('<rect')
    expect(svg).toContain('fill-opacity="0.8"')
    expect(svg).toContain('ry=')
    expect(svg).toContain('第2页')
  })

  it('描边画在填充之前，用 fill=none 不吃掉字形内部', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].strokeEnabled = true
      s.watermark.layers[0].strokeColor = '#00ff00'
      s.watermark.layers[0].strokeOpacity = 0.5
      s.watermark.layers[0].shadowEnabled = false
    })
    const svg = buildExportOverlaySvg(settings, { width: 800, height: 1200 }, '')
    const strokeIndex = svg.indexOf('fill="none" stroke="#00ff00"')
    const fillIndex = svg.indexOf('fill="#ffffff"')
    expect(strokeIndex).toBeGreaterThan(-1)
    expect(strokeIndex).toBeLessThan(fillIndex)
    expect(svg).toContain('stroke-opacity="0.5"')
  })

  it('阴影可配颜色与透明度，模糊时叠多层描边近似柔边', () => {
    const soft = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].shadowEnabled = true
      s.watermark.layers[0].shadowColor = '#2200ff'
      s.watermark.layers[0].shadowOpacity = 0.4
      s.watermark.layers[0].shadowBlurPct = 0.3
    })
    const svg = buildExportOverlaySvg(soft, { width: 800, height: 1200 }, '')
    expect(svg).toContain('fill="#2200ff" fill-opacity="0.4"')
    expect(svg).toContain('stroke="#2200ff"')
    // 三层柔边 → 同色 text 至少出现 4 次（3 层柔边 + 1 层实心）
    expect(svg.match(/fill="#2200ff"/g)?.length ?? 0).toBeGreaterThanOrEqual(4)

    const hard = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].shadowEnabled = true
      s.watermark.layers[0].shadowBlurPct = 0
      s.watermark.layers[0].strokeEnabled = false
    })
    expect(buildExportOverlaySvg(hard, { width: 800, height: 1200 }, '')).not.toContain('stroke="#000000"')
  })

  it('旋转会包一层 rotate 变换（绕文字中心）', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].rotation = -30
    })
    const svg = buildExportOverlaySvg(settings, { width: 800, height: 1200 }, '')
    expect(svg).toMatch(/<g transform="rotate\(-30 /)
  })

  it('字号按图宽百分比换算（同一设置在不同尺寸上等比）', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].fontSizePct = 3
    })
    const small = watermarkLayers(settings.watermark, 1000, 1500)[0]
    const large = watermarkLayers(settings.watermark, 2000, 3000)[0]
    expect(small.fontSize).toBeCloseTo(30, 5)
    expect(large.fontSize).toBeCloseTo(60, 5)
  })

  it('字体选择落到 font-family 上（单引号包，XML 才成立）', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].fontFamily = 'kaiti'
    })
    const svg = buildExportOverlaySvg(settings, { width: 800, height: 1200 }, '')
    expect(svg).toContain("font-family='\"KaiTi\"")
  })
})

describe('多图层', () => {
  it('水印每层各自出图，文字与位置互不影响', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = '© 作者'
      s.watermark.layers.push(defaultTextLayer({ text: '请勿转载', mode: 'free', freeX: 0.5, freeY: 0.4 }))
    })
    const layers = watermarkLayers(settings.watermark, 1000, 1500)
    expect(layers).toHaveLength(2)
    expect(layers[0].lines).toEqual(['© 作者'])
    expect(layers[1].lines).toEqual(['请勿转载'])
    expect(layers[1].y).toBeCloseTo(600, 5)
    const svg = buildExportOverlaySvg(settings, { width: 1000, height: 1500 }, '')
    expect(svg).toContain('© 作者')
    expect(svg).toContain('请勿转载')
  })

  it('页码多层：同一个页码出现在多个位置', () => {
    const settings = withSettings((s) => {
      s.pageNumber.enabled = true
      s.pageNumber.layers.push(defaultTextLayer({ mode: 'free', freeX: 0.1, freeY: 0.1 }))
    })
    const layers = pageNumberLayers(settings.pageNumber, '第3页', 1000, 1500)
    expect(layers).toHaveLength(2)
    expect(layers.every((layer) => layer.lines[0] === '第3页')).toBe(true)
    expect(layers[1].x).toBeCloseTo(100, 5)
  })

  it('空文字的水印层被跳过，非空层照常输出', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = '   '
      s.watermark.layers.push(defaultTextLayer({ text: '留下这层' }))
    })
    expect(watermarkLayers(settings.watermark, 800, 1200)).toHaveLength(1)
  })
})

describe('画布背景：输出尺寸与图片位置', () => {
  const baseCanvas = () => defaultLongExportSettings().canvas

  it('未启用时输出等于原图，图片满铺', () => {
    const layout = resolveCanvasLayout(1086, 1448, baseCanvas())
    expect(layout.width).toBe(1086)
    expect(layout.height).toBe(1448)
    expect(layout.image).toEqual({ x: 0, y: 0, width: 1086, height: 1448 })
    expect(layout.radius).toBe(0)
  })

  it('3:4 且原图正好 3:4 时输出尺寸不变（只是图片变成可缩放的一层）', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '3:4' as const, imageScale: 1 }
    const layout = resolveCanvasLayout(1086, 1448, canvas)
    expect(layout.width).toBe(1086)
    expect(layout.height).toBe(1448)
    expect(layout.image).toEqual({ x: 0, y: 0, width: 1086, height: 1448 })
  })

  it('1:1 用长边做基准，图片 contain 水平居中', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, imageScale: 1, shadow: false }
    const layout = resolveCanvasLayout(1000, 1500, canvas)
    expect(layout.width).toBe(1500)
    expect(layout.height).toBe(1500)
    expect(layout.image).toEqual({ x: 250, y: 0, width: 1000, height: 1500 })
  })

  it('缩小图片后四周留白，偏移拉满也不出画布', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, imageScale: 0.8, offsetY: 0.4, shadow: false }
    const layout = resolveCanvasLayout(1000, 1500, canvas)
    expect(layout.image.width).toBe(800)
    expect(layout.image.height).toBe(1200)
    expect(layout.image.x).toBe(350)
    // 中心最多到 1500 - 1200/2 = 900（否则图片下半截会跑出画外）
    expect(layout.image.y).toBe(300)
  })

  it('未启用时 imageScale 不生效（没有底色，缩小只会露出「无」）', () => {
    const canvas = { ...baseCanvas(), imageScale: 0.5 }
    expect(resolveCanvasLayout(1000, 1000, canvas).image.width).toBe(1000)
  })

  it('圆角按图片宽度换算，投影关闭时为 0', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '3:4' as const, imageScale: 1, radiusPct: 2, shadow: false }
    const layout = resolveCanvasLayout(1000, 1000, canvas)
    // 3:4 → 长边 1000 当高、宽 750；fit = 750/1000 → 750×750
    expect(layout.image.width).toBe(750)
    expect(layout.radius).toBeCloseTo(15, 5)
    expect(layout.shadowBlur).toBe(0)
  })

  it('摘要里带上画布与图片缩放比例', () => {
    const settings = withSettings((s) => {
      s.canvas.enabled = true
      s.canvas.ratio = '3:4'
      s.canvas.imageScale = 0.8
    })
    expect(summarizeExportSettings(settings)[0]).toContain('3:4')
    expect(summarizeExportSettings(settings)[0]).toContain('80%')
  })
})

describe('画布图片：旋转 / 描边 / 偏移夹取', () => {
  const baseCanvas = () => defaultLongExportSettings().canvas

  it('角度归一到 -180~180', () => {
    expect(normalizeRotation(190)).toBe(-170)
    expect(normalizeRotation(-190)).toBe(170)
    expect(normalizeRotation(360)).toBe(0)
    expect(normalizeRotation(Number.NaN)).toBe(0)
  })

  it('旋转 45°：外接盒仍在画布内，图片被自动缩小', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, imageScale: 1, rotation: 45, shadow: false }
    const layout = resolveCanvasLayout(1000, 1000, canvas)
    expect(layout.width).toBe(1000)
    expect(layout.height).toBe(1000)
    // 取整误差允许 1px
    expect(layout.bounds.x).toBeGreaterThanOrEqual(-1)
    expect(layout.bounds.y).toBeGreaterThanOrEqual(-1)
    expect(layout.bounds.x + layout.bounds.width).toBeLessThanOrEqual(1001)
    expect(layout.bounds.y + layout.bounds.height).toBeLessThanOrEqual(1001)
    // 45° 时外接盒 = 边长 × √2 → 边长 ≈ 1000 / 1.414
    expect(layout.image.width).toBeLessThan(760)
    expect(layout.image.width).toBeGreaterThan(690)
  })

  it('旋转 90° 时外接盒宽高互换，中心不动', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, imageScale: 0.6, rotation: 90, shadow: false }
    const layout = resolveCanvasLayout(1000, 1000, canvas)
    expect(layout.rotation).toBe(90)
    expect(layout.bounds.width).toBe(layout.image.height)
    expect(layout.bounds.height).toBe(layout.image.width)
    expect(layout.centerX).toBeCloseTo(500, 0)
    expect(layout.centerY).toBeCloseTo(500, 0)
  })

  it('描边撑大外接盒（选中框 / 夹边要包住相框那一圈）', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, imageScale: 0.6, border: true, borderWidthPct: 3, shadow: false }
    const layout = resolveCanvasLayout(1000, 1000, canvas)
    const bw = layout.borderWidth
    expect(bw).toBeGreaterThan(5)
    expect(Math.abs(layout.bounds.width - (layout.image.width + bw * 2))).toBeLessThanOrEqual(1)
    expect(Math.abs(layout.bounds.height - (layout.image.height + bw * 2))).toBeLessThanOrEqual(1)
  })

  it('偏移越界被夹进画布，clampImageOffset 写回合法值', () => {
    const canvas = {
      ...baseCanvas(),
      enabled: true,
      ratio: '1:1' as const,
      imageScale: 0.6,
      offsetX: -0.4,
      offsetY: 0.4,
      shadow: false,
    }
    const layout = resolveCanvasLayout(1000, 1000, canvas)
    expect(layout.bounds.x).toBeGreaterThanOrEqual(0)
    expect(layout.bounds.y + layout.bounds.height).toBeLessThanOrEqual(1000)

    const clamped = clampImageOffset(1000, 1000, canvas)
    expect(Math.abs(clamped.offsetX)).toBeLessThan(0.4)
    expect(Math.abs(clamped.offsetY)).toBeLessThan(0.4)
    // 用夹过的值再算：位置不变（说明夹取值就是边界），不会「越拖越飘」
    const again = resolveCanvasLayout(1000, 1000, { ...canvas, ...clamped })
    expect(Math.abs(again.centerX - layout.centerX)).toBeLessThanOrEqual(1)
    expect(Math.abs(again.centerY - layout.centerY)).toBeLessThanOrEqual(1)
  })

  it('缩放上限随旋转下降（45° 约 0.7）', () => {
    const canvas = { ...baseCanvas(), enabled: true, ratio: '1:1' as const, shadow: false }
    expect(maxCanvasImageScale(1000, 1000, canvas)).toBeCloseTo(1, 2)
    const tilted = maxCanvasImageScale(1000, 1000, { ...canvas, rotation: 45 })
    expect(tilted).toBeLessThan(0.76)
    expect(tilted).toBeGreaterThan(0.65)
  })

  it('拖动图片到中心：阈值内吸附归零，阈值外原样保留', () => {
    const snapped = snapImageOffset(0.006, -0.004, 0.01, 0.01)
    expect(snapped).toEqual({ offsetX: 0, offsetY: 0, snappedX: true, snappedY: true })
    // 单轴命中：只归零吸上的那条，另一条跟着手走（不要被一起拉到中心）
    const half = snapImageOffset(0.2, 0.003, 0.01, 0.01)
    expect(half.offsetX).toBe(0.2)
    expect(half.offsetY).toBe(0)
    expect(half.snappedX).toBe(false)
    expect(half.snappedY).toBe(true)
    // 已经偏移时不吸：不能「一拖就回中间」
    expect(snapImageOffset(0.12, -0.2, 0.01, 0.01)).toEqual({
      offsetX: 0.12,
      offsetY: -0.2,
      snappedX: false,
      snappedY: false,
    })
  })

  it('v3 老数据补出新字段默认值，原有值不丢', () => {
    const settings = normalizeLongExportSettings({
      canvas: {
        enabled: true,
        ratio: '1:1',
        color: '#000000',
        imageScale: 0.5,
        offsetY: 0.1,
        radiusPct: 2,
        shadow: false,
      } as never,
    })
    expect(settings.version).toBe(4)
    expect(settings.canvas.enabled).toBe(true)
    expect(settings.canvas.imageScale).toBe(0.5)
    expect(settings.canvas.offsetY).toBe(0.1)
    expect(settings.canvas.offsetX).toBe(0)
    expect(settings.canvas.rotation).toBe(0)
    expect(settings.canvas.border).toBe(false)
    expect(settings.canvas.borderColor).toBe('#ffffff')
  })
})

describe('文字换行（手动换行 + 超宽自动折行）', () => {
  it('手动换行按 \n 拆成多行，行高随行数叠加', () => {
    const layer = defaultTextLayer({ text: '© 作者名\n请勿转载' })
    const res = resolveTextBlock(layer, layer.text, 1000)
    expect(res.lines).toEqual(['© 作者名', '请勿转载'])
    expect(res.lineCount).toBe(2)
    // 第二行比第一行短，宽度取最宽那行
    expect(res.inkHeight).toBeGreaterThan((layer.fontSizePct / 100) * 1000)
  })

  it('中间的空行保留（用户按两次回车要能分段），末尾空行不留', () => {
    const layer = defaultTextLayer({ text: '第一行\n\n第三行\n' })
    const res = resolveTextBlock(layer, layer.text, 1000)
    expect(res.lines).toEqual(['第一行', '', '第三行'])
  })

  it('🔴 超长单行自动折行，宽度不再超过可用宽度（框不会横着顶出画外）', () => {
    const layer = defaultTextLayer({ text: '这是一段很长的版权说明文字需要自动换成好几行来显示', fontSizePct: 4 })
    const canvasWidth = 1000
    const res = resolveTextBlock(layer, layer.text, canvasWidth)
    expect(res.lineCount).toBeGreaterThan(1)
    // 每一行都在可用宽度内（估算口径与折行同源）
    for (const line of res.lines) {
      expect(estimateTextWidth(line, res.fontSize, layer.bold, layer.fontFamily)).toBeLessThanOrEqual(canvasWidth)
    }
    // 含外扩的整块也不超过画布宽 —— 这正是不再「框超出图片」的原因
    expect(res.width).toBeLessThanOrEqual(canvasWidth)
  })

  it('折行不切拉丁单词（Chapter 不会被劈成 Chapt / er）', () => {
    const lines = wrapLines(['Chapter Eleven'], 40, false, 'yahei', 40 * 8.2)
    expect(lines.every((line) => !/^[a-z]/.test(line) || line === 'Eleven')).toBe(true)
    expect(lines.join(' ').replace(/\s+/g, '')).toBe('ChapterEleven')
  })

  it('单个词比整行还宽时独占一行（宁可溢出也不切词）', () => {
    const lines = wrapLines(['Supercalifragilistic'], 40, false, 1, 10)
    expect(lines).toEqual(['Supercalifragilistic'])
  })

  it('🔴 折行后的每一行都进了 SVG（框与字同源，不会「框两行、字一行」）', () => {
    const text = '这是一段很长的版权说明文字需要自动换成好几行来显示才合理'
    const layer = defaultTextLayer({ text, fontSizePct: 4 })
    const res = resolveTextBlock(layer, text, 1000)
    expect(res.lineCount).toBeGreaterThan(1)
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = text
      s.watermark.layers[0].fontSizePct = 4
    })
    const svg = buildExportOverlaySvg(settings, { width: 1000, height: 1500 }, '')
    for (const line of res.lines) expect(svg).toContain(line)
    // 整串不该再出现（出现说明没折行）
    expect(svg).not.toContain(text)
  })

  it('短文字不折行（回归：正常水印不该被拆成两行）', () => {
    const layer = defaultTextLayer({ text: '© 作者名' })
    const res = resolveTextBlock(layer, layer.text, 1000)
    expect(res.lineCount).toBe(1)
    expect(res.wrapped).toBe(false)
  })
})

describe('水印随机散落', () => {
  it('关闭随机时按层出图', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = '©'
    })
    expect(watermarkLayers(settings.watermark, 1000, 1500)).toHaveLength(1)
  })

  it('开启后数量等于设定个数，角度 / 字号 / 透明度都落在区间内', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.random.enabled = true
      s.watermark.random.count = 12
      s.watermark.random.angleMin = -30
      s.watermark.random.angleMax = 20
      s.watermark.random.fontSizeMinPct = 1.5
      s.watermark.random.fontSizeMaxPct = 3
      s.watermark.random.opacityMin = 0.2
      s.watermark.random.opacityMax = 0.6
    })
    const layers = watermarkLayers(settings.watermark, 1000, 1500)
    expect(layers).toHaveLength(12)
    for (const layer of layers) {
      expect(layer.rotation).toBeGreaterThanOrEqual(-30)
      expect(layer.rotation).toBeLessThanOrEqual(20)
      expect(layer.fontSize).toBeGreaterThanOrEqual(15)
      expect(layer.fontSize).toBeLessThanOrEqual(30)
      expect(layer.opacity).toBeGreaterThanOrEqual(0.2)
      expect(layer.opacity).toBeLessThanOrEqual(0.6)
      expect(layer.x).toBeGreaterThan(0)
      expect(layer.x).toBeLessThan(1000)
      expect(layer.y).toBeGreaterThan(0)
      expect(layer.y).toBeLessThan(1500)
    }
  })

  it('同一 seed 结果一致，换 seed 换一批（预览与导出必须同口径）', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.random.enabled = true
      s.watermark.random.count = 10
    })
    const first = watermarkLayers(settings.watermark, 800, 1200)
    const again = watermarkLayers(settings.watermark, 800, 1200)
    expect(again).toEqual(first)
    settings.watermark.random.seed += 1
    const next = watermarkLayers(settings.watermark, 800, 1200)
    expect(next).toHaveLength(first.length)
    expect(JSON.stringify(next)).not.toBe(JSON.stringify(first))
  })

  it('每页不同：同一页码稳定，不同页码换一批；关闭后每页一致', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.random.enabled = true
      s.watermark.random.count = 8
      s.watermark.random.perPage = true
    })
    const p1 = watermarkLayers(settings.watermark, 800, 1200, '第1页/共3页')
    const p1Again = watermarkLayers(settings.watermark, 800, 1200, '第1页/共3页')
    const p2 = watermarkLayers(settings.watermark, 800, 1200, '第2页/共3页')
    expect(p1Again).toEqual(p1)
    expect(JSON.stringify(p2)).not.toBe(JSON.stringify(p1))

    settings.watermark.random.perPage = false
    const same1 = watermarkLayers(settings.watermark, 800, 1200, '第1页/共3页')
    const same2 = watermarkLayers(settings.watermark, 800, 1200, '第2页/共3页')
    expect(same2).toEqual(same1)
  })

  it('文字为空时即使启用也不产出图层', () => {
    const settings = withSettings((s) => {
      s.watermark.enabled = true
      s.watermark.layers[0].text = '   '
    })
    expect(watermarkLayers(settings.watermark, 800, 1200)).toHaveLength(0)
  })

  it('页码层单独生成，未启用时为空', () => {
    const settings = defaultLongExportSettings()
    expect(pageNumberLayers(settings.pageNumber, '第1页', 800, 1200)).toHaveLength(0)
    settings.pageNumber.enabled = true
    expect(pageNumberLayers(settings.pageNumber, '第1页', 800, 1200)).toHaveLength(1)
  })
})

describe('时间戳规划（导出后不像批量生成）', () => {
  const now = new Date('2026-11-10T12:00:00+08:00').getTime()

  it('数量正确且严格递增', () => {
    const times = planSpoofTimes(30, { now, spanDays: 21, seed: 42 })
    expect(times).toHaveLength(30)
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i]).toBeGreaterThan(times[i - 1])
    }
  })

  it('全部落在过去的时间窗内，且都不晚于「1 小时前」', () => {
    const times = planSpoofTimes(50, { now, spanDays: 10, seed: 7 })
    const end = now - 3_600_000
    const start = end - 10 * 86_400_000
    for (const time of times) {
      expect(time).toBeLessThanOrEqual(end)
      expect(time).toBeGreaterThanOrEqual(start)
    }
  })

  it('相邻两张至少隔开设定间隔（不会同一秒连出几十张）', () => {
    const times = planSpoofTimes(20, { now, spanDays: 30, seed: 3, minGapMinutes: 60 })
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(60 * 60_000)
    }
  })

  it('同 seed 结果一致（重跑同一批不会乱跳）', () => {
    expect(planSpoofTimes(10, { now, seed: 99 })).toEqual(planSpoofTimes(10, { now, seed: 99 }))
    expect(planSpoofTimes(10, { now, seed: 99 })).not.toEqual(planSpoofTimes(10, { now, seed: 100 }))
  })

  it('0 张返回空数组', () => {
    expect(planSpoofTimes(0, { now })).toEqual([])
  })

  it('EXIF 与文件名的格式固定', () => {
    const time = new Date('2026-03-14T18:22:03').getTime()
    expect(formatExifDate(time)).toBe('2026:03:14 18:22:03')
    expect(formatFileStamp(time)).toBe('20260314_182203')
  })
})

describe('导出文件名', () => {
  it('顺序模式按三位补零', () => {
    const names = buildExportFileNames(3, { prefix: '苏梨', ext: '.jpg', random: false })
    expect(names).toEqual(['苏梨001.jpg', '苏梨002.jpg', '苏梨003.jpg'])
  })

  it('随机模式用 IMG_ 前缀 + 时间，且不重名', () => {
    const times = planSpoofTimes(20, { now: Date.UTC(2026, 2, 14, 10, 0, 0), spanDays: 5, seed: 11 })
    const names = buildExportFileNames(20, { ext: '.jpg', random: true, times, seed: 11 })
    expect(new Set(names).size).toBe(20)
    expect(names.every((name) => /^IMG_\d{8}_\d{6}/.test(name))).toBe(true)
  })

  it('同一时间戳的密集文件也能去重', () => {
    const same = new Array(5).fill(Date.UTC(2026, 2, 14, 10, 0, 0))
    const names = buildExportFileNames(5, { ext: '.jpg', random: true, times: same, seed: 1 })
    expect(new Set(names).size).toBe(5)
  })

  it('前缀里的非法文件名字符被清掉', () => {
    const names = buildExportFileNames(1, { prefix: 'a/b:c*', ext: 'png', random: false })
    expect(names[0]).toBe('abc001.png')
  })
})

describe('导出计划', () => {
  const rows = [
    { panelId: 'p1', chapterId: 'c1', chapterName: '第一章', imageUrl: 'a' },
    { panelId: 'p2', chapterId: 'c1', chapterName: '第一章', imageUrl: 'b' },
    { panelId: 'p3', chapterId: 'c1', chapterName: '第一章', imageUrl: 'c' },
  ]

  it('页码从起始值按步长自增，文件名与条数一一对应', () => {
    const settings = withSettings((s) => {
      s.pageNumber.startAt = 5
      s.pageNumber.step = 2
      s.namePrefix = '测试'
      // 默认档是随机文件名（去批量痕迹），这里测的是顺序编号，显式关掉
      s.sanitize.randomFileName = false
    })
    const items = buildExportItems(rows, settings, { seed: 5, now: Date.now() })
    expect(items.map((item) => item.pageNumber)).toEqual([5, 7, 9])
    expect(items.map((item) => item.fileName)).toEqual(['测试001.png', '测试002.png', '测试003.png'])
    expect(items.map((item) => item.index)).toEqual([0, 1, 2])
    expect(items[2].chapterName).toBe('第一章')
  })

  it('jpg 格式时扩展名跟着变', () => {
    const settings = withSettings((s) => {
      s.format = 'jpg'
      s.sanitize.randomFileName = true
    })
    const items = buildExportItems(rows, settings, { seed: 9, now: Date.now() })
    expect(items.every((item) => item.fileName.endsWith('.jpg'))).toBe(true)
  })
})

describe('设置摘要', () => {
  it('只列出启用项', () => {
    const settings = defaultLongExportSettings()
    // 清洗默认是开着的（视觉无损档），这条测的是「画布/水印/页码/纹理默认都不列」
    settings.sanitize.enabled = false
    expect(summarizeExportSettings(settings)).toEqual([])
    settings.watermark.enabled = true
    settings.watermark.layers[0].text = '©'
    settings.texture.enabled = true
    expect(summarizeExportSettings(settings)).toEqual(['水印「©」', '暗部手绘纹理'])
  })

  it('多层时摘要标出层数', () => {
    const settings = defaultLongExportSettings()
    settings.watermark.enabled = true
    settings.watermark.layers[0].text = '©'
    settings.watermark.layers.push(defaultTextLayer({ text: '请勿转载' }))
    expect(summarizeExportSettings(settings)[0]).toBe('水印「©」 ×2')
  })

  it('物理清洗列出具体开了哪些子项', () => {
    const settings = defaultLongExportSettings()
    settings.sanitize.enabled = true
    settings.sanitize.noise = 0
    const summary = summarizeExportSettings(settings)
    expect(summary[0]).toContain('物理清洗')
    expect(summary[0]).toContain('时间重写')
    expect(summary[0]).not.toContain('噪声')
  })
})

describe('拖动整数吸附（百分比参数的「咔哒」停顿）', () => {
  it('接近整数就吸过去，其余位置保持连续（不是按格跳）', () => {
    expect(snapToStep(6.82, 1, 0.28)).toBe(7)
    expect(snapToStep(6.4, 1, 0.28)).toBe(6.4)
    expect(snapToStep(0.8734, 0.01, 0.004)).toBe(0.87)
    expect(snapToStep(-0.1262, 0.01, 0.004)).toBe(-0.13)
  })

  it('结果按 step 的小数位收口，不留浮点尾巴', () => {
    expect(snapToStep(0.3000002, 0.1, 0.02)).toBe(0.3)
    expect(snapToStep(0.30000000000000004, 0.01, 0.004)).toBe(0.3)
  })

  it('角度三级吸附：15° → 5° → 1°', () => {
    expect(snapAngle(14.2)).toBe(15)
    expect(snapAngle(43.2)).toBe(45)
    expect(snapAngle(36.1)).toBe(35)
    // 不在任何吸附区间就取整到 1°（面板上不会出现 37.4°）
    expect(snapAngle(37.2)).toBe(37)
    expect(snapAngle(-0.4)).toBe(0)
  })
})

describe('方案比对（内容签名）', () => {
  it('键序不同但内容相同 → 视为同一套设置（否则下拉会莫名跳回自定义）', () => {
    expect(settingsSignature({ a: 1, b: { c: 2, d: 3 } }))
      .toBe(settingsSignature({ b: { d: 3, c: 2 }, a: 1 }))
  })

  it('改任何一个字段都算改动（下拉要回到「本章自定义」）', () => {
    const base = defaultLongExportSettings()
    const preset = normalizeLongExportSettings(base)
    expect(settingsSignature(preset)).toBe(settingsSignature(base))

    const changed = normalizeLongExportSettings(base)
    changed.watermark.layers[0].text = '© 别人'
    expect(settingsSignature(changed)).not.toBe(settingsSignature(preset))
  })

  it('🔴 图层 id 不参与比较（每次 normalize 补默认层都会生成新 id）', () => {
    const a = { watermark: { layers: [{ id: 'layer-a', text: '©' }] } }
    const b = { watermark: { layers: [{ id: 'layer-b', text: '©' }] } }
    expect(settingsSignature(a)).toBe(settingsSignature(b))
    // 但内容变了还是要认出来
    const c = { watermark: { layers: [{ id: 'layer-b', text: '© 别人' }] } }
    expect(settingsSignature(c)).not.toBe(settingsSignature(a))
  })

  it('数组顺序有含义：图层顺序变了就是另一套', () => {
    expect(settingsSignature([{ a: 1 }, { a: 2 }])).not.toBe(settingsSignature([{ a: 2 }, { a: 1 }]))
  })

  it('老方案缺新字段时，补齐默认值后仍算同一套', () => {
    const settings = defaultLongExportSettings()
    const legacy = JSON.parse(JSON.stringify(settings)) as Record<string, unknown>
    delete (legacy.canvas as Record<string, unknown>).rotation
    expect(settingsSignature(normalizeLongExportSettings(legacy as never)))
      .toBe(settingsSignature(normalizeLongExportSettings(settings)))
  })
})

describe('物理清洗档位（参数反推，不落库）', () => {
  it('默认就是「视觉无损」档：不旋转、不改尺寸、噪声压到看不出', () => {
    const settings = defaultLongExportSettings()
    expect(matchSanitizeProfile(settings.sanitize)).toBe('invisible')
    expect(settings.sanitize.noise).toBeLessThanOrEqual(0.1)
    expect(settings.sanitize.microRotate).toBe(false)
    expect(settings.sanitize.resizeJitterPct).toBe(0)
    // 元数据那几项必须开着，它们零视觉代价
    expect(settings.sanitize.spoofTime).toBe(true)
    expect(settings.sanitize.spoofDevice).toBe(true)
  })

  it('强清洗档能套上，也能认回来', () => {
    const settings = defaultLongExportSettings()
    Object.assign(settings.sanitize, applySanitizeProfile(settings.sanitize, 'strong'))
    expect(matchSanitizeProfile(settings.sanitize)).toBe('strong')
    expect(settings.sanitize.microRotate).toBe(true)
    expect(settings.sanitize.resizeJitterPct).toBeGreaterThan(0)
  })

  it('改一个滑块就变自定义，改回原值又能认回档位', () => {
    const settings = defaultLongExportSettings()
    settings.sanitize.noise = 0.3
    expect(matchSanitizeProfile(settings.sanitize)).toBe('custom')
    settings.sanitize.noise = EXPORT_SANITIZE_PROFILES.invisible.noise
    expect(matchSanitizeProfile(settings.sanitize)).toBe('invisible')
  })

  it('🔴 色度子采样是独立维度：视觉无损档给 4:4:4，能单独打开且参与档位判定', () => {
    const settings = defaultLongExportSettings()
    // 视觉无损档要名副其实：色度不降级
    expect(settings.sanitize.chromaSubsample).toBe(false)
    settings.sanitize.chromaSubsample = true
    expect(matchSanitizeProfile(settings.sanitize)).toBe('custom')

    // 强清洗档要 4:2:0（手机直出的常态）
    Object.assign(settings.sanitize, applySanitizeProfile(settings.sanitize, 'strong'))
    expect(settings.sanitize.chromaSubsample).toBe(true)
    expect(matchSanitizeProfile(settings.sanitize)).toBe('strong')
  })

  it('质量上限是 100（以前夹在 98），老数据缺这个字段时补齐后不被判成改动', () => {
    const settings = defaultLongExportSettings()
    const high = { ...settings, sanitize: { ...settings.sanitize, quality: 100 } }
    expect(normalizeLongExportSettings(high).sanitize.quality).toBe(100)

    const legacy = JSON.parse(JSON.stringify(settings)) as Record<string, unknown>
    delete (legacy.sanitize as Record<string, unknown>).chromaSubsample
    const restored = normalizeLongExportSettings(legacy as never)
    expect(restored.sanitize.chromaSubsample).toBe(false)
  })

  it('enabled 不参与档位判定（开关是独立维度）', () => {
    const settings = defaultLongExportSettings()
    settings.sanitize.enabled = true
    expect(matchSanitizeProfile(settings.sanitize)).toBe('invisible')
    settings.sanitize.enabled = false
    expect(matchSanitizeProfile(settings.sanitize)).toBe('invisible')
  })

  it('套用档位不动开关本身，也不动其它字段', () => {
    const settings = defaultLongExportSettings()
    settings.sanitize.enabled = true
    const next = applySanitizeProfile(settings.sanitize, 'strong')
    expect(next.enabled).toBe(true)
    expect(next.quality).toBe(EXPORT_SANITIZE_PROFILES.strong.quality)
  })
})
