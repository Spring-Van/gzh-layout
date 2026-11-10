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
  GenerateStages,
  PromptDomain,
  PromptProject,
  PromptRuleSettings,
  PromptAssetBundle,
  PromptRun,
  PromptStudioPayload,
  PromptVersion,
  PromptVersionSource,
  StudioSession,
} from '@/features/prompt-studio/types'
import { clearRunningStageStatus, createGenerateStages, emptyRequirementCard } from '@/features/prompt-studio/types'
import { DEFAULT_RULES, RULES_VERSION } from '@/features/prompt-studio/rules'
import { loadPromptStudio, savePromptStudio } from '@/features/prompt-studio/services/promptStudioApi'
import { restoreReviewRounds } from '@/features/prompt-studio/services/promptReviewService'
import { clearVariableValues } from '@/features/prompt-studio/services/promptVariableStore'
import type { PromptReviewAdoption } from '@/features/prompt-studio/services/promptReviewVersion'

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
  /** 会话列表：生成与优化各自独立，左侧会话栏按模式筛选 */
  const sessions = ref<StudioSession[]>([])
  /** 当前选中的会话 */
  const activeSessionId = ref<string | null>(null)
  const loaded = ref(false)
  const error = ref<string | null>(null)

  /** 保存队列：避免连续操作同时写同一个文件 */
  let saveSeq: Promise<void> = Promise.resolve()

  const activeProject = computed(() => projects.value.find(project => project.id === activeProjectId.value) ?? null)

  const activeVersion = computed(() => versions.value.find(version => version.id === activeVersionId.value) ?? null)

  const activeSession = computed(() => sessions.value.find(item => item.id === activeSessionId.value) ?? null)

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

  /** 串行落盘；普通操作记录错误，采用流程可等待结果并处理失败。 */
  function persist(): Promise<void> {
    // JSON 往返去掉 Vue 响应式 Proxy，否则 IPC 的结构化克隆会失败
    const payload = JSON.parse(
      JSON.stringify({
        projects: toRaw(projects.value),
        versions: toRaw(versions.value),
        runs: toRaw(runs.value),
        // 只有用户主动保存过规则才落盘，默认规则更新后能自动生效
        ...(rulesCustomized.value ? { rules: toRaw(rules.value), rulesVersion: RULES_VERSION } : {}),
        sessions: toRaw(sessions.value),
        activeSessionId: activeSessionId.value,
      }),
    ) as PromptStudioPayload
    const pending = saveSeq.then(async () => {
      await savePromptStudio(payload)
      error.value = null
    })
    saveSeq = pending.catch((reason: unknown) => {
      error.value = reason instanceof Error ? reason.message : '保存提示词数据失败'
    })
    return pending
  }

  /** 归一化生成阶段：旧会话的需求卡缺少契约字段时补默认值 */
  function normalizeStages(raw: unknown): GenerateStages {
    const base = createGenerateStages()
    if (!raw || typeof raw !== 'object') return base
    const record = raw as Partial<GenerateStages>
    const analysis = record.analysis
    const stages: GenerateStages = {
      report: typeof record.report === 'string' ? record.report : '',
      directives: Array.isArray(record.directives) ? record.directives : [],
      draft: typeof record.draft === 'string' ? record.draft : '',
      advice: Array.isArray(record.advice) ? record.advice : [],
      analysis: analysis?.card
        ? { ...analysis, card: { ...emptyRequirementCard(), ...analysis.card } }
        : null,
      awaitingAnswers: record.awaitingAnswers === true,
      status: { ...base.status, ...(record.status ?? {}) },
    }
    // 上次请求没回来就关掉了：running 落盘会把编辑器永久锁死
    clearRunningStageStatus(stages)
    return stages
  }

  /** 归一化一条会话：旧数据或字段缺失时补齐，避免 UI 拿到 undefined */
  function normalizeSession(raw: Partial<StudioSession> | null | undefined): StudioSession | null {
    if (!raw || typeof raw !== 'object') return null
    const now = Date.now()
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uuidv4(),
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : '新会话',
      mode: raw.mode === 'optimize' ? 'optimize' : 'generate',
      titleEdited: Boolean(raw.titleEdited),
      titleGenerated: Boolean(raw.titleGenerated),
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      stages: normalizeStages(raw.stages),
      draftContent: typeof raw.draftContent === 'string' ? raw.draftContent : '',
      draftTitle: typeof raw.draftTitle === 'string' ? raw.draftTitle : '',
      draftOrigin: raw.draftOrigin ?? 'manual',
      resultStage: raw.resultStage ?? 'report',
      completed: Boolean(raw.completed),
      projectId: raw.projectId ?? null,
      versionId: raw.versionId ?? null,
      ...(raw.optimize ? { optimize: raw.optimize } : {}),
      ...(raw.optimizeStage ? { optimizeStage: raw.optimizeStage } : {}),
      ...(raw.review
        ? { review: { ...raw.review, blockers: Array.isArray(raw.review.blockers) ? raw.review.blockers : [] } }
        : {}),
      ...(typeof raw.reviewedContent === 'string' ? { reviewedContent: raw.reviewedContent } : {}),
      reviewContext: raw.reviewContext ?? null,
      reviewRounds: restoreReviewRounds(Array.isArray(raw.reviewRounds) ? raw.reviewRounds : []),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    }
  }

  /** 首次进入时加载数据与可用文本模型 */
  async function load(): Promise<void> {
    if (loaded.value) return
    const payload = await loadPromptStudio()
    projects.value = payload.projects
    // 基线标记功能已下架：清掉旧数据里的残留字段，下次落盘即彻底消失
    for (const project of projects.value) {
      delete (project as unknown as Record<string, unknown>).baselineVersionId
    }
    versions.value = payload.versions
    runs.value = payload.runs
    // 旧版只有单条 session，迁移成一条生成会话
    const storedSessions = Array.isArray(payload.sessions)
      ? payload.sessions.map(item => normalizeSession(item))
      : []
    sessions.value = storedSessions.filter((item): item is StudioSession => Boolean(item))
    if (!sessions.value.length) {
      const legacy = normalizeSession(payload.session)
      if (legacy) sessions.value = [legacy]
    }
    activeSessionId.value =
      (payload.activeSessionId && sessions.value.some(item => item.id === payload.activeSessionId)
        ? payload.activeSessionId
        : null) ??
      sessions.value.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ??
      null
    // 只有带当前规则版本的才是有效自定义规则；
    // 旧数据里的 rules 是历史快照，直接丢弃，避免一直沿用过期默认规则
    const stored = payload.rules
    const customized = Boolean(stored) && payload.rulesVersion === RULES_VERSION
    // 回落默认前先归档：规则版本每次升级都会改口径，用户手改过的文本丢掉后没有找回路径
    if (stored && !customized && Object.keys(stored).length) {
      try {
        localStorage.setItem(
          'prompt-studio-rules-archive',
          JSON.stringify({ version: payload.rulesVersion ?? 0, savedAt: Date.now(), rules: stored }),
        )
      } catch {
        // 存储不可用时跳过归档，不能因为备份失败挡住启动
      }
    }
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
  function createProject(title: string, domain: PromptDomain, description?: string): PromptProject {
    const now = Date.now()
    const project: PromptProject = {
      id: uuidv4(),
      title: title.trim() || '未命名提示词',
      domain,
      description: description?.trim() || undefined,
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
  function updateProject(
    projectId: string,
    patch: Partial<Pick<PromptProject, 'title' | 'domain' | 'tags' | 'description'>>,
  ): void {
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
    // 变量填写值的本地暂存按项目键控，项目没了就不该留
    clearVariableValues(projectId)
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

  /** 标记 / 取消标记模板；模板可在广场里单独筛选 */
  function setTemplate(projectId: string, isTemplate: boolean): void {
    const project = projects.value.find(item => item.id === projectId)
    if (!project) return
    project.isTemplate = isTemplate
    project.updatedAt = Date.now()
    persist()
  }

  /** 整体替换项目标签（去空、去重） */
  function updateTags(projectId: string, tags: string[]): void {
    const project = projects.value.find(item => item.id === projectId)
    if (!project) return
    project.tags = [...new Set(tags.map(tag => tag.trim()).filter(Boolean))]
    project.updatedAt = Date.now()
    persist()
  }

  /** 收藏 / 取消收藏项目 */
  function toggleFavorite(projectId: string): void {
    const project = projects.value.find(item => item.id === projectId)
    if (!project) return
    project.favorite = !project.favorite
    project.updatedAt = Date.now()
    persist()
  }

  /** 复制项目及其全部版本，父版本关系同步重映射 */
  function cloneProject(projectId: string): PromptProject | null {
    const source = projects.value.find(item => item.id === projectId)
    if (!source) return null
    const now = Date.now()
    const project: PromptProject = {
      ...source,
      id: uuidv4(),
      title: `${source.title} 副本`,
      favorite: false,
      createdAt: now,
      updatedAt: now,
      tags: [...source.tags],
    }
    projects.value.unshift(project)

    const sourceVersions = versions.value
      .filter(version => version.projectId === projectId)
      .sort((a, b) => a.createdAt - b.createdAt)
    const idMap = new Map<string, string>()
    for (const version of sourceVersions) idMap.set(version.id, uuidv4())
    const cloned = sourceVersions.map((version, index) => ({
      ...version,
      id: idMap.get(version.id) ?? uuidv4(),
      projectId: project.id,
      parentId: version.parentId ? idMap.get(version.parentId) : undefined,
      createdAt: now + index,
    }))
    versions.value.push(...cloned)

    activeProjectId.value = project.id
    activeVersionId.value = cloned.at(-1)?.id ?? null
    persist()
    return project
  }

  /** 打包项目为可导出的资产；不传 id 时导出全部 */
  function buildAssetBundle(projectId?: string): PromptAssetBundle {
    const targets = projectId
      ? projects.value.filter(project => project.id === projectId)
      : projects.value
    return {
      version: 1,
      exportedAt: Date.now(),
      projects: targets.map(project => ({
        project,
        versions: versions.value
          .filter(version => version.projectId === project.id)
          .sort((a, b) => a.createdAt - b.createdAt),
      })),
    }
  }

  /** 导入资产包：全部换新 id 以避免覆盖本地数据，返回导入项目数 */
  function importAssetBundle(bundle: PromptAssetBundle): number {
    let count = 0
    for (const entry of bundle.projects) {
      const project = entry.project
      if (!project || typeof project.title !== 'string' || !Array.isArray(entry.versions)) continue
      const now = Date.now()
      const newProjectId = uuidv4()
      const idMap = new Map<string, string>()
      for (const version of entry.versions) idMap.set(version.id, uuidv4())
      projects.value.unshift({
        ...project,
        id: newProjectId,
        favorite: false,
        tags: Array.isArray(project.tags) ? [...project.tags] : [],
        createdAt: now,
        updatedAt: now,
      })
      versions.value.push(
        ...entry.versions.map((version, index) => ({
          ...version,
          id: idMap.get(version.id) ?? uuidv4(),
          projectId: newProjectId,
          parentId: version.parentId ? idMap.get(version.parentId) : undefined,
          createdAt: now + index,
        })),
      )
      count += 1
    }
    if (count) persist()
    return count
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

  /**
   * 按模块取会话，固定按新建时间倒序。
   * 不能按 updatedAt 排：会话一有写入就跳到顶部，切换时整列上移下移，视觉上非常跳。
   */
  function sessionsFor(mode: 'generate' | 'optimize'): StudioSession[] {
    return sessions.value
      .filter(item => item.mode === mode)
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  /** 新建空白会话；生成与优化各自独立 */
  function createSession(mode: 'generate' | 'optimize'): StudioSession {
    const now = Date.now()
    const session: StudioSession = {
      id: uuidv4(),
      title: '新会话',
      mode,
      messages: [],
      stages: createGenerateStages(),
      draftContent: '',
      draftTitle: '',
      draftOrigin: 'manual',
      resultStage: 'report',
      completed: false,
      projectId: null,
      versionId: null,
      createdAt: now,
      updatedAt: now,
      ...(mode === 'optimize' ? { optimize: { payload: null, feedback: '' } } : {}),
    }
    sessions.value.push(session)
    activeSessionId.value = session.id
    persist()
    return session
  }

  /** 保存会话快照；存在则原地更新，不存在则新增并选中 */
  function saveSession(next: StudioSession): void {
    const index = sessions.value.findIndex(item => item.id === next.id)
    const record: StudioSession = { ...next, updatedAt: Date.now() }
    if (index >= 0) sessions.value[index] = record
    else sessions.value.push(record)
    activeSessionId.value = record.id
    persist()
  }

  /** 将版本链和会话采用状态同次落盘；失败回退内存，允许直接重新采用。 */
  async function saveReviewAdoption(plan: PromptReviewAdoption, session: StudioSession): Promise<void> {
    const previous = {
      projects: projects.value, versions: versions.value, sessions: sessions.value,
      projectId: activeProjectId.value, versionId: activeVersionId.value, sessionId: activeSessionId.value,
    }
    projects.value = plan.projects
    versions.value = plan.versions
    sessions.value = sessions.value.map(item => item.id === session.id ? session : item)
    activeProjectId.value = plan.project.id
    activeVersionId.value = plan.version.id
    activeSessionId.value = session.id
    try {
      await persist()
    } catch (reason) {
      projects.value = previous.projects
      versions.value = previous.versions
      sessions.value = previous.sessions
      activeProjectId.value = previous.projectId
      activeVersionId.value = previous.versionId
      activeSessionId.value = previous.sessionId
      throw reason
    }
  }

  /** 重命名会话；之后不再自动用首条消息作标题 */
  function renameSession(sessionId: string, title: string): void {
    const session = sessions.value.find(item => item.id === sessionId)
    const name = title.trim()
    if (!session || !name) return
    session.title = name
    session.titleEdited = true
    session.updatedAt = Date.now()
    persist()
  }

  /** AI 自动命名：用户手动改过名则忽略，避免覆盖用户意图 */
  function applyAutoTitle(sessionId: string, title: string): void {
    const session = sessions.value.find(item => item.id === sessionId)
    const name = title.replace(/\s+/g, ' ').trim().slice(0, 20)
    if (!session || !name || session.titleEdited) return
    session.title = name
    session.titleGenerated = true
    session.updatedAt = Date.now()
    persist()
  }

  /** 删除会话；不自动补新会话，由工作台按需创建 */
  function deleteSession(sessionId: string): void {
    sessions.value = sessions.value.filter(item => item.id !== sessionId)
    if (activeSessionId.value === sessionId) activeSessionId.value = null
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
    setTemplate,
    updateTags,
    toggleFavorite,
    cloneProject,
    buildAssetBundle,
    importAssetBundle,
    rollbackTo,
    addRun,
    deleteRun,
    rules,
    updateRule,
    resetRules,
    saveRules,
    sessions,
    activeSessionId,
    activeSession,
    sessionsFor,
    createSession,
    saveSession,
    saveReviewAdoption,
    renameSession,
    applyAutoTitle,
    deleteSession,
  }
})
