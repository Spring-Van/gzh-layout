/**
 * 「同一模型跨版本」输出对比的取数口径。
 *
 * 一个模型在一个版本上可能试跑多次，只取最近一次；两侧输入是否一致，
 * 决定输出的差异能不能归因到版本本身。这两条规则放在这里，
 * 弹窗只负责渲染，避免口径散落在模板表达式里。
 */
import type { PromptRun } from '../types'

/** 取某模型在某版本上最近一次试跑；没有记录返回 null */
export function latestRunFor(
  runs: readonly PromptRun[],
  modelId: string,
  versionId: string,
): PromptRun | null {
  if (!modelId || !versionId) return null
  let latest: PromptRun | null = null
  for (const run of runs) {
    if (run.modelId !== modelId || run.versionId !== versionId) continue
    if (!latest || run.createdAt > latest.createdAt) latest = run
  }
  return latest
}

/** 两份试跑输入是否一致（首尾空白不算差异，空输入视作同一输入） */
export function sameRunInput(left?: string, right?: string): boolean {
  return (left ?? '').trim() === (right ?? '').trim()
}

export interface RunModelOption {
  id: string
  name: string
  /** 配置已被删除：只能查看历史输出，不能重新运行 */
  missing: boolean
}

/**
 * 输出对比可选的模型：项目历史里出现过的按「最近用过」排前面，
 * 再补上当前配置里可用但还没跑过的模型（排在最后，按配置顺序）。
 */
export function buildRunModelOptions(
  models: readonly { id: string; name: string }[],
  runs: readonly PromptRun[],
): RunModelOption[] {
  const lastUsed = new Map<string, number>()
  for (const run of runs) {
    lastUsed.set(run.modelId, Math.max(lastUsed.get(run.modelId) ?? 0, run.createdAt))
  }

  const options = new Map<string, RunModelOption>()
  // 历史里出现过但配置已删除的模型也要能选，否则旧记录看不到
  for (const modelId of lastUsed.keys()) options.set(modelId, { id: modelId, name: '', missing: true })
  for (const model of models) options.set(model.id, { id: model.id, name: model.name, missing: false })

  return [...options.values()]
    .map(option => ({ ...option, name: option.name || '已删除模型' }))
    .sort((a, b) => (lastUsed.get(b.id) ?? 0) - (lastUsed.get(a.id) ?? 0))
}

/**
 * 打开对比弹窗时的默认选版：以当前版本作为「对比」，它的上一个版本作为「基准」。
 * 只有一版时基准留空，由调用方决定是否还允许打开。
 */
export function pickComparisonPair(
  versions: readonly { id: string }[],
  activeVersionId?: string | null,
): { leftId: string; rightId: string } {
  if (!versions.length) return { leftId: '', rightId: '' }
  const activeIndex = activeVersionId ? versions.findIndex(version => version.id === activeVersionId) : -1
  const rightIndex = activeIndex >= 0 ? activeIndex : versions.length - 1
  const right = versions[rightIndex]
  const left = versions[rightIndex - 1] ?? versions.find(version => version.id !== right.id)
  return { leftId: left?.id ?? '', rightId: right.id }
}

/**
 * 试跑面板打开时的默认勾选：优先取「该版本上已有记录」的模型（按最近使用在前），
 * 一个都没有才退回全局默认模型。这样「打开就看到上次的输出」不需要用户重新勾选。
 */
export function pickDefaultRunModels(
  runs: readonly PromptRun[],
  versionId: string | undefined,
  models: readonly { id: string }[],
  fallbackId?: string | null,
  limit = 2,
): string[] {
  const available = new Set(models.map(model => model.id))
  const picked: string[] = []
  if (versionId) {
    const recent = [...runs].sort((a, b) => b.createdAt - a.createdAt)
    for (const run of recent) {
      if (run.versionId !== versionId || !available.has(run.modelId) || picked.includes(run.modelId)) continue
      picked.push(run.modelId)
      if (picked.length >= limit) break
    }
  }
  if (picked.length) return picked
  if (fallbackId && available.has(fallbackId)) return [fallbackId]
  return models[0] ? [models[0].id] : []
}

/** 输出体量：去空白的字符数与行数，两侧并排时用来快速比长短 */
export function textSize(content: string): { chars: number; lines: number } {
  const normalized = content.replace(/\r\n/g, '\n')
  // 行数按去掉首尾空白后的内容算，末尾换行不该多算一行
  const trimmed = normalized.trim()
  return {
    chars: normalized.replace(/\s/g, '').length,
    lines: trimmed ? trimmed.split('\n').length : 0,
  }
}
