/**
 * 绘图日志列表状态：筛选、分页与刷新。
 *
 * 索引文件只存摘要，刷新成本很低，页面可放心定时轮询（有 running 请求时体验更好）。
 */
import { computed, reactive, ref, watch } from 'vue'
import { imageRequestLogRepository } from '../services/imageRequestLog'
import type {
  ImageRequestLogQuery,
  ImageRequestLogSummary,
} from '../types'

export type LogTimeRange = 'all' | 'today' | '7d' | '30d'

export interface LogFilters {
  keyword: string
  status: string
  source: string
  apiSource: string
  range: LogTimeRange
}

const PAGE_SIZE = 50

/** 时间范围 → 起始时间戳 */
function rangeStart(range: LogTimeRange): number | undefined {
  if (range === 'all') return undefined
  if (range === 'today') {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return start.getTime()
  }
  const days = range === '7d' ? 7 : 30
  return Date.now() - days * 24 * 60 * 60 * 1000
}

export function useImageRequestLogs() {
  const filters = reactive<LogFilters>({
    keyword: '',
    status: '',
    source: '',
    apiSource: '',
    range: 'all',
  })

  const items = ref<ImageRequestLogSummary[]>([])
  const total = ref(0)
  const page = ref(1)
  const loading = ref(false)
  const error = ref('')
  let loadedAt = 0

  const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))

  const hasRunning = computed(() => items.value.some(item => item.status === 'running'))

  const buildQuery = (): ImageRequestLogQuery => ({
    keyword: filters.keyword.trim() || undefined,
    status: (filters.status || undefined) as ImageRequestLogQuery['status'],
    source: (filters.source || undefined) as ImageRequestLogQuery['source'],
    apiSource: filters.apiSource || undefined,
    from: rangeStart(filters.range),
    limit: PAGE_SIZE,
    offset: (page.value - 1) * PAGE_SIZE,
  })

  /** 拉取当前页；失败时保留上一页数据，避免表格闪空 */
  const load = async (): Promise<void> => {
    loading.value = true
    error.value = ''
    try {
      const result = await imageRequestLogRepository.list(buildQuery())
      // 删除/筛选后当前页可能越界，回退到最后一页
      if (result.total > 0 && result.items.length === 0 && page.value > 1) {
        page.value = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
        await load()
        return
      }
      items.value = result.items
      total.value = result.total
      loadedAt = Date.now()
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载日志失败'
    } finally {
      loading.value = false
    }
  }

  const resetAndLoad = () => {
    page.value = 1
    void load()
  }

  const goToPage = (next: number) => {
    page.value = Math.min(totalPages.value, Math.max(1, next))
    void load()
  }

  /** 自动刷新：有运行中请求时 3 秒，否则 15 秒；页面不可见时跳过 */
  const autoRefresh = () => {
    if (typeof document !== 'undefined' && document.hidden) return
    if (Date.now() - loadedAt < 1500) return
    void load()
  }

  const removeLog = async (id: string) => {
    await imageRequestLogRepository.remove(id)
    await load()
  }

  const clearLogs = async () => {
    await imageRequestLogRepository.clear()
    page.value = 1
    await load()
  }

  // 筛选变化（输入框做 250ms 防抖）
  let timer: ReturnType<typeof setTimeout> | null = null
  watch(filters, () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(resetAndLoad, 250)
  }, { deep: true })

  return {
    filters,
    items,
    total,
    page,
    pageSize: PAGE_SIZE,
    totalPages,
    loading,
    error,
    hasRunning,
    load,
    resetAndLoad,
    goToPage,
    autoRefresh,
    removeLog,
    clearLogs,
  }
}
