import { describe, expect, it } from 'vitest'
import {
  clampBoxShift,
  clampObjectToCanvas,
} from '../../src/modules/comic/utils/canvasSelectionStyle'
import {
  bakeTextScale,
  colorAlpha,
  colorToHex,
  fontIdFromStack,
  resolveAnchorCenter,
  styleFromTextObject,
  withAlpha,
  type TextObjectLike,
} from '../../src/modules/comic/utils/freeTextStyle'
import { EXPORT_FONT_OPTIONS, defaultTextLayer } from '../../src/modules/comic/utils/longExport'

/** 只带本组函数用到的字段的假文字对象 */
function fakeText(patch: Partial<TextObjectLike> = {}): TextObjectLike {
  const object = {
    text: '文字',
    fontSize: 40,
    fontFamily: EXPORT_FONT_OPTIONS[0].stack,
    fontWeight: '400',
    fill: '#ffffff',
    stroke: null,
    strokeWidth: 0,
    textBackgroundColor: '',
    angle: 0,
    scaleX: 1,
    scaleY: 1,
    left: 0,
    top: 0,
    shadow: null,
    set(next: Record<string, unknown>) {
      Object.assign(object, next)
    },
    getBoundingRect() {
      return {
        left: object.left,
        top: object.top,
        width: object.fontSize * object.scaleX,
        height: object.fontSize * object.scaleY,
      }
    },
    setCoords() {},
    ...patch,
  }
  return object as TextObjectLike
}

describe('画布选中框：夹取', () => {
  it('框在画布内不位移，越界按最近边回拉', () => {
    expect(clampBoxShift({ left: 10, top: 20, width: 100, height: 100 }, { w: 500, h: 500 }))
      .toEqual({ dx: 0, dy: 0 })
    expect(clampBoxShift({ left: -20, top: -5, width: 100, height: 100 }, { w: 500, h: 500 }))
      .toEqual({ dx: 20, dy: 5 })
    expect(clampBoxShift({ left: 450, top: 430, width: 100, height: 100 }, { w: 500, h: 500 }))
      .toEqual({ dx: -50, dy: -30 })
  })

  it('框比画布大时居中', () => {
    expect(clampBoxShift({ left: 0, top: 0, width: 600, height: 600 }, { w: 500, h: 500 }))
      .toEqual({ dx: -50, dy: -50 })
  })

  it('对象越界时平移 left/top 并把中心推回画布', () => {
    const object = fakeText({ left: 480, top: 10 })
    const moved = clampObjectToCanvas(object as never, { w: 500, h: 500 })
    expect(moved).toBe(true)
    expect(object.left).toBe(460)
    expect(object.top).toBe(10)
  })
})

describe('自由编辑文字 ↔ 水印图层换算', () => {
  it('字号按画布宽度换成百分比', () => {
    const style = styleFromTextObject(fakeText({ fontSize: 50 }), 1000, defaultTextLayer())
    expect(style.fontSizePct).toBeCloseTo(5, 5)
  })

  it('字体栈能反查预设，未知字体走自定义 id', () => {
    expect(fontIdFromStack(EXPORT_FONT_OPTIONS[0].stack)).toBe(EXPORT_FONT_OPTIONS[0].id)
    // 简写栈按首个字族也能认回预设
    expect(fontIdFromStack('Microsoft YaHei, PingFang SC, sans-serif')).toBe(EXPORT_FONT_OPTIONS[0].id)
    expect(fontIdFromStack('"霞鹜文楷", sans-serif')).toBe('custom:霞鹜文楷')
    expect(fontIdFromStack('')).toBe(EXPORT_FONT_OPTIONS[0].id)
  })

  it('颜色与透明度拆开读取', () => {
    expect(colorToHex('rgba(255, 0, 0, 0.4)')).toBe('#ff0000')
    expect(colorAlpha('rgba(255, 0, 0, 0.4)')).toBeCloseTo(0.4, 5)
    expect(withAlpha('#22d3ee', 0.5)).toBe('rgba(34, 211, 238, 0.5)')
  })

  it('描边/阴影/底衬都按字号比例读回百分比', () => {
    const style = styleFromTextObject(
      fakeText({
        fontSize: 100,
        stroke: 'rgba(0, 0, 0, 0.85)',
        strokeWidth: 8,
        shadow: { color: 'rgba(0, 0, 0, 0.55)', offsetX: 5, offsetY: 5, blur: 10 },
        textBackgroundColor: 'rgba(0, 0, 0, 0.35)',
      }),
      1000,
      defaultTextLayer(),
    )
    expect(style.strokeEnabled).toBe(true)
    expect(style.strokeWidthPct).toBeCloseTo(0.08, 5)
    expect(style.shadowEnabled).toBe(true)
    expect(style.shadowOffsetPct).toBeCloseTo(0.05, 5)
    expect(style.shadowBlurPct).toBeCloseTo(0.1, 5)
    expect(style.bgEnabled).toBe(true)
    expect(style.bgOpacity).toBeCloseTo(0.35, 5)
  })

  it('九宫格吸附按边距算中心点', () => {
    const layer = defaultTextLayer({ mode: 'anchor', anchor: 'bottom-center', marginXPct: 4, marginYPct: 3 })
    expect(resolveAnchorCenter(layer, { w: 1000, h: 1000 }, { w: 200, h: 100 }))
      .toEqual({ x: 500, y: 920 })
  })

  it('拖角缩放烘焙进字号并保持中心不动', () => {
    const object = fakeText({ left: 10, top: 20, fontSize: 40, scaleX: 2, scaleY: 2 })
    expect(bakeTextScale(object)).toBe(true)
    expect(object.fontSize).toBe(80)
    expect(object.scaleX).toBe(1)
    expect(object.scaleY).toBe(1)
    // 视觉尺寸不变，中心自然不动
    expect(object.left).toBe(10)
    expect(object.top).toBe(20)
    // 已经归一的对象不再重复烘焙
    expect(bakeTextScale(object)).toBe(false)
  })
})
