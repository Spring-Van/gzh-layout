<template>
  <div class="relative flex h-full flex-col overflow-hidden bg-app-bg">
    <!-- 顶部工具条：分类筛选 + 搜索（参考仓库的画夹式工作台） -->
    <header class="z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-4">
      <!-- 分类 -->
      <div class="relative shrink-0">
        <svg
          class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
        </svg>
        <select
          v-model="selectedCategoryId"
          class="h-8 max-w-[160px] appearance-none rounded-lg border border-border-subtle bg-elevated pl-8 pr-7 text-xs text-text-primary transition-colors focus:border-cyan-500/50 focus:outline-none"
        >
          <option value="">全部</option>
          <option v-for="cat in store.categories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
        </select>
        <svg
          class="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 9l6 6 6-6" />
        </svg>
      </div>

      <!-- 搜索：提示词 / 模型 / 参数 -->
      <div class="relative min-w-0 flex-1 max-w-[560px]">
        <svg
          class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
        </svg>
        <input
          v-model="keyword"
          type="text"
          class="h-8 w-full rounded-lg border border-border-subtle bg-input-bg pl-8 pr-3 text-xs text-text-primary transition-colors placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
          placeholder="搜索提示词、参数…"
        />
        <button
          v-if="keyword"
          class="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted transition-colors hover:text-text-primary"
          title="清空搜索"
          @click="keyword = ''"
        >
          <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <span class="flex-1" />

      <span class="shrink-0 text-[11px] tabular-nums text-text-muted">{{ filteredImages.length }} 张</span>
      <button
        v-if="hasFinishedTasks"
        class="shrink-0 rounded-lg px-2 py-1.5 text-xs text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
        title="清空已完成 / 失败的任务卡片（不影响历史图片）"
        @click="store.clearFinishedTasks()"
      >
        清空已结束
      </button>
      <button
        class="shrink-0 rounded-lg border border-border-subtle px-2.5 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
        @click="$router.push('/gallery')"
      >
        画夹
      </button>
      <button
        class="shrink-0 rounded-lg border border-border-subtle px-2.5 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
        @click="$router.push('/prompt-templates')"
      >
        常用提示词
      </button>
    </header>

    <!-- 结果网格：任务卡片 + 生成结果卡片 -->
    <main class="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto w-full max-w-[1500px] px-4 pb-[280px] pt-4">
        <!--
          行优先瀑布流：按图片比例切成一行行，每行从左往右铺满，
          因此第二排起每一行都从最左侧开始（不会像 CSS 多列那样接在某一列中间）。
        -->
        <div
          v-if="visibleTasks.length > 0 || filteredImages.length > 0"
          ref="gridRef"
          class="flex flex-col gap-3"
        >
          <div
            v-for="(row, rowIndex) in galleryRows"
            :key="rowIndex"
            class="flex gap-3"
          >
            <template v-for="cell in row.items" :key="cell.key">
              <!-- 未完成任务 / 失败任务：按本次请求的比例先占位，生成完成后替换为同比例图片 -->
              <div
                v-if="cell.task"
                class="relative shrink-0 overflow-hidden rounded-xl border transition-colors"
                :class="
                  cell.task.status === 'running'
                    ? 'border-cyan-500/40 bg-cyan-500/5'
                    : 'border-border-subtle bg-surface'
                "
                :style="{ width: `${cell.width}px`, height: `${row.height}px` }"
              >
                <div class="absolute inset-0 flex flex-col items-center justify-center gap-1 px-3 pb-6 text-center">
                  <svg
                    v-if="cell.task.status === 'running'"
                    class="h-6 w-6 animate-spin text-accent"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  <svg v-else class="h-6 w-6 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span
                    class="text-[11px] font-medium"
                    :class="cell.task.status === 'running' ? 'text-accent' : 'text-text-secondary'"
                  >
                    {{ cell.task.status === 'running' ? '生成中' : statusLabel(cell.task.status) }}
                  </span>
                  <span class="max-w-full truncate text-[10px] text-text-muted">{{ cell.task.modelName }}</span>
                  <span v-if="cell.task.requestedSize?.label" class="max-w-full truncate text-[10px] text-text-muted">
                    {{ cell.task.requestedSize.label }}
                  </span>
                  <p v-if="cell.task.error" class="line-clamp-2 text-[10px] leading-4 text-red-400">{{ cell.task.error }}</p>
                </div>

                <div class="absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 pb-1.5 text-[11px]">
                  <button
                    v-if="cell.task.status === 'queued' || cell.task.status === 'running'"
                    class="rounded px-1.5 py-0.5 text-text-muted transition-colors hover:bg-elevated hover:text-red-400"
                    @click="store.cancelTask(cell.task.id)"
                  >
                    取消
                  </button>
                  <button
                    v-if="cell.task.status === 'failed' || cell.task.status === 'cancelled'"
                    class="rounded px-1.5 py-0.5 text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-400"
                    @click="deleteFinishedTask(cell.task.id)"
                  >
                    删除
                  </button>
                  <button
                    v-if="cell.task.status === 'failed' || cell.task.status === 'cancelled'"
                    class="rounded px-1.5 py-0.5 text-accent transition-colors hover:bg-elevated"
                    @click="store.retryTask(cell.task.id)"
                  >
                    重试
                  </button>
                </div>
              </div>

              <!-- 生成结果 -->
              <ResultCard
                v-else-if="cell.image"
                :image="cell.image"
                :style="{ width: `${cell.width}px`, height: `${row.height}px` }"
                @open="handleOpenDetail"
                @delete="askDeleteImage"
              />
            </template>
          </div>
        </div>

        <!-- 空状态 -->
        <div v-else class="flex flex-col items-center justify-center py-24 text-center">
          <svg class="mb-3 h-10 w-10 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          <p class="text-sm text-text-secondary">
            {{ keyword || selectedCategoryId ? '没有匹配的生成记录' : '还没有生成记录' }}
          </p>
          <p class="mt-1 text-xs text-text-muted">在下方输入提示词，点右侧按钮开始生成</p>
        </div>
      </div>
    </main>

    <!-- 底部浮层：提示 + 输入面板 -->
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2 px-4 pb-4">
      <!-- 错误（红）与软提示（琥珀）同一列堆叠，都在输入面板正上方 -->
      <div
        v-if="errorMessage"
        class="pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-xl bg-red-500/90 px-5 py-2.5 text-sm text-white shadow-lg backdrop-blur-sm animate-fade-in"
      >
        <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        {{ errorMessage }}
        <button class="ml-2 text-white/70 hover:text-white" @click="errorMessage = ''">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div
        v-if="store.warning"
        class="pointer-events-auto flex max-w-[560px] items-start gap-2 rounded-xl border border-amber-500/40 bg-elevated px-4 py-2.5 text-xs leading-5 text-text-primary shadow-lg backdrop-blur-sm animate-fade-in"
      >
        <svg class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        </svg>
        <span class="flex-1">{{ store.warning }}</span>
        <button class="shrink-0 text-text-tertiary hover:text-text-primary" @click="store.warning = ''">
          <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div
        class="pointer-events-auto w-full transition-all duration-300"
        :class="composerExpanded ? 'max-w-[1120px]' : 'max-w-[780px]'"
      >
        <ComposerBar @generate="handleGenerate" @update:expanded="composerExpanded = $event" />
      </div>
    </div>

    <!-- 图片详情弹窗：布局与画夹的详情弹窗一致（同一个 ImageParamsDetail） -->
    <ImageDetailDialog
      v-if="detailImage"
      :image="detailImage"
      :images="filteredImages"
      @update:image="detailImage = $event"
    />

    <!-- 删除确认：图片删除后不可恢复，先弹窗确认 -->
    <Teleport to="body">
      <div
        v-if="pendingDeleteImage"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        @click.self="pendingDeleteImage = null"
      >
        <div class="w-[380px] max-w-full overflow-hidden rounded-2xl bg-surface shadow-2xl">
          <div class="flex items-start gap-3 px-5 pb-4 pt-5">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-400">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.8"
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-text-primary">删除这张图片？</p>
              <p class="mt-1 line-clamp-2 text-xs leading-5 text-text-muted">
                {{ pendingDeleteImage.prompt || '这条记录没有提示词' }}
              </p>
            </div>
          </div>
          <div class="flex justify-end gap-2 border-t border-border-subtle px-5 py-3">
            <button
              class="rounded-lg border border-border-subtle px-3.5 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
              @click="pendingDeleteImage = null"
            >
              取消
            </button>
            <button
              class="rounded-lg bg-red-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-600"
              @click="confirmDeleteImage"
            >
              删除
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ImageStudioView' });
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useImageStudioStore } from '@/stores/imageStudio'
import type { GenerationTask, GenerationTaskStatus, GeneratedImage } from '@/stores/imageStudio'
import ResultCard from '@/components/image-studio/ResultCard.vue'
import ComposerBar from '@/components/image-studio/ComposerBar.vue'
import ImageDetailDialog from '@/components/image-studio/ImageDetailDialog.vue'

const store = useImageStudioStore()
const errorMessage = ref('')
/** 详情弹窗中查看的图片，null = 关闭 */
const detailImage = ref<GeneratedImage | null>(null)

/** 输入框放大态：放大时把底部面板一起加宽 */
const composerExpanded = ref(false)
/** 画夹分类筛选：'' = 全部 */
const selectedCategoryId = ref('')
/** 搜索关键词：提示词 / 模型 / 参数 */
const keyword = ref('')

/** 软提示自动收起：文案偏长，给足 10 秒读完，也可以手动关 */
let warningTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => store.warning,
  (text) => {
    if (warningTimer) clearTimeout(warningTimer)
    warningTimer = null
    if (!text) return
    warningTimer = setTimeout(() => { store.warning = '' }, 10_000)
  }
)
onBeforeUnmount(() => {
  if (warningTimer) clearTimeout(warningTimer)
})

/** 网格里展示的任务卡片：运行中/排队中/失败/取消的任务（成功任务已落成历史卡片） */
const visibleTasks = computed<GenerationTask[]>(() => {
  const rank = (status: GenerationTaskStatus) =>
    status === 'running' ? 0 : status === 'queued' ? 1 : 2
  return store.tasks
    .filter(t => t.status !== 'success')
    .sort((a, b) => {
      const diff = rank(a.status) - rank(b.status)
      return diff !== 0 ? diff : b.createdAt - a.createdAt
    })
})

/** 删除已结束任务卡片（失败/取消）：运行中的任务不在此列 */
const deleteFinishedTask = (taskId: string) => {
  const index = store.tasks.findIndex(t => t.id === taskId)
  if (index !== -1) store.tasks.splice(index, 1)
}

// ===== 行优先瀑布流：按比例切成一行行，每行从左往右铺满，最后一行不足时左对齐 =====
const GRID_GAP = 12

const gridRef = ref<HTMLElement | null>(null)
const gridWidth = ref(0)

useResizeObserver(gridRef, (entries) => {
  gridWidth.value = entries[0]?.contentRect.width ?? 0
})

/** 目标行高：窄屏矮一些，宽屏高一些 */
const targetRowHeight = (width: number) => (width < 700 ? 170 : width < 1100 ? 210 : 250)

interface GalleryItem {
  key: string
  /** 宽高比（宽 / 高） */
  ratio: number
  task?: GenerationTask
  image?: GeneratedImage
}

interface GalleryRow {
  height: number
  items: (GalleryItem & { width: number })[]
}

const ratioFromString = (ratio?: string) => {
  const matched = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(ratio || '')
  return matched ? Number(matched[1]) / Number(matched[2]) : null
}

/** 任务：按本次请求的比例占位 */
const taskRatio = (task: GenerationTask) => {
  const size = task.requestedSize
  if (size?.width && size.height) return size.width / size.height
  return ratioFromString(task.aspectRatio) ?? 1
}

/** 图片：优先接口实际尺寸，其次请求尺寸 */
const imageRatio = (image: GeneratedImage) => {
  const actual = image.actualParams?.size
  const matched = actual ? /^(\d+)x(\d+)$/.exec(actual) : null
  if (matched) return Number(matched[1]) / Number(matched[2])
  const size = image.requestedSize
  if (size?.width && size.height) return size.width / size.height
  return ratioFromString(image.aspectRatio) ?? 1
}

/** 任务在前、历史图片在后（与结果区展示顺序一致） */
const galleryItems = computed<GalleryItem[]>(() => [
  ...visibleTasks.value.map(task => ({ key: `task-${task.id}`, ratio: taskRatio(task), task })),
  ...filteredImages.value.map(image => ({ key: `image-${image.id}`, ratio: imageRatio(image), image })),
])

/** 累计到「目标行高下会超过容器宽度」就收一行，并按比例缩放到刚好铺满 */
const galleryRows = computed<GalleryRow[]>(() => {
  const containerWidth = gridWidth.value
  if (!containerWidth || galleryItems.value.length === 0) return []

  const target = targetRowHeight(containerWidth)
  const rows: GalleryRow[] = []
  let pending: GalleryItem[] = []
  let ratioSum = 0

  const flush = (stretch: boolean) => {
    if (pending.length === 0) return
    const available = containerWidth - GRID_GAP * (pending.length - 1)
    const filledHeight = available / ratioSum
    // 拉伸行：刚好铺满；最后一行若会被拉得过高则保持目标行高、靠左排列
    const height = stretch && filledHeight <= target * 1.35 ? filledHeight : target
    rows.push({
      height,
      items: pending.map(item => ({ ...item, width: item.ratio * height })),
    })
    pending = []
    ratioSum = 0
  }

  for (const item of galleryItems.value) {
    pending.push(item)
    ratioSum += item.ratio
    if (ratioSum * target + GRID_GAP * (pending.length - 1) >= containerWidth) flush(true)
  }
  flush(false)
  return rows
})

/** 待确认删除的图片，null = 无弹窗 */
const pendingDeleteImage = ref<GeneratedImage | null>(null)

/** 点删除先弹确认，避免误删 */
const askDeleteImage = (image: GeneratedImage) => {
  pendingDeleteImage.value = image
}

const confirmDeleteImage = () => {
  if (!pendingDeleteImage.value) return
  store.deleteImage(pendingDeleteImage.value.id)
  pendingDeleteImage.value = null
}

/** 是否有可清理的已结束任务 */
const hasFinishedTasks = computed(() =>
  store.tasks.some(t => t.status === 'success' || t.status === 'failed' || t.status === 'cancelled')
)

/** 过滤后的历史图片：分类 + 关键词 */
const filteredImages = computed<GeneratedImage[]>(() => {
  const term = keyword.value.trim().toLowerCase()
  return [...store.history]
    .filter((image) => {
      if (selectedCategoryId.value && !image.categoryIds.includes(selectedCategoryId.value)) return false
      if (!term) return true
      const haystack = [
        image.prompt,
        image.modelName,
        image.quality,
        image.aspectRatio,
        image.requestedSize?.label,
        image.actualParams?.size,
        image.actualParams?.revisedPrompt,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(term)
    })
    .sort((a, b) => b.createdAt - a.createdAt)
})

const STATUS_LABEL: Record<GenerationTaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  success: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const statusLabel = (status: GenerationTaskStatus): string => STATUS_LABEL[status]

/** 打开图片详情弹窗 */
const handleOpenDetail = (image: GeneratedImage) => {
  detailImage.value = image
}

const handleGenerate = () => {
  errorMessage.value = ''
  try {
    // 一次提交只生成一个任务；按开关决定提交后是否清空输入区
    store.enqueuePrompt(store.prompt)
    if (store.clearAfterSubmit) {
      store.prompt = ''
      store.clearReferenceImages()
    }
    store.focusPromptSignal += 1
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '生成失败，请重试'
  }
}

onMounted(async () => {
  await Promise.all([store.loadModels(), store.loadHistory()])
})
</script>

<style scoped>
@keyframes fade-in {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
.animate-fade-in {
  animation: fade-in 0.3s ease-out;
}
</style>
