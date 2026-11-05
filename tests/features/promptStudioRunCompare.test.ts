import { describe, expect, it } from 'vitest'
import {
  buildRunModelOptions,
  latestRunFor,
  pickComparisonPair,
  pickDefaultRunModels,
  sameRunInput,
  textSize,
} from '../../src/features/prompt-studio/services/promptRunCompare'
import { collapseUnchanged, diffPromptLines } from '../../src/features/prompt-studio/services/promptDiff'
import type { PromptRun } from '../../src/features/prompt-studio/types'

function makeRun(overrides: Partial<PromptRun> & { createdAt: number }): PromptRun {
  return {
    id: `run-${overrides.createdAt}-${overrides.modelId ?? 'm1'}-${overrides.versionId ?? 'v1'}`,
    projectId: 'p1',
    versionId: 'v1',
    modelId: 'm1',
    params: {},
    input: '',
    output: '',
    durationMs: 0,
    ...overrides,
  }
}

describe('latestRunFor', () => {
  it('同一模型同一版本多次试跑时取最近一次', () => {
    const runs = [
      makeRun({ createdAt: 100, output: '旧' }),
      makeRun({ createdAt: 300, output: '新' }),
      makeRun({ createdAt: 200, output: '中' }),
    ]
    expect(latestRunFor(runs, 'm1', 'v1')?.output).toBe('新')
  })

  it('模型或版本不匹配时不串号', () => {
    const runs = [
      makeRun({ createdAt: 100, modelId: 'm2', output: '别的模型' }),
      makeRun({ createdAt: 200, versionId: 'v2', output: '别的版本' }),
    ]
    expect(latestRunFor(runs, 'm1', 'v1')).toBeNull()
  })

  it('缺参数或空历史返回 null', () => {
    expect(latestRunFor([], 'm1', 'v1')).toBeNull()
    expect(latestRunFor([makeRun({ createdAt: 1 })], '', 'v1')).toBeNull()
  })
})

describe('sameRunInput', () => {
  it('忽略首尾空白，空输入视作同一输入', () => {
    expect(sameRunInput(' 你好 ', '你好')).toBe(true)
    expect(sameRunInput(undefined, '')).toBe(true)
    expect(sameRunInput('你好', '再见')).toBe(false)
  })
})

describe('buildRunModelOptions', () => {
  it('历史里出现过的模型按最近使用排序，配置里可用但没跑过的排最后', () => {
    const models = [
      { id: 'm1', name: '模型一' },
      { id: 'm2', name: '模型二' },
      { id: 'm3', name: '模型三' },
    ]
    const runs = [
      makeRun({ createdAt: 100, modelId: 'm3' }),
      makeRun({ createdAt: 500, modelId: 'm1' }),
    ]
    expect(buildRunModelOptions(models, runs).map(option => option.id)).toEqual(['m1', 'm3', 'm2'])
  })

  it('配置已删除的历史模型仍可选中，并标记 missing', () => {
    const options = buildRunModelOptions([{ id: 'm1', name: '模型一' }], [makeRun({ createdAt: 1, modelId: 'gone' })])
    const gone = options.find(option => option.id === 'gone')
    expect(gone).toMatchObject({ name: '已删除模型', missing: true })
    expect(options.find(option => option.id === 'm1')?.missing).toBe(false)
  })

  it('没有模型也没有历史时返回空列表', () => {
    expect(buildRunModelOptions([], [])).toEqual([])
  })
})

describe('pickComparisonPair', () => {
  const versions = [{ id: 'v1' }, { id: 'v2' }, { id: 'v3' }]

  it('当前版本作「对比」，上一版作「基准」', () => {
    expect(pickComparisonPair(versions, 'v2')).toEqual({ leftId: 'v1', rightId: 'v2' })
  })

  it('当前是最新版时同样取上一版作基准', () => {
    expect(pickComparisonPair(versions, 'v3')).toEqual({ leftId: 'v2', rightId: 'v3' })
  })

  it('没有当前版本时落到最新一版', () => {
    expect(pickComparisonPair(versions, null)).toEqual({ leftId: 'v2', rightId: 'v3' })
  })

  it('只有一版时基准留空，由调用方决定是否允许对比', () => {
    expect(pickComparisonPair([{ id: 'v1' }], 'v1')).toEqual({ leftId: '', rightId: 'v1' })
    expect(pickComparisonPair([], 'v1')).toEqual({ leftId: '', rightId: '' })
  })
})

describe('textSize', () => {
  it('统计去空白的字符数与行数', () => {
    expect(textSize('第一行\n第二行')).toEqual({ chars: 6, lines: 2 })
    expect(textSize('  空白不计入\n')).toEqual({ chars: 5, lines: 1 })
    expect(textSize('')).toEqual({ chars: 0, lines: 0 })
  })
})

describe('collapseUnchanged', () => {
  it('只保留每处改动前后的上下文行', () => {
    const lines = diffPromptLines('a\nb\nc\nd\ne', 'a\nb\nc\nX\ne')
    const collapsed = collapseUnchanged(lines, 1)
    // 改动是 d → X，保留前后各一行（c 与 e）
    expect(collapsed.map(line => line.text)).toEqual(['c', 'd', 'X', 'e'])
  })

  it('全部相同时折叠结果为空，交给界面提示「没有改动行」', () => {
    const lines = diffPromptLines('a\nb', 'a\nb')
    expect(collapseUnchanged(lines, 1)).toEqual([])
  })

  it('context 为 0 时只留改动行', () => {
    const lines = diffPromptLines('a\nb\nc', 'a\nX\nc')
    expect(collapseUnchanged(lines, 0).map(line => line.text)).toEqual(['b', 'X'])
  })
})

describe('pickDefaultRunModels', () => {
  const models = [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }]

  it('默认勾选该版本上已跑过的模型，按最近使用在前，最多两个', () => {
    const runs = [
      makeRun({ createdAt: 300, modelId: 'm2' }),
      makeRun({ createdAt: 200, modelId: 'm1' }),
      makeRun({ createdAt: 100, modelId: 'm3' }),
    ]
    expect(pickDefaultRunModels(runs, 'v1', models, 'm3')).toEqual(['m2', 'm1'])
  })

  it('只认当前版本：别的版本的记录不参与默认勾选', () => {
    const runs = [makeRun({ createdAt: 300, modelId: 'm2', versionId: 'v2' })]
    expect(pickDefaultRunModels(runs, 'v1', models, 'm3')).toEqual(['m3'])
  })

  it('配置里已删除的模型不勾选（历史记录仍可手动载入）', () => {
    const runs = [makeRun({ createdAt: 300, modelId: 'gone' })]
    expect(pickDefaultRunModels(runs, 'v1', models, 'm1')).toEqual(['m1'])
  })

  it('完全没有记录时退回全局默认模型，没有默认模型则取第一个', () => {
    expect(pickDefaultRunModels([], 'v1', models, 'm2')).toEqual(['m2'])
    expect(pickDefaultRunModels([], 'v1', models, null)).toEqual(['m1'])
    expect(pickDefaultRunModels([], 'v1', [], 'm2')).toEqual([])
  })

  it('没有版本归属（未保存的草稿）时不按记录推断', () => {
    const runs = [makeRun({ createdAt: 300, modelId: 'm2' })]
    expect(pickDefaultRunModels(runs, undefined, models, 'm1')).toEqual(['m1'])
  })
})
