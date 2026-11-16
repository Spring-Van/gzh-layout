import { describe, expect, it } from 'vitest'
import {
  COVER_RATIO_OPTIONS,
  COVER_TEMPLATES,
  canonicalCoverRatio,
  coverCrop,
  coverTemplateOf,
  computeCoverSlots,
  fitImagesToSlots,
  isCoverRatio,
  resolveCoverSize,
} from '@/modules/comic/utils/coverLayoutTemplates'
import { normalizeLongExportCover, normalizeLongExportSettings } from '@/modules/comic/utils/longExport'

describe('coverLayoutTemplates', () => {
  it('比例 → 像素：长边固定 1440', () => {
    expect(resolveCoverSize('3:4')).toEqual({ width: 1080, height: 1440 })
    expect(resolveCoverSize('2:3')).toEqual({ width: 960, height: 1440 })
    expect(resolveCoverSize('9:16')).toEqual({ width: 810, height: 1440 })
    expect(resolveCoverSize('16:9')).toEqual({ width: 1440, height: 810 })
    expect(resolveCoverSize('1:1')).toEqual({ width: 1440, height: 1440 })
    expect(resolveCoverSize('5:7')).toEqual({ width: 1029, height: 1440 })
  })

  it('常用比例：1:1 在最前，包含 2:3', () => {
    expect(COVER_RATIO_OPTIONS[0].value).toBe('1:1')
    expect(COVER_RATIO_OPTIONS.map((item) => item.value)).toContain('2:3')
  })

  it('比例白名单 + 自定义比例', () => {
    expect(isCoverRatio('3:4')).toBe(true)
    expect(isCoverRatio('4:3')).toBe(true)
    expect(isCoverRatio('2:3')).toBe(true)
    expect(isCoverRatio('4-3')).toBe(false)
    expect(isCoverRatio('0:4')).toBe(false)
    expect(isCoverRatio(undefined)).toBe(false)
  })

  it('自定义宽高化简成最简比例', () => {
    expect(canonicalCoverRatio(1080, 1440)).toBe('3:4')
    expect(canonicalCoverRatio(5, 7)).toBe('5:7')
    expect(canonicalCoverRatio(0, 7)).toBeNull()
  })

  it('自定义排版槽位数组直接参与像素换算', () => {
    const rects = computeCoverSlots(
      [
        { x: 0, y: 0, w: 0.5, h: 1 },
        { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
      ],
      { width: 1000, height: 1000 },
    )
    expect(rects).toHaveLength(3)
    expect(rects[0]).toMatchObject({ x: 0, y: 0, width: 500, height: 1000 })
    expect(rects[1]).toMatchObject({ x: 500, y: 0, width: 500, height: 500 })
    expect(rects[2]).toMatchObject({ x: 500, y: 500, width: 500, height: 500 })
  })

  it('模板槽位铺满画布且互不重叠', () => {
    const size = { width: 1000, height: 1000 }
    for (const template of COVER_TEMPLATES) {
      const slots = computeCoverSlots(template, size)
      const total = slots.reduce((sum, slot) => sum + slot.width * slot.height, 0)
      expect(total).toBe(size.width * size.height)
      for (let i = 0; i < slots.length; i += 1) {
        for (let j = i + 1; j < slots.length; j += 1) {
          const a = slots[i]
          const b = slots[j]
          const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
          const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
          expect(overlapX > 0 && overlapY > 0).toBe(false)
        }
      }
    }
  })

  it('间隙只吃内部边：外沿贴边、跨满的格子不缩进', () => {
    const slots = computeCoverSlots('grid-3', { width: 1000, height: 1000 }, 20)
    // 上半格跨满整行：左边贴 0，右边贴 1000，只有底边吃 gap/2
    expect(slots[0].x).toBe(0)
    expect(slots[0].width).toBe(1000)
    expect(slots[0].height).toBe(490)
    // 下面两格：左边贴 0 / 右边贴 1000，中间各缩 10
    expect(slots[1].x).toBe(0)
    expect(slots[1].width).toBe(490)
    expect(slots[2].x).toBe(510)
    expect(slots[2].width).toBe(490)
  })

  it('cover 裁切：竖向图塞横槽时按宽度放大并上下居中', () => {
    const crop = coverCrop(400, 800, { x: 0, y: 0, width: 800, height: 400 })
    expect(crop.scale).toBe(2)
    expect(crop.offsetX).toBe(0)
    expect(crop.offsetY).toBe(-600)
  })

  it('未知模板兜底为单图满版', () => {
    expect(coverTemplateOf('nope').id).toBe('single')
  })

  it('素材不足循环补最后一张，多余截断', () => {
    expect(fitImagesToSlots(3, ['a', 'b'])).toEqual(['a', 'b', 'b'])
    expect(fitImagesToSlots(2, ['a', 'b', 'c'])).toEqual(['a', 'b'])
    expect(fitImagesToSlots(2, [])).toEqual([])
  })
})

describe('封面设置归一化', () => {
  it('没有 cover 时不补空封面（套用方案不能清掉章节封面）', () => {
    expect(normalizeLongExportCover(undefined)).toBeUndefined()
    expect(normalizeLongExportSettings({ cover: undefined }).cover).toBeUndefined()
  })

  it('非法比例回落到 3:4，空图且未启用视为没有封面', () => {
    expect(normalizeLongExportCover({ enabled: true, ratio: '4-3', coverImage: '' })?.ratio).toBe('3:4')
    expect(normalizeLongExportCover({ enabled: false, coverImage: '' })).toBeUndefined()
  })

  it('自定义比例也能存下来', () => {
    expect(normalizeLongExportCover({ enabled: true, ratio: '5:7', coverImage: 'x' })?.ratio).toBe('5:7')
  })

  it('保留封面图与工程 JSON', () => {
    const cover = normalizeLongExportCover({
      enabled: true,
      ratio: '9:16',
      coverImage: 'data:image/png;base64,AAA',
      design: '{"objects":[]}',
      updatedAt: 123,
    })
    expect(cover).toMatchObject({
      enabled: true,
      ratio: '9:16',
      coverImage: 'data:image/png;base64,AAA',
      design: '{"objects":[]}',
      updatedAt: 123,
    })
  })
})
