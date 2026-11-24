<!--
  绘图日志：查看每一次生图请求的真实参数、HTTP 往来与返回值。
  列表只读摘要索引，详情按需读取单条记录（避免一次性加载全部响应体）。
-->
<template>
  <section class="w-full h-full overflow-y-auto bg-app-bg">
    <div class="mx-auto max-w-7xl px-6 py-6">
      <!-- 标题 -->
      <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold text-text-primary">绘图日志</h1>
          <p class="mt-1 text-sm text-text-secondary">
            记录每一次生图请求的参数、真实 HTTP 请求与响应，共 {{ total }} 条
          </p>
        </div>
        <div class="flex items-center gap-2">
          <button
            class="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-border-default hover:text-text-primary disabled:opacity-50"
            :disabled="loading"
            @click="load"
          >
            {{ loading ? '刷新中…' : '刷新' }}
          </button>
          <button
            class="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-red-300 hover:text-red-500"
            @click="confirmClearVisible = true"
          >
            清空日志
          </button>
        </div>
      </div>

      <!-- 筛选 -->
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <input
          v-model="filters.keyword"
          class="h-8 w-full rounded-lg border border-border-subtle bg-input-bg px-3 text-xs text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-border-default sm:w-64"
          placeholder="搜索提示词 / 模型 / 任务 ID"
        />
        <select
          v-model="filters.status"
          class="h-8 rounded-lg border border-border-subtle bg-input-bg px-2 text-xs text-text-primary outline-none focus:border-border-default"
        >
          <option value="">全部状态</option>
          <option v-for="(label, value) in STATUS_LABELS" :key="value" :value="value">{{ label }}</option>
        </select>
        <select
          v-model="filters.source"
          class="h-8 rounded-lg border border-border-subtle bg-input-bg px-2 text-xs text-text-primary outline-none focus:border-border-default"
        >
          <option value="">全部来源</option>
          <option v-for="(label, value) in SOURCE_LABELS" :key="value" :value="value">{{ label }}</option>
        </select>
        <select
          v-model="filters.apiSource"
          class="h-8 rounded-lg border border-border-subtle bg-input-bg px-2 text-xs text-text-primary outline-none focus:border-border-default"
        >
          <option value="">全部接口</option>
          <option v-for="(label, value) in API_SOURCE_LABELS" :key="value" :value="value">{{ label }}</option>
        </select>
        <select
          v-model="filters.range"
          class="h-8 rounded-lg border border-border-subtle bg-input-bg px-2 text-xs text-text-primary outline-none focus:border-border-default"
        >
          <option value="all">全部时间</option>
          <option value="today">今天</option>
          <option value="7d">近 7 天</option>
          <option value="30d">近 30 天</option>
        </select>
        <span v-if="hasRunning" class="text-[11px] text-sky-500">有请求进行中，列表自动刷新</span>
      </div>

      <p v-if="error" class="mb-2 rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-500">
        {{ error }}
      </p>

      <!-- 表格 -->
      <div class="overflow-hidden rounded-xl border border-border-subtle bg-surface">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[960px] text-left text-xs">
            <thead class="bg-elevated text-[11px] text-text-muted">
              <tr>
                <th class="px-3 py-2 font-medium">时间</th>
                <th class="px-3 py-2 font-medium">来源</th>
                <th class="px-3 py-2 font-medium">模型</th>
                <th class="px-3 py-2 font-medium">状态</th>
                <th class="px-3 py-2 font-medium">耗时</th>
                <th class="px-3 py-2 font-medium">尺寸 / 质量</th>
                <th class="px-3 py-2 font-medium">提示词</th>
                <th class="px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in items"
                :key="item.id"
                class="cursor-pointer border-t border-border-subtle transition-colors hover:bg-elevated/60"
                @click="detailId = item.id"
              >
                <td class="whitespace-nowrap px-3 py-2.5 text-text-secondary">{{ formatTime(item.createdAt) }}</td>
                <td class="whitespace-nowrap px-3 py-2.5 text-text-secondary">
                  {{ SOURCE_LABELS[item.source] || item.source }}
                </td>
                <td class="px-3 py-2.5">
                  <p class="max-w-[160px] truncate text-text-primary" :title="item.modelName">{{ item.modelName }}</p>
                  <p class="text-[10px] text-text-muted">
                    {{ API_SOURCE_LABELS[item.apiSource] || item.apiSource }} · {{ item.exchangeCount }} 次请求
                  </p>
                </td>
                <td class="whitespace-nowrap px-3 py-2.5">
                  <span class="rounded px-1.5 py-0.5 text-[10px] font-medium" :class="STATUS_CLASSES[item.status]">
                    {{ STATUS_LABELS[item.status] }}
                  </span>
                </td>
                <td class="whitespace-nowrap px-3 py-2.5 text-text-secondary">{{ formatDuration(item.durationMs) }}</td>
                <td class="whitespace-nowrap px-3 py-2.5 text-text-secondary">
                  <span :title="item.sizeLabel">{{ item.sizeLabel || '—' }}</span>
                  <span v-if="item.quality" class="text-text-muted"> · {{ item.quality }}</span>
                </td>
                <td class="max-w-[280px] truncate px-3 py-2.5 text-text-secondary" :title="item.promptBrief">
                  {{ item.promptBrief || '（无提示词）' }}
                </td>
                <td class="whitespace-nowrap px-3 py-2.5 text-right">
                  <button
                    class="text-[11px] text-accent transition-colors hover:underline"
                    @click.stop="detailId = item.id"
                  >
                    详情
                  </button>
                </td>
              </tr>
              <tr v-if="!loading && items.length === 0">
                <td colspan="8" class="px-3 py-12 text-center text-text-muted">
                  还没有绘图日志。发起一次生图后，这里会记录请求参数与返回值。
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 分页 -->
        <div class="flex items-center justify-between border-t border-border-subtle px-3 py-2 text-[11px] text-text-muted">
          <span>共 {{ total }} 条 · 每页 {{ pageSize }} 条</span>
          <div class="flex items-center gap-2">
            <button
              class="rounded border border-border-subtle px-2 py-1 transition-colors hover:border-border-default hover:text-text-primary disabled:opacity-40"
              :disabled="page <= 1"
              @click="goToPage(page - 1)"
            >
              上一页
            </button>
            <span>{{ page }} / {{ totalPages }}</span>
            <button
              class="rounded border border-border-subtle px-2 py-1 transition-colors hover:border-border-default hover:text-text-primary disabled:opacity-40"
              :disabled="page >= totalPages"
              @click="goToPage(page + 1)"
            >
              下一页
            </button>
          </div>
        </div>
      </div>
    </div>

    <ImageLogDetailDialog
      v-if="detailId"
      :log-id="detailId"
      @close="detailId = ''"
      @removed="load"
    />

    <!-- 清空确认：Electron 里原生 confirm 会导致窗口丢焦点，统一走组件 -->
    <ConfirmDialog
      v-model="confirmClearVisible"
      title="清空绘图日志"
      content="全部日志将被删除且无法恢复，是否继续？"
      confirm-text="清空"
      z-index-class="z-[60]"
      @confirm="handleClear"
    />
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import ImageLogDetailDialog from '@/components/image-logs/ImageLogDetailDialog.vue'
import ConfirmDialog from '@/modules/comic/components/ConfirmDialog.vue'
import { useImageRequestLogs } from '@/modules/image-log/composables/useImageRequestLogs'
import {
  API_SOURCE_LABELS,
  SOURCE_LABELS,
  STATUS_CLASSES,
  STATUS_LABELS,
} from '@/modules/image-log/labels'

defineOptions({ name: 'ImageLogsView' })

const {
  filters,
  items,
  total,
  page,
  pageSize,
  totalPages,
  loading,
  error,
  hasRunning,
  load,
  goToPage,
  autoRefresh,
  clearLogs,
} = useImageRequestLogs()

const detailId = ref('')
const confirmClearVisible = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
let tick = 0

const formatTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleString('zh-CN', { hour12: false })

const formatDuration = (ms?: number): string => {
  if (!ms || ms < 0) return '—'
  const seconds = ms / 1000
  return seconds < 60
    ? `${seconds.toFixed(1)}s`
    : `${Math.floor(seconds / 60)}m${Math.round(seconds % 60)}s`
}

const handleClear = async () => {
  await clearLogs()
}

onMounted(() => {
  void load()
  // 有运行中请求时每次 tick 刷新；空闲时每 15 秒兜底刷新一次
  timer = setInterval(() => {
    tick += 1
    if (hasRunning.value || tick % 3 === 0) void autoRefresh()
  }, 5000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>
