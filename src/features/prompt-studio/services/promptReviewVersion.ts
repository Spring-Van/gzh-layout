/** 候选稿采用时的版本计划；先计算完整父子链，存储层一次写入。 */
import { v4 as uuidv4 } from 'uuid'
import type { PromptDomain, PromptProject, PromptReviewRound, PromptVersion, PromptVersionSource } from '../types'

/** 完整计划不修改输入数组；可在落盘失败时保持原正文和版本选择。 */
export interface PromptReviewAdoption {
  projects: PromptProject[]
  versions: PromptVersion[]
  rounds: PromptReviewRound[]
  project: PromptProject
  version: PromptVersion
}

/** 原稿、未采用的中间候选稿和最终候选稿都成为可恢复的版本链。 */
export function planReviewAdoption(
  projects: PromptProject[],
  versions: PromptVersion[],
  activeProjectId: string | null,
  activeVersionId: string | null,
  history: PromptReviewRound[],
  roundId: string,
  metadata: { title: string; domain: PromptDomain },
): PromptReviewAdoption {
  const rounds = history.map(round => ({ ...round }))
  const item = rounds.find(round => round.id === roundId)
  if (!item?.candidateReview || item.status !== 'ready' || !item.candidateContent.trim()
    || item.decision === 'adopted' || item.candidateContent === item.sourceContent) {
    throw new Error('这轮候选稿还不能采用，请先完成复评。')
  }
  const now = Date.now()
  const previous = projects.find(project => project.id === activeProjectId)
  const project: PromptProject = previous
    ? { ...previous, title: metadata.title.trim() || previous.title, updatedAt: now }
    : { id: uuidv4(), title: metadata.title.trim() || '未命名提示词', domain: metadata.domain, tags: [], createdAt: now, updatedAt: now }
  const planned = [...versions]
  let timestamp = Math.max(now, ...versions.filter(version => version.projectId === project.id).map(version => version.createdAt + 1))

  /** 版本创建时间保持递增，同次采用的多级快照排序不会打乱。 */
  function add(content: string, source: PromptVersionSource, parentId: string | undefined, note: string, modelId: string): string {
    const version: PromptVersion = { id: uuidv4(), projectId: project.id, content, source, parentId, note, modelId, createdAt: timestamp++ }
    planned.push(version)
    return version.id
  }

  /** 只复用正文和项目都一致的版本，手改过的正文必须先保存原稿快照。 */
  function matching(id: string | undefined, content: string): PromptVersion | undefined {
    return planned.find(version => version.id === id && version.projectId === project.id && version.content === content)
  }

  /** 从候选稿向前追溯，确保未采用的上一轮也有正确父版本。 */
  function saveSource(round: PromptReviewRound): string {
    const saved = matching(round.sourceVersionId, round.sourceContent)
    if (saved) return saved.id
    const parent = rounds.find(entry => entry.id === round.parentRoundId)
    if (parent && parent.candidateContent === round.sourceContent) {
      const parentId = matching(parent.candidateVersionId, parent.candidateContent)?.id
        ?? (parent.candidateContent === parent.sourceContent ? saveSource(parent)
          : add(parent.candidateContent, 'optimized', saveSource(parent),
            `评分优化候选稿 ${parent.sourceReview.total} → ${parent.candidateReview?.total ?? '未复评'}`, parent.context.model.id))
      parent.candidateVersionId = parentId
      round.sourceVersionId = parentId
      return parentId
    }
    const current = matching(activeVersionId ?? undefined, round.sourceContent)
    const parentVersion = planned.find(version => version.id === activeVersionId && version.projectId === project.id)
    const sourceId = current?.id ?? add(round.sourceContent, round.sourceOrigin, parentVersion?.id,
      '评分优化前的原稿快照', round.context.model.id)
    round.sourceVersionId = sourceId
    return sourceId
  }

  const parentId = saveSource(item)
  const versionId = add(item.candidateContent, 'optimized', parentId,
    `按评分建议优化 ${item.sourceReview.total} → ${item.candidateReview.total}`, item.context.model.id)
  item.candidateVersionId = versionId
  item.decision = 'adopted'
  item.updatedAt = now
  item.baseProjectId = project.id
  for (const round of rounds) {
    if (!round.baseProjectId && round.baseContent === item.baseContent) round.baseProjectId = project.id
  }
  return {
    projects: previous ? projects.map(entry => entry.id === project.id ? project : entry) : [project, ...projects],
    versions: planned, rounds, project, version: planned.find(version => version.id === versionId)!,
  }
}
