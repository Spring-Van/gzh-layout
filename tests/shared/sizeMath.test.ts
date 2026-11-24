import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RATIOS,
  PRESET_LONG_EDGE,
  RATIO_PRESET_SIZES,
  SIZE_LIMITS,
  parseOptionList,
  parseRatio,
  presetForLongEdge,
  ratioFromSize,
  resolveSize,
} from '../../src/shared/image/sizeMath'

describe('parseOptionList', () => {
  it('按逗号/空格拆分模型配置里的字符串', () => {
    expect(parseOptionList('1K,2K,4K')).toEqual(['1K', '2K', '4K'])
    expect(parseOptionList('1:1 3:2，2:3')).toEqual(['1:1', '3:2', '2:3'])
    expect(parseOptionList()).toEqual([])
  })
})

describe('parseRatio', () => {
  it('解析合法比例', () => {
    expect(parseRatio('2:3')).toEqual({ rw: 2, rh: 3 })
  })

  it('非法比例回退 1:1', () => {
    expect(parseRatio('auto')).toEqual({ rw: 1, rh: 1 })
    expect(parseRatio('0:5')).toEqual({ rw: 1, rh: 1 })
  })
})

describe('resolveSize', () => {
  it('按比例 + 2K 与参考项目一致：2:3 → 1440x2160', () => {
    const size = resolveSize({ mode: 'ratio', preset: '2K', ratio: '2:3' })
    expect(size.width).toBe(1440)
    expect(size.height).toBe(2160)
    expect(size.label).toBe('2:3 · 1440x2160')
    expect(size.mode).toBe('ratio')
  })

  it('1K 预设的长边会规整到 16 的倍数', () => {
    const size = resolveSize({ mode: 'ratio', preset: '1K', ratio: '1:1' })
    expect(size.width).toBe(PRESET_LONG_EDGE['1K'])
    expect(size.height).toBe(PRESET_LONG_EDGE['1K'])
    expect(size.width! % 16).toBe(0)
  })

  it('自定义宽高会规整到 16 的倍数并给出说明', () => {
    const size = resolveSize({ mode: 'custom', customWidth: 1500, customHeight: 2100 })
    expect(size.width).toBe(1504)
    expect(size.height).toBe(2096)
    expect(size.normalized).toBe(true)
    expect(size.note).toContain('规整为 1504x2096')
    expect(size.ratio).toBe(ratioFromSize(1504, 2096))
  })

  it('自定义尺寸对合法宽高不做任何改动', () => {
    const size = resolveSize({ mode: 'custom', customWidth: 1440, customHeight: 2160 })
    expect(size.width).toBe(1440)
    expect(size.height).toBe(2160)
    expect(size.normalized).toBe(false)
  })

  it('超出长边上限时按比例缩小', () => {
    const size = resolveSize({ mode: 'custom', customWidth: 9000, customHeight: 9000 })
    expect(Math.max(size.width!, size.height!)).toBeLessThanOrEqual(SIZE_LIMITS.maxLongEdge)
    expect(size.width! * size.height!).toBeLessThanOrEqual(SIZE_LIMITS.maxPixels)
    // 9000x9000 是 1:1，按总像素上限收敛后就是 4K 方图
    expect([size.width, size.height]).toEqual([2880, 2880])
  })

  it('自定义尺寸过小会放大到最小总像素', () => {
    const size = resolveSize({ mode: 'custom', customWidth: 100, customHeight: 100 })
    expect(size.width! * size.height!).toBeGreaterThanOrEqual(SIZE_LIMITS.minPixels)
    expect(size.width! % SIZE_LIMITS.step).toBe(0)
    expect(size.height! % SIZE_LIMITS.step).toBe(0)
  })

  it('长宽比超过 3:1 时压缩短边', () => {
    const size = resolveSize({ mode: 'custom', customWidth: 9000, customHeight: 1000 })
    const ratio = Math.max(size.width!, size.height!) / Math.min(size.width!, size.height!)
    expect(ratio).toBeLessThanOrEqual(SIZE_LIMITS.maxAspectRatio + 0.01)
  })

  it('auto 模式不产出像素，交给接口决定', () => {
    const size = resolveSize({ mode: 'auto', ratio: '3:2' })
    expect(size.width).toBeUndefined()
    expect(size.height).toBeUndefined()
    expect(size.label).toContain('自动')
    expect(size.ratio).toBe('3:2')
  })
})

describe('常用比例推荐尺寸表', () => {
  it.each([
    ['1:1', '1K', 1024, 1024],
    ['1:1', '2K', 2048, 2048],
    ['1:1', '4K', 2880, 2880],
    ['16:9', '1K', 1280, 720],
    ['16:9', '2K', 2560, 1440],
    ['16:9', '4K', 3840, 2160],
    ['9:16', '1K', 720, 1280],
    ['9:16', '2K', 1440, 2560],
    ['9:16', '4K', 2160, 3840],
    ['3:2', '1K', 1536, 1024],
    ['3:2', '2K', 2160, 1440],
    ['3:2', '4K', 3456, 2304],
    ['2:3', '1K', 1024, 1536],
    ['2:3', '2K', 1440, 2160],
    ['2:3', '4K', 2304, 3456],
    ['4:3', '1K', 1024, 768],
    ['4:3', '2K', 2048, 1536],
    ['4:3', '4K', 3200, 2400],
    ['21:9', '1K', 1280, 544],
    ['21:9', '2K', 2560, 1088],
    ['21:9', '4K', 3840, 1600],
  ])('%s %s → %ix%i', (ratio, preset, width, height) => {
    const size = resolveSize({ mode: 'ratio', ratio, preset })
    expect([size.width, size.height]).toEqual([width, height])
    expect(size.normalized).toBe(false)
  })

  it('推荐尺寸都在 16 的倍数、长边与总像素限制内', () => {
    for (const presets of Object.values(RATIO_PRESET_SIZES)) {
      for (const { width, height } of Object.values(presets)) {
        expect(width % SIZE_LIMITS.step).toBe(0)
        expect(height % SIZE_LIMITS.step).toBe(0)
        expect(Math.max(width, height)).toBeLessThanOrEqual(SIZE_LIMITS.maxLongEdge)
        expect(width * height).toBeGreaterThanOrEqual(SIZE_LIMITS.minPixels)
        expect(width * height).toBeLessThanOrEqual(SIZE_LIMITS.maxPixels)
      }
    }
  })

  it('未列出的比例会归一化后命中推荐表（6:9 → 2:3）', () => {
    const size = resolveSize({ mode: 'ratio', ratio: '6:9', preset: '2K' })
    expect([size.width, size.height]).toEqual([1440, 2160])
    expect(size.ratio).toBe('2:3')
  })

  it('未收录的比例对齐后仍满足总像素下限', () => {
    const size = resolveSize({ mode: 'ratio', ratio: '7:3', preset: '1K' })
    expect(size.width! % SIZE_LIMITS.step).toBe(0)
    expect(size.height! % SIZE_LIMITS.step).toBe(0)
    expect(size.width! * size.height!).toBeGreaterThanOrEqual(SIZE_LIMITS.minPixels)
  })
})

describe('presetForLongEdge', () => {
  it('把自定义长边吸附到最接近的预设', () => {
    expect(presetForLongEdge(1080)).toBe('1K')
    expect(presetForLongEdge(2160)).toBe('2K')
    expect(presetForLongEdge(4320)).toBe('4K')
    expect(presetForLongEdge(3000)).toBe('4K')
  })
})

describe('DEFAULT_RATIOS', () => {
  it('覆盖参考项目的 8 个比例', () => {
    expect(DEFAULT_RATIOS).toHaveLength(8)
  })
})
