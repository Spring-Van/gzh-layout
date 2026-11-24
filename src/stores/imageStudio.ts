/**
 * 生图工作台 Store
 * 管理生图状态、历史记录、画夹分类
 * 数据持久化到 localStorage
 */
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { comicDb } from '@/api/comic'
import { imageGenerationService } from '@/modules/comic/services/imageGenerationService'
import type { ImageActualParams, ModelConfig } from '@/modules/comic/types'
import { resolveSize } from '@/shared/image/sizeMath'
import type { ResolvedSize, SizeMode } from '@/shared/image/sizeMath'

/** 生成的图片记录 */
export interface GeneratedImage {
  id: string
  url: string
  prompt: string
  /** 生成时使用的参考图（data URL 列表） */
  referenceImages?: string[]
  modelId: string
  modelName: string
  aspectRatio: string
  /** 请求时填写的分辨率（旧记录没有这一项） */
  resolution?: string
  /** 请求时确定的尺寸（比例/预设/自定义宽高规整后的快照） */
  requestedSize?: ResolvedSize
  quality: string
  categoryIds: string[]
  /** 是否已收藏（卡片上的星标） */
  favorited?: boolean
  createdAt: number
  /** 生图任务 id（异步接口才有） */
  taskId?: string
  /** 本次请求总耗时（毫秒） */
  durationMs?: number
  /** 接口实际生效的参数（尺寸、质量、改写后的提示词等） */
  actualParams?: ImageActualParams
  /** 接口原始响应（已脱敏，旧记录没有这一项） */
  rawResponse?: unknown
}

/** 生图任务状态 */
export type GenerationTaskStatus = 'queued' | 'running' | 'success' | 'failed' | 'cancelled'

/** 一个生图任务：一条提示词对应一个任务，参数在入队时冻结 */
export interface GenerationTask {
  id: string
  prompt: string
  modelId: string
  modelName: string
  referenceImages?: string[]
  aspectRatio: string
  resolution: string
  /** 入队时的尺寸快照，后续改界面参数不影响已排队任务 */
  requestedSize?: ResolvedSize
  quality: string
  status: GenerationTaskStatus
  progress: number
  progressStatus: string
  error?: string
  /** 异步接口创建出的任务 id */
  taskId?: string
  createdAt: number
  startedAt?: number
  finishedAt?: number
  durationMs?: number
  /** 该任务产出的历史图片 id（成功时才有） */
  imageIds: string[]
  actualParams?: ImageActualParams
  rawResponse?: unknown
}

/** 画夹分类 */
export interface GalleryCategory {
  id: string
  name: string
  createdAt: number
}

/** 常用提示词分类 */
export interface PromptCategory {
  id: string
  name: string
  createdAt: number
}

/** 常用提示词模板 */
export interface PromptTemplate {
  id: string
  title: string
  content: string
  categoryId: string
  createdAt: number
  updatedAt: number
}

const STORAGE_KEY_HISTORY = 'image-studio-history'
const STORAGE_KEY_CLEAR_AFTER_SUBMIT = 'image-studio-clear-after-submit'
const STORAGE_KEY_CATEGORIES = 'image-studio-categories'
const STORAGE_KEY_PROMPT_TEMPLATES = 'image-studio-prompt-templates'
const STORAGE_KEY_PROMPT_CATEGORIES = 'image-studio-prompt-categories'

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function saveToStorage<T>(key: string, data: T) {
  localStorage.setItem(key, JSON.stringify(data))
}

export const useImageStudioStore = defineStore('imageStudio', () => {
  // ===== 生图参数 =====
  const selectedModelId = ref<string>('')
  const prompt = ref('')
  /** 聚焦提示词输入框的信号：卡片「编辑」把提示词回填后自增，输入区监听后聚焦 */
  const focusPromptSignal = ref(0)
  const aspectRatio = ref('')
  const resolution = ref('')
  const quality = ref('')
  /** 尺寸模式：自动 / 按比例（预设 + 比例）/ 自定义宽高 */
  const sizeMode = ref<SizeMode>('ratio')
  /** 自定义宽高（输入时不规整，提交时由 resolveSize 兜底） */
  const customWidth = ref(1440)
  const customHeight = ref(2160)
  /** 参考图列表（data URL，便于预览与直接传入生图接口） */
  const referenceImages = ref<string[]>([])
  /** 提交后是否清空输入区（提示词 + 参考图），默认开启 */
  const clearAfterSubmit = ref(loadFromStorage<boolean>(STORAGE_KEY_CLEAR_AFTER_SUBMIT, true))

  // ===== 生图状态 =====
  const tasks = ref<GenerationTask[]>([])
  const abortControllers = new Map<string, AbortController>()
  const currentImages = ref<GeneratedImage[]>([])
  const selectedImageIndex = ref(0)
  /** 最近一次生成成功的软提示（如兼容模式下参考图是否被网关识别），只提示、不阻断 */
  const warning = ref('')

  // ===== 历史记录 =====
  const history = ref<GeneratedImage[]>([])
  let historyLoadPromise: Promise<void> | null = null
  let historySavePromise = Promise.resolve()
  let historyRevision = 0
  let persistTimer: ReturnType<typeof setTimeout> | null = null

  // ===== 画夹分类 =====
  const categories = ref<GalleryCategory[]>(
    loadFromStorage<GalleryCategory[]>(STORAGE_KEY_CATEGORIES, [
      { id: 'default', name: '默认', createdAt: Date.now() }
    ])
  )

  // ===== 模型列表 =====
  const imageModels = ref<ModelConfig[]>([])

  const currentModel = computed(() =>
    imageModels.value.find(m => m.id === selectedModelId.value)
  )

  /** 当前参数下即将发送的尺寸（弹窗与详情页共用同一套计算） */
  const requestedSize = computed<ResolvedSize>(() =>
    resolveSize({
      mode: sizeMode.value,
      preset: resolution.value,
      ratio: aspectRatio.value,
      customWidth: customWidth.value,
      customHeight: customHeight.value,
    })
  )

  /** 正在运行的任务 */
  const runningTasks = computed(() =>
    tasks.value.filter(t => t.status === 'running')
  )

  /** 排队中的任务 */
  const queuedTasks = computed(() =>
    tasks.value.filter(t => t.status === 'queued')
  )

  /** 有排队或运行中的任务即视为「生成中」 */
  const isGenerating = computed(() =>
    tasks.value.some(t => t.status === 'running' || t.status === 'queued')
  )

  /** 当前活跃任务：优先运行中的第一个，其次排队中的第一个 */
  const activeTask = computed(() =>
    runningTasks.value[0] ?? queuedTasks.value[0] ?? null
  )

  /** 活跃任务进度（0–100） */
  const progress = computed(() => activeTask.value?.progress ?? 0)

  /** 活跃任务状态文案 */
  const progressStatus = computed(() => activeTask.value?.progressStatus ?? '')

  /** 排队中的任务数 */
  const queuedCount = computed(() => queuedTasks.value.length)

  /** 已结束（成功/失败/取消）的任务数 */
  const finishedCount = computed(() =>
    tasks.value.filter(t => t.status !== 'running' && t.status !== 'queued').length
  )

  const currentImage = computed(() =>
    currentImages.value[selectedImageIndex.value] || null
  )

  /** 最近的历史记录（用于工作台展示） */
  const recentHistory = computed(() =>
    [...history.value].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8)
  )

  /** 加载图片模型列表 */
  const loadModels = async () => {
    const all = await comicDb.getAllModelConfigs()
    imageModels.value = all
      .filter(m => m.category === 'image')
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    // 默认选中第一个
    if (!selectedModelId.value && imageModels.value.length > 0) {
      selectedModelId.value = imageModels.value[0].id
    }
  }

  /** 持久化历史记录 */
  const loadHistory = async () => {
    if (historyLoadPromise) return historyLoadPromise

    historyLoadPromise = (async () => {
      const diskHistory = await window.electronAPI.imageHistory.load()
      const legacyHistory = loadFromStorage<GeneratedImage[]>(STORAGE_KEY_HISTORY, [])
      if (diskHistory.length === 0 && legacyHistory.length > 0) {
        history.value = await window.electronAPI.imageHistory.save(legacyHistory)
      } else {
        history.value = diskHistory
      }
      localStorage.removeItem(STORAGE_KEY_HISTORY)
    })().catch(error => {
      historyLoadPromise = null
      throw error
    })

    return historyLoadPromise
  }

  const persistHistory = async () => {
    const revision = ++historyRevision
    // history.value 是 Vue 响应式 Proxy，structuredClone 无法克隆 Proxy，
    // 这里用 JSON 深拷贝得到纯数据快照（数据本身均为可序列化的字符串/数字/数组）
    const snapshot = JSON.parse(JSON.stringify(history.value)) as GeneratedImage[]
    let saved: GeneratedImage[] = []
    historySavePromise = historySavePromise.then(async () => {
      saved = await window.electronAPI.imageHistory.save(snapshot)
      if (revision === historyRevision) history.value = saved
    })
    await historySavePromise
    return saved
  }

  /**
   * 合并并发任务的写盘：每个任务完成都会追加历史，立刻全量重写会把磁盘打满。
   * 400ms 内的多次完成只落一次，仍走 `persistHistory` 的 revision 串行链。
   */
  const schedulePersistHistory = () => {
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      void persistHistory()
    }, 400)
  }

  /** 持久化分类 */
  const persistCategories = () => {
    saveToStorage(STORAGE_KEY_CATEGORIES, categories.value)
  }

  // ===== 任务队列（并发生成） =====

  /** 调度：排队任务全部立即拉起，提交即生成（不再受并发数限制） */
  const pump = () => {
    while (true) {
      const next = tasks.value.find(t => t.status === 'queued')
      if (!next) return
      // runTask 在第一个 await 之前就把状态置为 running，循环不会重复拉起同一任务
      void runTask(next)
    }
  }

  /** 执行单个任务：参数来自入队时的快照，进度/取消/原始响应都记在任务上 */
  const runTask = async (task: GenerationTask) => {
    const model = imageModels.value.find(m => m.id === task.modelId)
    if (!model) {
      task.status = 'failed'
      task.error = '模型不存在或已被删除'
      task.progressStatus = '失败'
      task.finishedAt = Date.now()
      pump()
      return
    }

    const controller = new AbortController()
    abortControllers.set(task.id, controller)
    task.status = 'running'
    task.startedAt = Date.now()
    task.progress = 0
    task.progressStatus = '准备中'

    try {
      const result = await imageGenerationService.generateWithModel(
        model,
        task.prompt,
        task.referenceImages ?? [],
        task.aspectRatio,
        task.resolution,
        task.quality,
        (p, s) => {
          task.progress = p
          task.progressStatus = s
        },
        (taskId) => {
          task.taskId = taskId
        },
        controller.signal,
        task.requestedSize,
        { source: 'image-studio' }
      )

      task.taskId ||= result.taskId
      task.durationMs = result.durationMs
      task.actualParams = result.actualParams
      task.rawResponse = result.rawResponse

      if (controller.signal.aborted) {
        task.status = 'cancelled'
        task.error = '已取消'
        task.progressStatus = '已取消'
        return
      }

      // 结果可能是多张（grsai 一次回多图），也可能只有一个 imageUrl（duomi 异步任务只回一张）
      const urls = result.imageUrls?.length
        ? result.imageUrls
        : result.imageUrl
          ? [result.imageUrl]
          : []

      if (!result.success || urls.length === 0) {
        task.status = 'failed'
        task.error = result.error || '生成失败'
        task.progressStatus = '失败'
        return
      }

      const createdAt = Date.now()
      const images: GeneratedImage[] = urls.map(url => ({
        id: uuidv4(),
        url,
        prompt: task.prompt,
        referenceImages: task.referenceImages,
        modelId: task.modelId,
        modelName: task.modelName,
        aspectRatio: task.aspectRatio,
        resolution: task.resolution,
        requestedSize: task.requestedSize,
        quality: task.quality,
        categoryIds: ['default'],
        createdAt,
        taskId: task.taskId,
        durationMs: result.durationMs,
        actualParams: result.actualParams,
        rawResponse: result.rawResponse
      }))

      task.status = 'success'
      task.progress = 100
      task.progressStatus = '已完成'
      task.imageIds = images.map(image => image.id)

      // 增量追加：并发任务各追加各的，不再整表替换
      history.value = [...images, ...history.value]
      schedulePersistHistory()

      // 成功任务已经转成历史图片卡片，直接从任务列表移除，避免残留一张「已完成」占位卡
      tasks.value = tasks.value.filter(t => t.id !== task.id)

      // 最新完成的批次直接进预览；用户点历史图时仍会覆盖它
      currentImages.value = images
      selectedImageIndex.value = 0
      if (result.warning) warning.value = result.warning
    } catch (error) {
      if (controller.signal.aborted) {
        task.status = 'cancelled'
        task.error = '已取消'
        task.progressStatus = '已取消'
      } else {
        task.status = 'failed'
        task.error = error instanceof Error ? error.message : '生成失败'
        task.progressStatus = '失败'
      }
    } finally {
      task.finishedAt = Date.now()
      abortControllers.delete(task.id)
      pump()
    }
  }

  /**
   * 入队一条生图任务：一次提交只生成一张图，参数在入队时冻结
   * @param prompt - 提示词正文
   * @returns 新建的任务
   */
  const enqueuePrompt = (prompt: string): GenerationTask => {
    const model = currentModel.value
    if (!model) throw new Error('请先在系统设置中配置图片模型')
    if (!model.apiKey) throw new Error('请先在系统设置中配置模型的 API Key')

    const text = prompt.trim()
    if (!text) throw new Error('请输入提示词')

    const task: GenerationTask = {
      id: uuidv4(),
      prompt: text,
      modelId: model.id,
      modelName: model.name,
      referenceImages: referenceImages.value.length > 0 ? [...referenceImages.value] : undefined,
      aspectRatio: aspectRatio.value,
      resolution: resolution.value,
      requestedSize: { ...requestedSize.value },
      quality: quality.value,
      status: 'queued',
      progress: 0,
      progressStatus: '排队中',
      createdAt: Date.now(),
      imageIds: [],
    }

    tasks.value.push(task)
    // 直接开跑：提交即生成，不经过排队调度
    void runTask(task)
    return task
  }

  /** 取消单个任务：排队中直接出队，运行中走 AbortController */
  const cancelTask = (taskId: string) => {
    const task = tasks.value.find(t => t.id === taskId)
    if (!task) return
    if (task.status === 'queued') {
      task.status = 'cancelled'
      task.error = '已取消'
      task.progressStatus = '已取消'
      task.finishedAt = Date.now()
      return
    }
    if (task.status === 'running') {
      abortControllers.get(taskId)?.abort()
    }
  }

  /** 取消全部未完成任务 */
  const cancelAll = () => {
    tasks.value
      .filter(t => t.status === 'queued' || t.status === 'running')
      .forEach(t => cancelTask(t.id))
  }

  /** 失败/取消的任务重新排队 */
  const retryTask = (taskId: string) => {
    const task = tasks.value.find(t => t.id === taskId)
    if (!task || task.status === 'running' || task.status === 'queued') return
    task.status = 'queued'
    task.progress = 0
    task.progressStatus = '排队中'
    task.error = undefined
    task.rawResponse = undefined
    task.actualParams = undefined
    task.taskId = undefined
    task.imageIds = []
    task.startedAt = undefined
    task.finishedAt = undefined
    task.durationMs = undefined
    pump()
  }

  /** 清空已结束任务（不动历史图片） */
  const clearFinishedTasks = () => {
    tasks.value = tasks.value.filter(t => t.status === 'running' || t.status === 'queued')
  }

  /** 选中某个任务的产出图片 */
  const selectTaskImages = (task: GenerationTask) => {
    if (task.imageIds.length === 0) return
    const images = history.value.filter(image => task.imageIds.includes(image.id))
    if (images.length === 0) return
    currentImages.value = images
    selectedImageIndex.value = 0
  }

  /** 切换提交后是否清空输入区，并记忆到本地 */
  const setClearAfterSubmit = (value: boolean) => {
    clearAfterSubmit.value = value
    saveToStorage(STORAGE_KEY_CLEAR_AFTER_SUBMIT, value)
  }

  /** 选中某张历史图片 */
  const selectFromHistory = (image: GeneratedImage) => {
    currentImages.value = [image]
    selectedImageIndex.value = 0
  }

  /** 选中最近生成的一张图片（用于进入工作台时默认展示） */
  const selectLatest = () => {
    if (history.value.length === 0) return
    const latest = [...history.value].sort((a, b) => b.createdAt - a.createdAt)[0]
    currentImages.value = [latest]
    selectedImageIndex.value = 0
  }

  /** 添加参考图（data URL） */
  const addReferenceImage = (dataUrl: string) => {
    referenceImages.value.push(dataUrl)
  }

  /** 复用某张图片的提示词、参考图及参数 */
  const reuseImage = (image: GeneratedImage) => {
    prompt.value = image.prompt
    referenceImages.value = image.referenceImages ? [...image.referenceImages] : []
    if (image.modelId && imageModels.value.some(m => m.id === image.modelId)) {
      selectedModelId.value = image.modelId
    }
    if (image.aspectRatio) aspectRatio.value = image.aspectRatio
    if (image.resolution) resolution.value = image.resolution
    if (image.quality) quality.value = image.quality
  }

  /** 只把提示词回填到输入框（卡片「编辑」用），不覆盖参考图与参数 */
  const editPromptOf = (image: GeneratedImage) => {
    prompt.value = image.prompt
    focusPromptSignal.value += 1
  }

  /** 将指定图片作为参考图加入参考图列表 */
  const useAsReference = (image: GeneratedImage) => {
    if (!referenceImages.value.includes(image.url)) {
      referenceImages.value.push(image.url)
    }
  }

  /** 移除指定参考图 */
  const removeReferenceImage = (index: number) => {
    referenceImages.value.splice(index, 1)
  }

  /** 清空参考图 */
  const clearReferenceImages = () => {
    referenceImages.value = []
  }

  // ===== 画夹分类管理 =====

  const addCategory = (name: string) => {
    const cat: GalleryCategory = {
      id: uuidv4(),
      name,
      createdAt: Date.now()
    }
    categories.value.push(cat)
    persistCategories()
    return cat
  }

  const renameCategory = (id: string, name: string) => {
    const cat = categories.value.find(c => c.id === id)
    if (cat) {
      cat.name = name
      persistCategories()
    }
  }

  const deleteCategory = (id: string) => {
    categories.value = categories.value.filter(c => c.id !== id)
    // 从图片中移除该分类
    history.value = history.value.map(img => ({
      ...img,
      categoryIds: img.categoryIds.filter(cid => cid !== id)
    }))
    persistCategories()
    void persistHistory()
  }

  const toggleImageCategory = (imageId: string, categoryId: string) => {
    // 同步修改 history 中的对应图片
    history.value = history.value.map(img => {
      if (img.id !== imageId) return img
      const has = img.categoryIds.includes(categoryId)
      return {
        ...img,
        categoryIds: has
          ? img.categoryIds.filter(cid => cid !== categoryId)
          : [...img.categoryIds, categoryId]
      }
    })
    // 同步修改 currentImages 中的对应图片
    currentImages.value = currentImages.value.map(img => {
      if (img.id !== imageId) return img
      const has = img.categoryIds.includes(categoryId)
      return {
        ...img,
        categoryIds: has
          ? img.categoryIds.filter(cid => cid !== categoryId)
          : [...img.categoryIds, categoryId]
      }
    })
    void persistHistory()
  }

  /** 切换收藏状态（卡片星标），同步 currentImages */
  const toggleImageFavorite = (imageId: string) => {
    history.value = history.value.map(img =>
      img.id === imageId ? { ...img, favorited: !img.favorited } : img
    )
    currentImages.value = currentImages.value.map(img =>
      img.id === imageId ? { ...img, favorited: !img.favorited } : img
    )
    void persistHistory()
  }

  const deleteImage = (imageId: string) => {
    history.value = history.value.filter(i => i.id !== imageId)
    currentImages.value = currentImages.value.filter(i => i.id !== imageId)
    if (selectedImageIndex.value >= currentImages.value.length) {
      selectedImageIndex.value = Math.max(0, currentImages.value.length - 1)
    }
    void persistHistory()
  }

  const clearHistory = () => {
    history.value = []
    void persistHistory()
  }

  /** 格式化相对时间 */
  const formatRelativeTime = (timestamp: number): string => {
    const diff = Date.now() - timestamp
    const minutes = Math.floor(diff / 60000)
    const hours = Math.floor(diff / 3600000)
    const days = Math.floor(diff / 86400000)
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return `${minutes}分钟前`
    if (hours < 24) return `${hours}小时前`
    if (days < 30) return `${days}天前`
    return new Date(timestamp).toLocaleDateString('zh-CN')
  }

  // ===== 常用提示词 =====

  const promptCategories = ref<PromptCategory[]>(
    loadFromStorage<PromptCategory[]>(STORAGE_KEY_PROMPT_CATEGORIES, [
      { id: 'default', name: '默认', createdAt: Date.now() }
    ])
  )

  const promptTemplates = ref<PromptTemplate[]>(
    loadFromStorage<PromptTemplate[]>(STORAGE_KEY_PROMPT_TEMPLATES, [])
  )

  /** 按分类筛选的提示词列表 */
  const filteredPromptTemplates = computed(() => {
    // 不缓存，由调用方传 categoryId 过滤
    return promptTemplates.value
  })

  /** 持久化提示词模板 */
  const persistPromptTemplates = () => {
    saveToStorage(STORAGE_KEY_PROMPT_TEMPLATES, promptTemplates.value)
  }

  /** 持久化提示词分类 */
  const persistPromptCategories = () => {
    saveToStorage(STORAGE_KEY_PROMPT_CATEGORIES, promptCategories.value)
  }

  /** 添加提示词分类 */
  const addPromptCategory = (name: string): PromptCategory => {
    const cat: PromptCategory = {
      id: uuidv4(),
      name,
      createdAt: Date.now()
    }
    promptCategories.value.push(cat)
    persistPromptCategories()
    return cat
  }

  /** 重命名提示词分类 */
  const renamePromptCategory = (id: string, name: string) => {
    promptCategories.value = promptCategories.value.map(c =>
      c.id === id ? { ...c, name } : c
    )
    persistPromptCategories()
  }

  /** 删除提示词分类，其下模板归到默认分类 */
  const deletePromptCategory = (id: string) => {
    if (id === 'default') return
    promptCategories.value = promptCategories.value.filter(c => c.id !== id)
    promptTemplates.value = promptTemplates.value.map(t =>
      t.categoryId === id ? { ...t, categoryId: 'default' } : t
    )
    persistPromptCategories()
    persistPromptTemplates()
  }

  /** 保存提示词为常用模板 */
  const savePromptTemplate = (title: string, content: string, categoryId = 'default'): PromptTemplate => {
    const tpl: PromptTemplate = {
      id: uuidv4(),
      title: title.trim() || content.slice(0, 20),
      content,
      categoryId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    promptTemplates.value = [tpl, ...promptTemplates.value]
    persistPromptTemplates()
    return tpl
  }

  /** 更新提示词模板 */
  const updatePromptTemplate = (id: string, data: Partial<Pick<PromptTemplate, 'title' | 'content' | 'categoryId'>>) => {
    promptTemplates.value = promptTemplates.value.map(t =>
      t.id === id ? { ...t, ...data, updatedAt: Date.now() } : t
    )
    persistPromptTemplates()
  }

  /** 删除提示词模板 */
  const deletePromptTemplate = (id: string) => {
    promptTemplates.value = promptTemplates.value.filter(t => t.id !== id)
    persistPromptTemplates()
  }

  /** 使用某个提示词模板（覆盖填入提示词框） */
  const usePromptTemplate = (template: PromptTemplate) => {
    prompt.value = template.content
  }

  return {
    // 生图参数
    selectedModelId,
    prompt,
    focusPromptSignal,
    aspectRatio,
    resolution,
    quality,
    sizeMode,
    customWidth,
    customHeight,
    requestedSize,
    referenceImages,
    clearAfterSubmit,
    // 生图状态
    tasks,
    isGenerating,
    progress,
    progressStatus,
    activeTask,
    runningTasks,
    queuedTasks,
    queuedCount,
    finishedCount,
    currentImages,
    selectedImageIndex,
    warning,
    // 历史与分类
    history,
    categories,
    imageModels,
    // 常用提示词
    promptCategories,
    promptTemplates,
    filteredPromptTemplates,
    // 计算属性
    currentModel,
    currentImage,
    recentHistory,
    // 方法
    loadModels,
    loadHistory,
    enqueuePrompt,
    cancelTask,
    cancelAll,
    retryTask,
    clearFinishedTasks,
    selectTaskImages,
    selectFromHistory,
    selectLatest,
    addReferenceImage,
    removeReferenceImage,
    clearReferenceImages,
    setClearAfterSubmit,
    reuseImage,
    editPromptOf,
    useAsReference,
    addCategory,
    renameCategory,
    deleteCategory,
    toggleImageCategory,
    toggleImageFavorite,
    deleteImage,
    clearHistory,
    formatRelativeTime,
    // 常用提示词方法
    addPromptCategory,
    renamePromptCategory,
    deletePromptCategory,
    savePromptTemplate,
    updatePromptTemplate,
    deletePromptTemplate,
    usePromptTemplate
  }
})
