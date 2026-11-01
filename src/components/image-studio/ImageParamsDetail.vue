<template>
  <div class="space-y-4">
    <!-- 请求参数 vs 接口实际：不一致的项高亮 -->
    <div>
      <div class="flex items-center justify-between mb-1.5">
        <h4 class="text-xs font-semibold text-text-secondary">
          请求参数 vs 接口实际
        </h4>
        <span v-if="hasDiff" class="text-[10px] text-amber-400">存在差异</span>
      </div>
      <div class="rounded-lg border border-border-subtle overflow-hidden">
        <div class="grid grid-cols-[68px_1fr_1fr] gap-2 px-3 py-1.5 bg-elevated text-[11px] text-text-muted">
          <span>参数</span>
          <span>请求</span>
          <span>实际</span>
        </div>
        <div
          v-for="row in compareRows"
          :key="row.label"
          class="grid grid-cols-[68px_1fr_1fr] gap-2 px-3 py-2 border-t border-border-subtle text-xs"
        >
          <span class="text-text-muted">{{ row.label }}</span>
          <span class="text-text-primary truncate" :title="row.requested">{{ row.requested }}</span>
          <span
            class="truncate"
            :class="row.diff ? 'text-amber-400' : row.actual === '未回传' ? 'text-text-muted' : 'text-text-primary'"
            :title="row.actual"
          >
            {{ row.actual }}
            <span v-if="row.diff" class="ml-1 text-[10px]">有差异</span>
          </span>
        </div>
      </div>
      <p v-if="sizeNote" class="mt-1 text-[11px] leading-4 text-text-muted">{{ sizeNote }}</p>
    </div>

    <!-- 基础信息 -->
    <div>
      <h4 class="text-xs font-semibold text-text-secondary mb-1.5">基础信息</h4>
      <div class="grid grid-cols-2 gap-2">
        <div
          v-for="item in baseItems"
          :key="item.label"
          class="bg-input-bg border border-border-subtle rounded-lg px-3 py-2 min-w-0"
        >
          <p class="text-[11px] text-text-muted mb-0.5">{{ item.label }}</p>
          <p class="text-xs text-text-primary truncate" :title="item.value">{{ item.value }}</p>
        </div>
      </div>
    </div>

    <!-- 模型改写后的提示词 -->
    <div
      v-if="image.actualParams?.revisedPrompt"
      class="bg-input-bg border border-border-subtle rounded-lg p-3"
    >
      <p class="text-[11px] text-text-muted mb-1">模型改写后的提示词</p>
      <p class="text-xs text-text-primary leading-relaxed whitespace-pre-wrap break-words">
        {{ image.actualParams.revisedPrompt }}
      </p>
    </div>

    <!-- 原始响应 -->
    <div>
      <div class="flex items-center justify-between mb-1.5">
        <h4 class="text-xs font-semibold text-text-secondary">API 原始响应</h4>
        <button
          v-if="rawText"
          class="text-xs text-accent hover:underline transition-colors"
          @click="copyRaw"
        >
          {{ copied ? '已复制' : '复制' }}
        </button>
      </div>
      <div v-if="rawText" class="rounded-lg border border-border-subtle overflow-hidden">
        <button
          class="w-full flex items-center justify-between px-3 py-2 text-xs text-text-secondary hover:bg-elevated transition-colors"
          @click="rawExpanded = !rawExpanded"
        >
          <span>{{ rawExpanded ? '收起' : '展开' }}原始 JSON</span>
          <svg
            class="w-3.5 h-3.5 transition-transform"
            :class="rawExpanded ? 'rotate-180' : ''"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <pre
          v-if="rawExpanded"
          class="custom-scrollbar max-h-56 overflow-auto bg-input-bg px-3 py-2 text-[11px] leading-5 text-text-secondary whitespace-pre-wrap break-words"
        >{{ rawText }}</pre>
      </div>
      <p v-else class="text-xs text-text-muted bg-input-bg border border-border-subtle rounded-lg px-3 py-2">
        该记录没有原始响应（旧版本生成，或请求在返回前已中断）
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GeneratedImage } from '@/stores/imageStudio'

defineOptions({ name: 'ImageParamsDetail' })

const props = defineProps<{ image: GeneratedImage }>()

const rawExpanded = ref(false)
const copied = ref(false)

const display = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '—'
  return String(value)
}

const formatTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleString('zh-CN')

const formatDuration = (ms?: number): string => {
  if (!ms) return '—'
  const seconds = ms / 1000
  return seconds < 60 ? `${seconds.toFixed(1)}s` : `${Math.floor(seconds / 60)}m${Math.round(seconds % 60)}s`
}

/** 请求尺寸文案；旧记录没有 requestedSize 时退化为比例 + 分辨率 */
const requestedSizeLabel = computed(() => {
  const size = props.image.requestedSize
  if (size) return size.label
  const ratio = props.image.aspectRatio || '—'
  return props.image.resolution ? `${ratio} · ${props.image.resolution}` : ratio
})

/** 请求像素串，用于和实际尺寸比较 */
const requestedPixelLabel = computed(() => {
  const size = props.image.requestedSize
  if (!size || !size.width || !size.height) return ''
  return `${size.width}x${size.height}`
})

const actualSizeLabel = computed(() => display(props.image.actualParams?.size))

/** 请求尺寸与接口实际尺寸是否不同 */
const sizeDiff = computed(() => {
  const actual = props.image.actualParams?.size
  if (!actual) return false
  const requested = requestedPixelLabel.value
  if (!requested) return false
  return normalizeSize(actual) !== normalizeSize(requested)
})

const qualityDiff = computed(() => {
  const actual = props.image.actualParams?.quality
  if (!actual) return false
  return actual !== props.image.quality
})

const compareRows = computed(() => [
  {
    label: '尺寸',
    requested: requestedSizeLabel.value,
    actual: actualSizeLabel.value,
    diff: sizeDiff.value,
  },
  {
    label: '质量',
    requested: display(props.image.quality),
    actual: display(props.image.actualParams?.quality),
    diff: qualityDiff.value,
  },
  {
    label: '输出格式',
    requested: '—',
    actual: display(props.image.actualParams?.outputFormat),
    diff: false,
  },
])

const hasDiff = computed(() => compareRows.value.some(row => row.diff))

const sizeNote = computed(() => {
  const note = props.image.requestedSize?.note
  if (note) return note
  if (sizeDiff.value) return `接口实际尺寸 ${actualSizeLabel.value} 与请求不一致（部分网关会按自身规则重新取整或映射）`
  return ''
})

const baseItems = computed(() => [
  { label: '模型', value: display(props.image.modelName) },
  { label: '比例', value: display(props.image.requestedSize?.ratio || props.image.aspectRatio) },
  { label: '参考图', value: props.image.referenceImages?.length ? `${props.image.referenceImages.length} 张` : '无' },
  { label: '生成时间', value: formatTime(props.image.createdAt) },
  { label: '总耗时', value: formatDuration(props.image.durationMs) },
  { label: '任务 ID', value: display(props.image.taskId || props.image.actualParams?.taskId) },
  { label: '任务状态', value: display(props.image.actualParams?.status) },
  { label: '文件名', value: display(props.image.actualParams?.fileName) },
])

/** API 原始响应 JSON（已在上游脱敏） */
const rawText = computed(() => {
  const raw = props.image.rawResponse
  if (raw === undefined || raw === null) return ''
  try {
    return JSON.stringify(raw, null, 2)
  } catch {
    return String(raw)
  }
})

/** 复制原始 JSON */
const copyRaw = async () => {
  if (!rawText.value) return
  try {
    await navigator.clipboard.writeText(rawText.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1500)
  } catch {
    copied.value = false
  }
}

/** 尺寸串统一成小写、去掉空格，便于比较 */
function normalizeSize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '')
}
</script>
