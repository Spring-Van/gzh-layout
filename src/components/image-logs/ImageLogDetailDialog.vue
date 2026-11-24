<!--
  绘图日志详情：按需读取单条记录，展示请求参数、真实 HTTP 往来与返回结果。
  敏感头（Authorization / api-key）与 base64 在写入时已脱敏，这里不再二次处理。
-->
<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <div class="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <!-- 头部 -->
        <div class="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="record"
                class="rounded-md px-2 py-0.5 text-[11px] font-medium"
                :class="STATUS_CLASSES[record.status]"
              >
                {{ STATUS_LABELS[record.status] }}
              </span>
              <h3 class="text-sm font-semibold text-text-primary">绘图请求详情</h3>
              <span v-if="record" class="text-[11px] text-text-muted">{{ formatTime(record.createdAt) }}</span>
            </div>
            <p v-if="record" class="mt-1 truncate text-xs text-text-muted">
              {{ SOURCE_LABELS[record.source] || record.source }} · {{ record.model.name }}
              <span v-if="record.projectName"> · {{ record.projectName }}</span>
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <button
              v-if="record"
              class="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-red-300 hover:text-red-500"
              @click="confirmDeleteVisible = true"
            >
              删除
            </button>
            <button
              class="rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
              title="关闭"
              @click="emit('close')"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <p v-if="loading" class="py-10 text-center text-xs text-text-muted">加载中…</p>
          <p v-else-if="loadError" class="py-10 text-center text-xs text-red-500">{{ loadError }}</p>
          <template v-else-if="record">
            <!-- 概览 -->
            <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
              <div
                v-for="item in overviewItems"
                :key="item.label"
                class="min-w-0 rounded-lg border border-border-subtle bg-input-bg px-3 py-2"
              >
                <p class="text-[11px] text-text-muted">{{ item.label }}</p>
                <p class="truncate text-xs text-text-primary" :title="item.value">{{ item.value }}</p>
              </div>
            </div>

            <!-- 错误 / 提示 -->
            <div
              v-if="record.error"
              class="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2"
            >
              <p class="text-[11px] font-medium text-red-500">错误信息</p>
              <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-text-primary">{{ record.error }}</p>
            </div>
            <div
              v-if="record.warning"
              class="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2"
            >
              <p class="text-[11px] font-medium text-amber-600 dark:text-amber-400">软提示</p>
              <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-text-primary">{{ record.warning }}</p>
            </div>

            <!-- 请求参数 -->
            <section class="mt-5">
              <h4 class="mb-2 text-xs font-semibold text-text-secondary">请求参数</h4>
              <div class="space-y-2">
                <div class="rounded-lg border border-border-subtle bg-input-bg px-3 py-2">
                  <p class="text-[11px] text-text-muted">提示词</p>
                  <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-text-primary">{{ record.request.prompt || '（无）' }}</p>
                </div>
                <p v-if="record.request.note" class="text-[11px] text-text-muted">{{ record.request.note }}</p>
                <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <div
                    v-for="item in requestItems"
                    :key="item.label"
                    class="min-w-0 rounded-lg border border-border-subtle bg-input-bg px-3 py-2"
                  >
                    <p class="text-[11px] text-text-muted">{{ item.label }}</p>
                    <p class="truncate text-xs text-text-primary" :title="item.value">{{ item.value }}</p>
                  </div>
                </div>

                <!-- 参考图 -->
                <div class="rounded-lg border border-border-subtle px-3 py-2">
                  <p class="text-[11px] text-text-muted">
                    参考图（{{ record.request.referenceImages.length }}）
                  </p>
                  <p v-if="record.request.referenceImages.length === 0" class="mt-1 text-xs text-text-muted">无</p>
                  <div v-else class="mt-2 flex flex-wrap gap-2">
                    <div
                      v-for="(ref, index) in record.request.referenceImages"
                      :key="index"
                      class="flex items-center gap-2 rounded-lg border border-border-subtle bg-input-bg px-2 py-1.5"
                    >
                      <img
                        v-if="isDisplayableImage(ref.preview)"
                        :src="ref.preview"
                        class="h-10 w-10 rounded object-cover"
                        alt=""
                      />
                      <div v-else class="flex h-10 w-10 items-center justify-center rounded bg-elevated text-[10px] text-text-muted">
                        {{ ref.kind }}
                      </div>
                      <div class="min-w-0 max-w-[240px]">
                        <p class="truncate text-[11px] text-text-secondary" :title="ref.preview">{{ ref.preview }}</p>
                        <p class="text-[10px] text-text-muted">{{ ref.kind }}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- HTTP 交互 -->
            <section class="mt-5">
              <div class="mb-2 flex items-center justify-between">
                <h4 class="text-xs font-semibold text-text-secondary">
                  HTTP 交互（{{ record.exchangeCount ?? record.exchanges.length }}）
                </h4>
                <span v-if="(record.exchangeCount ?? 0) > record.exchanges.length" class="text-[11px] text-text-muted">
                  仅保留前 {{ record.exchanges.length }} 次
                </span>
              </div>
              <p v-if="record.exchanges.length === 0" class="rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-xs text-text-muted">
                没有发出 HTTP 请求（参数校验 / 配置缺失导致提前失败）
              </p>
              <div v-else class="space-y-2">
                <div
                  v-for="exchange in record.exchanges"
                  :key="exchange.seq"
                  class="rounded-lg border border-border-subtle overflow-hidden"
                >
                  <div class="flex flex-wrap items-center gap-2 bg-elevated px-3 py-2">
                    <span class="rounded bg-input-bg px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                      #{{ exchange.seq }} {{ exchange.method }}
                    </span>
                    <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-text-secondary" :title="exchange.url">
                      {{ exchange.url }}
                    </span>
                    <span
                      v-if="exchange.status"
                      class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      :class="exchange.status >= 400 ? 'bg-red-500/10 text-red-500' : 'bg-teal-500/10 text-teal-600 dark:text-teal-400'"
                    >
                      {{ exchange.status }}
                    </span>
                    <span class="text-[10px] text-text-muted">{{ formatDuration(exchange.durationMs) }}</span>
                    <button
                      class="text-[10px] text-accent transition-colors hover:underline"
                      @click="copyCurl(exchange, exchange.seq)"
                    >
                      {{ copiedSeq === exchange.seq ? '已复制' : '复制 cURL' }}
                    </button>
                  </div>

                  <div class="space-y-2 px-3 py-2">
                    <p v-if="exchange.error" class="text-xs text-red-500">{{ exchange.error }}</p>
                    <ImageLogJsonBlock
                      v-if="exchange.requestBody !== undefined"
                      :value="exchange.requestBody"
                      label="请求体"
                    />
                    <p v-else class="text-[11px] text-text-muted">无请求体（GET）</p>
                    <ImageLogJsonBlock
                      v-if="exchange.responseBody !== undefined"
                      :value="exchange.responseBody"
                      label="响应体"
                    />
                  </div>
                </div>
              </div>
            </section>

            <!-- 返回结果 -->
            <section class="mt-5">
              <h4 class="mb-2 text-xs font-semibold text-text-secondary">返回结果</h4>
              <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
                <div
                  v-for="item in actualItems"
                  :key="item.label"
                  class="min-w-0 rounded-lg border border-border-subtle bg-input-bg px-3 py-2"
                >
                  <p class="text-[11px] text-text-muted">{{ item.label }}</p>
                  <p class="truncate text-xs text-text-primary" :title="item.value">{{ item.value }}</p>
                </div>
              </div>

              <div v-if="displayImages.length > 0" class="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
                <img
                  v-for="(url, index) in displayImages"
                  :key="index"
                  :src="url"
                  class="h-32 w-full rounded-lg border border-border-subtle object-cover"
                  alt="生成结果"
                />
              </div>
              <p
                v-else-if="resultPlaceholders.length > 0"
                class="mt-2 rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-[11px] text-text-muted"
              >
                {{ resultPlaceholders.join('；') }}（base64 不写入日志）
              </p>
            </section>

            <!-- 整条记录 -->
            <section class="mt-5">
              <h4 class="mb-2 text-xs font-semibold text-text-secondary">完整记录</h4>
              <ImageLogJsonBlock :value="record" label="日志 JSON" />
            </section>
          </template>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 删除确认：Electron 里原生 confirm 会导致窗口丢焦点，统一走组件 -->
  <ConfirmDialog
    v-model="confirmDeleteVisible"
    title="删除这条日志"
    content="删除后无法恢复，是否确认删除？"
    confirm-text="删除"
    z-index-class="z-[60]"
    @confirm="removeRecord"
  />
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import ImageLogJsonBlock from './ImageLogJsonBlock.vue'
import ConfirmDialog from '@/modules/comic/components/ConfirmDialog.vue'
import { imageRequestLogRepository } from '@/modules/image-log/services/imageRequestLog'
import {
  API_SOURCE_LABELS,
  SOURCE_LABELS,
  STATUS_CLASSES,
  STATUS_LABELS,
} from '@/modules/image-log/labels'
import type { ImageRequestExchange, ImageRequestLog } from '@/modules/image-log/types'

defineOptions({ name: 'ImageLogDetailDialog' })

const props = defineProps<{ logId: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'removed', id: string): void
}>()

const record = ref<ImageRequestLog | null>(null)
const loading = ref(false)
const loadError = ref('')
const copiedSeq = ref(0)
const confirmDeleteVisible = ref(false)

const load = async () => {
  loading.value = true
  loadError.value = ''
  try {
    record.value = await imageRequestLogRepository.get(props.logId)
    if (!record.value) loadError.value = '日志不存在或已被删除'
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
watch(() => props.logId, load)

const formatTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleString('zh-CN', { hour12: false })

const formatDuration = (ms?: number): string => {
  if (!ms || ms < 0) return '—'
  const seconds = ms / 1000
  return seconds < 60
    ? `${seconds.toFixed(1)}s`
    : `${Math.floor(seconds / 60)}m${Math.round(seconds % 60)}s`
}

const display = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '—'
  return String(value)
}

const isDisplayableImage = (url: string): boolean =>
  /^(https?:\/\/|app-image:\/\/|data:|blob:)/i.test(url)

const overviewItems = computed(() => {
  const log = record.value
  if (!log) return []
  return [
    { label: '来源', value: SOURCE_LABELS[log.source] || log.source },
    { label: '耗时', value: formatDuration(log.durationMs) },
    { label: '模型', value: log.model.name },
    { label: '模型标识', value: display(log.model.model) },
    { label: '接口源', value: API_SOURCE_LABELS[log.model.apiSource] || log.model.apiSource },
    { label: 'baseUrl', value: display(log.model.baseUrl) },
    { label: '任务 ID', value: display(log.taskId || log.actualParams?.taskId) },
    { label: '项目', value: display(log.projectName || log.projectId) },
  ]
})

const requestItems = computed(() => {
  const request = record.value?.request
  if (!request) return []
  return [
    { label: '尺寸', value: display(request.size?.label || request.aspectRatio) },
    { label: '比例', value: display(request.size?.ratio || request.aspectRatio) },
    { label: '分辨率', value: display(request.resolution) },
    { label: '质量', value: display(request.quality) },
  ]
})

const actualItems = computed(() => {
  const actual = record.value?.actualParams
  if (!actual) return []
  return [
    { label: '实际尺寸', value: display(actual.size) },
    { label: '实际质量', value: display(actual.quality) },
    { label: '输出格式', value: display(actual.outputFormat) },
    { label: '任务状态', value: display(actual.status) },
    { label: '成图数量', value: display(actual.imageCount) },
    { label: '文件名', value: display(actual.fileName) },
  ]
})

/** 可展示的成图地址（data URL 在落盘时已替换成占位文字） */
const displayImages = computed(() =>
  (record.value?.imageUrls ?? []).filter(url => isDisplayableImage(url))
)

const resultPlaceholders = computed(() =>
  (record.value?.imageUrls ?? []).filter(url => !isDisplayableImage(url))
)

const toCurl = (exchange: ImageRequestExchange): string => {
  const headers = Object.entries(exchange.requestHeaders ?? {})
    .map(([key, value]) => `-H '${key}: ${value}'`)
    .join(' \\\n  ')
  const body = exchange.requestBody === undefined
    ? ''
    : ` \\\n  -d '${JSON.stringify(exchange.requestBody).replace(/'/g, `'\\''`)}'`
  return `curl -X ${exchange.method} '${exchange.url}'${headers ? ` \\\n  ${headers}` : ''}${body}`
}

const copyCurl = async (exchange: ImageRequestExchange, seq: number) => {
  try {
    await navigator.clipboard.writeText(toCurl(exchange))
    copiedSeq.value = seq
    setTimeout(() => { copiedSeq.value = 0 }, 1500)
  } catch {
    copiedSeq.value = 0
  }
}

const removeRecord = async () => {
  if (!record.value) return
  await imageRequestLogRepository.remove(record.value.id)
  emit('removed', record.value.id)
  emit('close')
}
</script>
