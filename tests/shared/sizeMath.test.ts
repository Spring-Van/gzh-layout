import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RATIOS,
  PRESET_LONG_EDGE,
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
    expect(Math.max(size.width!, size.height!)).toBeLessThanOrEqual(6144)
  })

  it('auto 模式不产出像素，交给接口决定', () => {
    const size = resolveSize({ mode: 'auto', ratio: '3:2' })
    expect(size.width).toBeUndefined()
    expect(size.height).toBeUndefined()
    expect(size.label).toContain('自动')
    expect(size.ratio).toBe('3:2')
  })
})

describe('presetForLongEdge', () => {
  it('把自定义长边吸附到最接近的预设', () => {
    expect(presetForLongEdge(1080)).toBe('1K')
    expect(presetForLongEdge(2160)).toBe('2K')
    expect(presetForLongEdge(4320)).toBe('4K')
    expect(presetForLongEdge(3000)).toBe('2K')
  })
})

describe('DEFAULT_RATIOS', () => {
  it('覆盖参考项目的 8 个比例', () => {
    expect(DEFAULT_RATIOS).toHaveLength(8)
  })
})
