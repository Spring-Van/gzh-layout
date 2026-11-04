/**
 * 渲染层存储封装：把主进程返回的宽松结构收敛成阶段类型。
 * 单独成文件，store 里只关心业务状态。
 */
import type { PromptRun, PromptProject, PromptStudioPayload, PromptVersion } from '../types'

/** 读取工作台数据；首次使用或文件损坏时返回空结构 */
export async function loadPromptStudio(): Promise<PromptStudioPayload> {
  const raw = await window.electronAPI.promptStudio.load()
  return {
    projects: Array.isArray(raw?.projects) ? (raw.projects as PromptProject[]) : [],
    versions: Array.isArray(raw?.versions) ? (raw.versions as PromptVersion[]) : [],
    runs: Array.isArray(raw?.runs) ? (raw.runs as PromptRun[]) : [],
    rules: raw?.rules ?? {},
    rulesVersion: raw?.rulesVersion,
    sessions: raw?.sessions,
    activeSessionId: raw?.activeSessionId,
    session: raw?.session,
  }
}

/** 整体保存工作台数据（文件体量小，直接全量写） */
export async function savePromptStudio(payload: PromptStudioPayload): Promise<void> {
  await window.electronAPI.promptStudio.save(payload)
}
