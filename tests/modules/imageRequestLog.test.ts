import { describe, expect, it } from 'vitest'
import {
  formatSizeLabel,
  toRequestLogSummary,
} from '../../src/modules/image-log/services/imageRequestLog'
import type { ImageRequestLog } from '../../src/modules/image-log/types'

/**
 * 回归防护：绘图日志列表的「尺寸 / 质量」列只读 `request.size.label`，
 * 而分镜 / 资产 / 短篇页面 / 任务恢复这些入口不传规整尺寸快照，
 * 于是它们的记录在列表里全是「—」（2026-12-11 用户实报）。
 * 摘要必须退回「比例 · 分辨率」兜底，详情弹窗本来就是这么显示的。
 */

function makeRecord(request: Partial<ImageRequestLog['request']>): ImageRequestLog {
  return {
    id: 'log-1',
    createdAt: 1,
    source: 'comic-storyboard',
    model: { name: 'gpt-image-2.5', model: 'gpt-image-2.5-sunburst', apiSource: 'duomi' },
    request: {
      prompt: '分镜',
      referenceImages: [],
      ...request,
    },
    exchanges: [],
    exchangeCount: 1,
    status: 'success',
  }
}

describe('formatSizeLabel', () => {
  it('有规整尺寸快照时优先用它（与工作台显示一致，如 3:4 · 1536x2048）', () => {
    expect(formatSizeLabel('3:4 · 1536x2048', '3:4', '2K')).toBe('3:4 · 1536x2048')
  })

  it('没有快照时退回「比例 · 分辨率」', () => {
    expect(formatSizeLabel(undefined, '3:4', '1K')).toBe('3:4 · 1K')
  })

  it('只有比例时只显示比例', () => {
    expect(formatSizeLabel(undefined, '16:9', '')).toBe('16:9')
  })

  it('比例和分辨率都没有时返回 undefined，由页面显示「—」', () => {
    expect(formatSizeLabel(undefined, '', '  ')).toBeUndefined()
  })
})

describe('toRequestLogSummary', () => {
  it('分镜等只传比例的来源也要在列表里显示尺寸', () => {
    const summary = toRequestLogSummary(
      makeRecord({ aspectRatio: '3:4', resolution: '1K', quality: 'medium' })
    )
    expect(summary.sizeLabel).toBe('3:4 · 1K')
    expect(summary.quality).toBe('medium')
  })

  it('传了尺寸快照时保持原来的 label 文案', () => {
    const summary = toRequestLogSummary(
      makeRecord({
        aspectRatio: '3:4',
        resolution: '2K',
        quality: 'high',
        size: {
          mode: 'ratio',
          preset: '2K',
          ratio: '3:4',
          width: 1536,
          height: 2048,
          label: '3:4 · 1536x2048',
          normalized: true,
        },
      })
    )
    expect(summary.sizeLabel).toBe('3:4 · 1536x2048')
  })

  it('恢复任务这类无参记录仍为空（不造假数据）', () => {
    const summary = toRequestLogSummary(makeRecord({ note: '恢复任务 t1' }))
    expect(summary.sizeLabel).toBeUndefined()
  })
})
