/**
 * 提示词工作台 Store。
 * 负责项目、版本树、试跑记录的状态与持久化（userData/prompt-studio.json）。
 * 规则调用留在 service 层，只有在需要落库时才回到这里。
 */
import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { comicDb } from '@/api/comic'
import type { ModelConfig } from '@/modules/comic/types'
import type {
  PromptDomain,
  PromptProject,
  PromptRuleSettings,
  PromptRun,
  PromptStudioPayload,
  PromptVersion,
  PromptVersionSource,
} from '@/features/prompt-studio/types'
import { DEFAULT_RULES, RULES_VERSION } from '@/features/prompt-studio/rules'
import { loadPromptStudio, savePromptStudio } from '@/features/prompt-studio/services/promptStudioApi'

/** 新建版本的参数 */
export interface AddVersionOptions {
  note?: string
  parentId?: string
  modelId?: string
  rollbackFrom?: string
}

export const usePromptStudioStore = defineStore('promptStudio', () => {
  const projects = ref<PromptProject[]>([])
  const versions = ref<PromptVersion[]>([])
  const runs = ref<PromptRun[]>([])
  const activeProjectId = ref<string | null>(null)
  const activeVersionId = ref<string | null>(null)
  const models = ref<ModelConfig[]>([])
  const selectedModelId = ref<string | null>(null)
  /** 用户自定义规则；只存本机，默认值可随时恢复 */
  const rules = ref<PromptRuleSettings>({ ...DEFAULT_RULES })
  /** 是否在规则弹窗里主动保存过；未保存时不落盘，跟随默认规则升级 */
  const rulesCustomized = ref(false)
  const loaded = ref(false)
  const error = ref<string | null>(null)

  /** 保存队列：避免连续操作同时写同一个文件 */
  let saveSeq: Promise<void> = Promise.resolve()

  const activeProject = computed(() => projects.value.find(project => project.id === activeProjectId.value) ?? null)

  const activeVersion = computed(() => versions.value.find(version => version.id === activeVersionId.value) ?? null)

  /** 当前项目的版本，按创建时间升序（版本号 V1、V2…） */
  const projectVersions = computed(() =>
    versions.value
      .filter(version => version.projectId === activeProjectId.value)
      .sort((a, b) => a.createdAt - b.createdAt),
  )

  const activeProjectRuns = computed(() =>
    runs.value.filter(run => run.projectId === activeProjectId.value).sort((a, b) => b.createdAt - a.createdAt),
  )

  const selectedModel = computed(() => models.value.find(model => model.id === selectedModelId.value) ?? null)

  /** 版本在项目内的序号（从 1 开始），用于「V3」这样的短标签 */
  function versionIndex(versionId: string): number {
    const index = projectVersionsFor(versionId).findIndex(v => v.id === versionId)
    return index < 0 ? 0 : index + 1
  }

  /** 按版本 id 找到它所属项目的全部版本 */
  function projectVersionsFor(versionId: string): PromptVersion[] {
    const version = versions.value.find(item => item.id === versionId)
    if (!version) return []
    return versions.value
      .filter(item => item.projectId === version.projectId)
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  /** 版本短标签：V1、V2… */
  function versionLabel(versionId: string): string {
    const index = versionIndex(versionId)
    return index ? `V${index}` : '—'
  }

  /** 立即落盘（串行化，失败只记录错误不阻断交互） */
  function persist(): void {
    // JSON 往返去掉 Vue 响应式 Proxy，否则 IPC 的结构化克隆会失败
    const payload = JSON.parse(
      JSON.stringify({
        projects: toRaw(projects.value),
        versions: toRaw(versions.value),
        runs: toRaw(runs.value),
        // 只有用户主动保存过规则才落盘，默认规则更新后能自动生效
        ...(rulesCustomized.value ? { rules: toRaw(rules.value), rulesVersion: RULES_VERSION } : {}),
      }),
    ) as PromptStudioPayload
    saveSeq = saveSeq
      .then(() => savePromptStudio(payload))
      .catch((reason: unknown) => {
        error.value = reason instanceof Error ? reason.message : '保存提示词数据失败'
      })
  }

  /** 首次进入时加载数据与可用文本模型 */
  async function load(): Promise<void> {
    if (loaded.value) return
    const payload = await loadPromptStudio()
    projects.value = payload.projects
    versions.value = payload.versions
    runs.value = payload.runs
    // 只有带当前规则版本的才是有效自定义规则；
    // 旧数据里的 rules 是历史快照，直接丢弃，避免一直沿用过期默认规则
    const stored = payload.rules
    const customized = Boolean(stored) && payload.rulesVersion === RULES_VERSION
    const merged = { ...DEFAULT_RULES }
    if (customized && stored) {
      for (const key of Object.keys(DEFAULT_RULES) as Array<keyof PromptRuleSettings>) {
        const value = stored[key]
        if (typeof value === 'string' && value.trim()) merged[key] = value
      }
    }
    rules.value = merged
    rulesCustomized.value = customized
    if (!activeProjectId.value && projects.value.length) {
      activeProjectId.value = projects.value[0].id
      activeVersionId.value =
        versions.value
          .filter(version => version.projectId === activeProjectId.value)
          .sort((a, b) => b.createdAt - a.createdAt)[0]?.id ?? null
    }
    await loadModels()
    loaded.value = true
  }

  /** 加载可用的文本模型（与生图工作台共用同一份模型配置） */
  async function loadModels(): Promise<void> {
    const all = await comicDb.getAllModelConfigs()
    models.value = all
      .filter(model => model.category === 'llm')
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    if (!selectedModelId.value && models.value.length) {
      selectedModelId.value = models.value[0].id
    }
  }

  function selectProject(projectId: string): void {
    activeProjectId.value = projectId
    const latest = versions.value
      .filter(version => version.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    activeVersionId.value = latest?.id ?? null
  }

  function selectVersion(versionId: string): void {
    activeVersionId.value = versionId
  }

  /** 新建项目（不自动建版本，首版由生成或手写产生） */
  function createProject(title: string, domain: PromptDomain): PromptProject {
    const now = Date.now()
    const project: PromptProject = {
      id: uuidv4(),
      title: title.trim() || '未命名提示词',
      domain,
      tags: [],
      createdAt: now,
      updatedAt: now,
    }
    projects.value.unshift(project)
    activeProjectId.value = project.id
    activeVersionId.value = null
    persist()
    return project
  }

  /** 更新项目元信息 */
  function updateProject(projectId: string, patch: Partial<Pick<PromptProject, 'title' | 'domain' | 'tags'>>): void {
    const project = projects.value.find(item => item.id === projectId)
    if (!project) return
    Object.assign(project, patch, { updatedAt: Date.now() })
    persist()
  }

  /** 删除项目及其版本、试跑记录 */
  function deleteProject(projectId: string): void {
    projects.value = projects.value.filter(project => project.id !== projectId)
    versions.value = versions.value.filter(version => version.projectId !== projectId)
    runs.value = runs.value.filter(run => run.projectId !== projectId)
    if (activeProjectId.value === projectId) {
      activeProjectId.value = projects.value[0]?.id ?? null
      activeVersionId.value = null
    }
    persist()
  }

  /** 新增版本快照，返回新版本 */
  function addVersion(
    projectId: string,
    content: string,
    source: PromptVersionSource,
    options: AddVersionOptions = {},
  ): PromptVersion {
    const now = Date.now()
    const version: PromptVersion = {
      id: uuidv4(),
      projectId,
      parentId: options.parentId,
      content,
      note: options.note,
      source,
      rollbackFrom: options.rollbackFrom,
      modelId: options.modelId,
      createdAt: now,
    }
    versions.value.push(version)
    const project = projects.value.find(item => item.id === projectId)
    if (project) project.updatedAt = now
    activeVersionId.value = version.id
    persist()
    return version
  }

  /** 只改备注，不产生新版本 */
  function updateVersionNote(versionId: string, note: string): void {
    const version = versions.value.find(item => item.id === versionId)
    if (!version) return
    version.note = note
    persist()
  }

  /** 标记基线版本 */
  function setBaseline(versionId: string): void {
    const version = versions.value.find(item => item.id === versionId)
    if (!version) return
    const project = projects.value.find(item => item.id === version.projectId)
    if (!project) return
    project.baselineVersionId = project.baselineVersionId === versionId ? undefined : versionId
    project.updatedAt = Date.now()
    persist()
  }

  /**
   * 回滚：不删除历史，用旧内容新建一个版本。
   * @returns 新建的版本；源版本不存在时返回 null
   */
  function rollbackTo(versionId: string): PromptVersion | null {
    const source = versions.value.find(item => item.id === versionId)
    if (!source) return null
    return addVersion(source.projectId, source.content, 'rollback', {
      note: `回滚自 ${versionLabel(versionId)}`,
      parentId: activeVersionId.value ?? undefined,
      rollbackFrom: versionId,
    })
  }

  /** 写入一条试跑记录 */
  function addRun(run: Omit<PromptRun, 'id' | 'createdAt'>): PromptRun {
    const record: PromptRun = { ...run, id: uuidv4(), createdAt: Date.now() }
    runs.value.unshift(record)
    persist()
    return record
  }

  /** 删除试跑记录 */
  function deleteRun(runId: string): void {
    runs.value = runs.value.filter(run => run.id !== runId)
    persist()
  }

  /** 保存单条自定义规则 */
  function updateRule(key: keyof PromptRuleSettings, content: string): void {
    rules.value = { ...rules.value, [key]: content }
    rulesCustomized.value = true
    persist()
  }

  /** 恢复全部默认规则；恢复后跟随默认规则升级 */
  function resetRules(): void {
    rules.value = { ...DEFAULT_RULES }
    rulesCustomized.value = false
    persist()
  }

  /** 整体保存八条规则（规则设置弹窗点「保存」时调用） */
  function saveRules(next: PromptRuleSettings): void {
    rules.value = { ...next }
    rulesCustomized.value = true
    persist()
  }

  return {
    projects,
    versions,
    runs,
    activeProjectId,
    activeVersionId,
    models,
    selectedModelId,
    loaded,
    error,
    activeProject,
    activeVersion,
    projectVersions,
    activeProjectRuns,
    selectedModel,
    versionLabel,
    load,
    loadModels,
    selectProject,
    selectVersion,
    createProject,
    updateProject,
    deleteProject,
    addVersion,
    updateVersionNote,
    setBaseline,
    rollbackTo,
    addRun,
    deleteRun,
    rules,
    updateRule,
    resetRules,
    saveRules,
  }
})
